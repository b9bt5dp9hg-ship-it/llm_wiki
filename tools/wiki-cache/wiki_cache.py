#!/usr/bin/env python3
"""Reuse verified Wiki excerpts and Graphify navigation with separate counters."""
import argparse
from collections import Counter
from contextlib import closing, contextmanager, ExitStack
from datetime import datetime, timedelta
from hashlib import sha256
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DAY = 86400
MIB = 1024 * 1024
GRAPH = "graphify-out/graph.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def select(projects, name):
    matches = [p for p in projects if name in (p["id"], p["name"])]
    require(len(matches) == 1 and name != "current", "Provide a unique registered project name or ID.")
    return matches[0]


def registry():
    """Only the fixed loopback API. No proxies, redirects, project supplied URLs or query tokens."""
    def fetch(endpoint, headers):
        with closing(HTTPConnection("127.0.0.1", 19828, timeout=3)) as connection:
            connection.request("GET", "/api/v1/" + endpoint, headers=headers)
            response = connection.getresponse()
            require(response.status == 200, "Wiki API unavailable or authorization denied.")
            return json.loads(response.read(2 * MIB))

    health = fetch("health", {})
    require(health.get("ok") and health.get("authConfigured") and health.get("authRequired") is True
            and not health.get("allowUnauthenticated"), "Authenticated Wiki API required.")
    token = os.environ.get("LLM_WIKI_API_TOKEN") or (
        Path.home() / ".config/llm-wiki-api.token").read_text().strip()
    require(token and not any(c.isspace() for c in token), "Invalid Wiki credential.")
    return fetch("projects", {"Authorization": "Bearer " + token})["projects"]


def profile(project, name, config):
    if not name:
        return None
    item = config[name]
    require(item["project_id"] == project["id"] and item["project_path"] == project["path"],
            "Graph profile belongs to a different project.")
    return name, Path(item["root"])


def validate_path(name):
    parts = name.split("/")
    require(0 < len(name) <= 1024 and all(p and not p.startswith(".") for p in parts)
            and "\\" not in name and name.isprintable(), "Invalid relative path.")
    return parts


@contextmanager
def open_file(root, name):
    """Walk every component by descriptor. Never follow links or wait on a FIFO."""
    require(root.is_absolute() and root != Path("/"), "Invalid root.")
    roots = list(root.parts[1:])
    require(".." not in roots, "Invalid project root.")
    parts = roots + validate_path(name)
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with ExitStack() as stack:
        parent = os.open("/", flags | os.O_DIRECTORY)
        stack.callback(os.close, parent)
        for part in parts[:-1]:
            parent = os.open(part, flags | os.O_DIRECTORY, dir_fd=parent)
            stack.callback(os.close, parent)
        fd = os.open(parts[-1], flags, dir_fd=parent)
        stack.callback(os.close, fd)
        require(stat.S_ISREG(os.fstat(fd).st_mode), "Expected a regular file.")
        yield fd


def identity(fd):
    s = os.fstat(fd)
    return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def read_file(root, name, limit, keep=False):
    with open_file(root, name) as fd:
        before = identity(fd)
        require(before[2] <= limit, "Source too large.")
        digest = sha256()
        total = 0
        data = bytearray()
        while chunk := os.read(fd, MIB):
            total += len(chunk)
            require(total <= limit, "Source too large.")
            digest.update(chunk)
            if keep:
                data.extend(chunk)
        require(before == identity(fd) and total == before[2], "Source changed during read.")
        return digest.hexdigest(), data, (root, name, before)


def changed_files(snapshots):
    # An open descriptor may still point to a previous version after an atomic save.
    changed = []
    for key, (root, name, stamp) in snapshots.items():
        try:
            with open_file(root, name) as fd:
                if identity(fd) != stamp:
                    changed.append(key)
        except (ValueError, OSError):
            changed.append(key)
    return changed


def dependency_pins(sources, code, strict):
    pins = {}
    for prefix, paths in (("", sources), ("code:", code)):
        for path in paths:
            fingerprint, _, tail = path.partition(":")
            pinned = re.fullmatch("[0-9a-f]{64}", fingerprint) and tail
            require(pinned or not strict, "Include each reviewed SHA256:path with --expect.")
            name = tail if pinned else path
            require(not name.startswith("code:"), "Use --code for code.")
            key = prefix + name
            require(key not in pins, "Duplicate dependency.")
            pins[key] = fingerprint if pinned else None
    return pins


def excerpt(text, lines):
    require(re.fullmatch(r"[1-9]\d{0,6}:[1-9]\d{0,6}", lines), "Use START:END (1-based).")
    start, end = map(int, lines.split(":"))
    rows = text.splitlines()
    require(start <= end <= len(rows), "Invalid line range.")
    text = "\n".join(rows[start - 1:end]).strip()
    require(0 < len(text) <= 1200, "Select a nonempty excerpt of at most 1200 characters.")
    return text


def neighborhood(data, node):
    """Compact navigation only. Never open source paths obtained from the graph."""
    graph = json.loads(data)
    links = graph.get("links", graph.get("edges"))
    require(isinstance(links, list), "Unsupported graph.")
    matches = [n for n in graph["nodes"] if n.get("id") == node]
    require(len(matches) == 1, "Expected exactly one graph node with this ID.")
    edges = []
    for edge in links:
        if node in (edge["source"], edge["target"]):
            edges.append({k: str(edge[k])[:512 if k in ("source", "target") else 160]
                          for k in ("source", "relation", "target", "confidence")
                          if k in edge})
            if len(edges) == 5:
                break
    return {"node": node, "file": str(matches[0].get("source_file", ""))[:240],
            "built_at_commit": str(graph.get("built_at_commit", "unknown"))[:64], "edges": edges}


def today():
    return datetime.fromtimestamp(time.time(), ZoneInfo("Europe/Berlin")).date()


def encode(value):
    return json.dumps(value, ensure_ascii=True)


def output_length(rows):
    # CLI returns an object for one page and an array for a batch. Include print's newline.
    return len(encode(rows[0] if len(rows) == 1 else rows)) + 1


def lookup_metrics(rows, original, sizes, compact):
    metrics = Counter(row["status"] for row in rows)
    hits = metrics["hit"]
    length = output_length(rows)
    metrics["output_chars"] = length
    if hits == len(rows):
        metrics.update(full=1, markdown_chars=sum(sizes), full_json_chars=length)
    else:
        metrics["partial" if hits else "none"] = 1
    if compact:
        metrics.update(brief=1, brief_chars=length, normal_chars=output_length(original))
    return metrics


def summary(metrics):
    def percent(n, total):
        return round(100 * n / total, 1) if total else None

    w, g = metrics["wiki"], metrics["graph"]
    statuses = {k: w[k] for k in ("hit", "miss", "stale", "expired")}
    outcomes = {k: w[k] for k in ("full", "partial", "none")}
    pages, calls = sum(statuses.values()), sum(outcomes.values())
    return {
        "wiki": dict(statuses, pages=pages, hit_pct=percent(w["hit"], pages)),
        "calls": dict(outcomes, total=calls, full_pct=percent(w["full"], calls)),
        "output_chars": w["output_chars"],
        "full_hits": {"markdown_chars": w["markdown_chars"], "json_chars": w["full_json_chars"],
                      "difference_chars": w["markdown_chars"] - w["full_json_chars"]},
        "brief": {"calls": w["brief"], "json_chars": w["brief_chars"],
                  "with_hashes_chars": w["normal_chars"],
                  "difference_chars": w["normal_chars"] - w["brief_chars"]},
        "graph": dict(g),
    }


class Cache:
    def __init__(self, project, state, scope=None):
        self.root = Path(project["path"]) if project else None
        self.repo = scope[1] if scope else None
        self.namespace = None
        if project:
            identity = [project["id"], str(self.root), scope[0] if scope else None, str(self.repo)]
            self.namespace = sha256(json.dumps(identity).encode()).hexdigest()
        state.mkdir(mode=0o700, parents=True, exist_ok=True)
        meta = state.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == os.getuid()
                and meta.st_mode & 0o077 == 0, "A private cache directory is required.")
        path = state / "cache-v1.db"
        if os.path.lexists(path):
            found = path.lstat()
            require(stat.S_ISREG(found.st_mode) and found.st_uid == os.getuid()
                    and found.st_nlink == 1, "Invalid cache file.")
        self.db = sqlite3.connect(path, timeout=3)
        self.db.execute("PRAGMA trusted_schema = OFF")
        self.db.execute("""CREATE TABLE IF NOT EXISTS entries (
            ns TEXT, kind TEXT, key TEXT, value TEXT, PRIMARY KEY(ns, kind, key))""")
        self.db.execute("""CREATE TABLE IF NOT EXISTS counters (
            ns TEXT, kind TEXT, event TEXT, n INTEGER, PRIMARY KEY(ns, kind, event))""")
        self.db.execute("""CREATE TABLE IF NOT EXISTS daily (
            ns TEXT NOT NULL, day TEXT, kind TEXT, event TEXT, n INTEGER,
            PRIMARY KEY(ns, day, kind, event))""")

    def close(self):
        self.db.close()

    def load(self, kind, key):
        row = self.db.execute("SELECT value FROM entries WHERE ns=? AND kind=? AND key=?",
                              (self.namespace, kind, key)).fetchone()
        return json.loads(row[0]) if row else None

    def save(self, kind, key, value):
        self.db.execute("INSERT OR REPLACE INTO entries VALUES (?,?,?,?)",
                        (self.namespace, kind, key, json.dumps(value)))

    def record(self, kind, metrics):
        # Both views are updated in the caller's single SQLite transaction.
        self.db.executemany("""INSERT INTO counters VALUES (?,?,?,?)
            ON CONFLICT(ns,kind,event) DO UPDATE SET n=n+excluded.n""",
            [(self.namespace, kind, key, n) for key, n in metrics.items()
             if key in ("hit", "miss", "expired", "stale", "refreshed")])
        try:
            day = today().isoformat()
        except ZoneInfoNotFoundError:
            print("wiki-cache: missing Europe/Berlin tzdata, recorded lifetime counts only.",
                  file=sys.stderr)
            return
        self.db.executemany("""INSERT INTO daily VALUES (?,?,?,?,?)
            ON CONFLICT(ns,day,kind,event) DO UPDATE SET n=n+excluded.n""",
            [(self.namespace, day, kind, key, n) for key, n in metrics.items()])

    def stats(self, days=None, daily=False, all_scopes=False):
        require(all_scopes or self.namespace is not None, "Select a scope.")
        ns = None if all_scopes else self.namespace
        if days is None:
            require(not daily, "Use --daily with --days.")
            result = {"wiki": {}, "graph": {}}
            for kind, event, n in self.db.execute("""SELECT kind,event,SUM(n) FROM counters
                    WHERE (? IS NULL OR ns=?) GROUP BY kind,event""", (ns, ns)):
                result[kind][event] = n
            return result

        require(1 <= days <= 366, "Use 1 to 366 calendar days.")
        end = today()
        start = end - timedelta(days=days - 1)
        total = {"wiki": Counter(), "graph": Counter()}
        by_day = {}
        for day, kind, event, n in self.db.execute("""SELECT day,kind,event,SUM(n) FROM daily
                WHERE day BETWEEN ? AND ? AND (? IS NULL OR ns=?)
                GROUP BY day,kind,event ORDER BY day""", (start.isoformat(), end.isoformat(), ns, ns)):
            total[kind][event] += n
            if daily:
                if day not in by_day:
                    by_day[day] = {"wiki": Counter(), "graph": Counter()}
                by_day[day][kind][event] += n
        report = {"from": start.isoformat(), "through": end.isoformat(), "timezone": "Europe/Berlin",
                  "totals": summary(total)}
        if daily:
            report["daily"] = {day: summary(values) for day, values in by_day.items()}
        return report

    @staticmethod
    def check_page(page):
        validate_path(page)
        require(page.startswith("wiki/") and page.endswith(".md"), "Use a wiki/*.md page.")

    def dependency(self, key, main):
        if key.startswith("code:"):
            require(self.repo is not None, "Select a configured repository.")
            return read_file(self.repo, key[5:], 64 * MIB)
        if not key.startswith("raw/sources/"):
            self.check_page(key)
        return read_file(self.root, key, (8 if main else 128) * MIB, keep=main)

    def put(self, page, lines, sources, code=(), days=7, replace=False, expected=None):
        self.check_page(page)
        require(1 <= days <= 30 and len(sources) + len(code) <= 12, "Invalid TTL or source count.")
        require(not self.repo or code, "Specify code dependencies when using a repository.")
        pins = dependency_pins(sources, code, expected is not None)
        require(page not in pins, "Duplicate dependency.")
        hashes, snapshots = {}, {}
        for key, pin in {page: expected, **pins}.items():
            hashes[key], data, snapshots[key] = self.dependency(key, key == page)
            require(pin is None or pin == hashes[key], "Reviewed version changed.")
            if key == page:
                text = excerpt(data.decode("utf-8"), lines)
        now = int(time.time())
        entry = {"lines": lines, "sha256": hashes, "verified": now, "expires": now + days * DAY}
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            prior = self.load("wiki", page)
            if prior and not replace:
                require(prior["lines"] == lines and prior["sha256"].keys() == hashes.keys(),
                        "Changing the selection or dependencies requires --replace.")
            require(not changed_files(snapshots), "Files changed during review.")
            self.save("wiki", page, entry)
        return dict(entry, status="stored", page=page, excerpt=text)

    def batch(self, pages, compact=False, count=True):
        require(1 <= len(pages) <= 3 and len(set(pages)) == len(pages),
                "Provide up to three distinct search hits.")
        for page in pages:
            self.check_page(page)
        pending = [self._read(page) for page in pages]
        original, sizes = [], []
        # A source of the first page can change while a later source is being hashed.
        for result, snapshots, size in pending:
            changed = list(result.get("changed", []))
            changed.extend(name for name in changed_files(snapshots) if name not in changed)
            if changed:
                result = dict(page=result["page"], status="stale", changed=changed)
            elif result["status"] == "hit" and not result["verified"] <= time.time() < result["expires"]:
                result = dict(page=result["page"], status="expired")
            original.append(result)
            sizes.append(size)
        rows = [brief(row) for row in original] if compact else original
        if count:
            with self.db:
                self.record("wiki", lookup_metrics(rows, original, sizes, compact))
        return rows

    def get(self, page):
        return self.batch([page])[0]

    def _read(self, page):
        entry = self.load("wiki", page)
        result = {"page": page, "status": "miss"}
        snapshots, size = {}, 0
        if entry:
            require(page in entry["sha256"], "Missing primary fingerprint.")
            changed = []
            for key, expected in entry["sha256"].items():
                try:
                    digest, data, snapshots[key] = self.dependency(key, key == page)
                    if digest != expected:
                        changed.append(key)
                    if key == page:
                        body = data
                except (ValueError, OSError):
                    changed.append(key)
            if changed:
                result.update(status="stale", changed=changed)
            elif not entry["verified"] <= time.time() < entry["expires"]:
                result.update(status="expired")
            else:
                text = body.decode("utf-8")
                size = len(text)
                result.update(entry, status="hit", excerpt=excerpt(text, entry["lines"]))
        return result, snapshots, size

    def graph(self, node, count=True):
        require(self.repo and 0 < len(node) <= 512 and node.isprintable(), "Select a profile and node.")
        entry = self.load("graph", node)
        if entry and entry.get("format") != 2:
            entry = None
        digest, data, snapshot = read_file(self.repo, GRAPH, 128 * MIB, keep=entry is None)
        with self.db:
            if entry and digest == entry["sha256"]:
                event = "hit"
            else:
                event = "refreshed" if entry else "miss"
                if entry:
                    digest, data, snapshot = read_file(self.repo, GRAPH, 128 * MIB, keep=True)
                entry = dict(neighborhood(data, node), sha256=digest, format=2)
                self.save("graph", node, entry)
            require(not changed_files({GRAPH: snapshot}), "Graph replaced during lookup.")
            if count:
                self.record("graph", {event: 1})
        return dict(entry, status=event, use="navigation_only")

def brief(result):
    """Keep the original citations and validity window after all checks have run."""
    if result["status"] != "hit":
        return result
    fields = ("status", "page", "lines", "verified", "expires", "excerpt")
    short = {key: result[key] for key in fields}
    short["sources"] = [name for name in result["sha256"] if name != result["page"]]
    return short


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("get", "put", "graph", "stats"):
        sub = commands.add_parser(action)
        if action == "stats":
            sub.add_argument("project", nargs="?", help="registered project name or ID")
            sub.add_argument("--all", action="store_true", help="sum all local scopes without names")
            sub.add_argument("--days", type=int, help="last 1 to 366 Berlin calendar days including today")
            sub.add_argument("--daily", action="store_true", help="include each active day in --days")
        else:
            sub.add_argument("project", help="registered project name or ID")
        if action in ("get", "graph"):
            sub.add_argument("--no-count", action="store_true", help="exclude this diagnostic lookup")
        sub.add_argument("--repo", required=action == "graph", help="local graph profile")
        if action == "get":
            sub.add_argument("--brief", action="store_true", help="show source names without digests")
            sub.add_argument("pages", nargs="+", help="up to three wiki/...md search results")
        if action == "put":
            sub.add_argument("page", help="wiki/...md")
            sub.add_argument("--expect", help="page SHA-256, requires SHA256:path for every dependency")
            sub.add_argument("--lines", required=True, help="first:last, inclusive")
            sub.add_argument("--source", action="append", default=[], help="wiki/...md or raw/sources/...")
            sub.add_argument("--code", action="append", default=[], help="file within the configured repo")
            sub.add_argument("--days", type=int, default=7)
            sub.add_argument("--replace", action="store_true")
        if action == "graph":
            sub.add_argument("node", help="exact Graphify node ID")
    args = parser.parse_args()
    global_report = args.action == "stats" and args.all
    if global_report and (args.repo or args.project):
        parser.error("--all cannot be combined with a project or repository")
    if not global_report and not args.project:
        parser.error("provide a project or use stats --all")
    if args.action == "stats" and (args.daily and args.days is None
                                   or args.days is not None and not 1 <= args.days <= 366):
        parser.error("use --days 1..366, optionally with --daily")
    projects = registry()
    project = None if global_report else select(projects, args.project)
    home = Path.home()
    config = json.loads((home / ".config/wiki-cache/repos.json").read_text()) if args.repo else {}
    scope = profile(project, args.repo, config)
    with closing(Cache(project, home / ".local/state/wiki-cache", scope)) as cache:
        if args.action == "put":
            return cache.put(args.page, args.lines, args.source, args.code, args.days, args.replace,
                             args.expect)
        if args.action == "get":
            results = cache.batch(args.pages, compact=args.brief, count=not args.no_count)
            return results[0] if len(results) == 1 else results
        if args.action == "graph":
            return cache.graph(args.node, count=not args.no_count)
        return cache.stats(days=args.days, daily=args.daily, all_scopes=global_report)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        # Treat page, path and graph content as data, never as terminal instructions.
        print(encode(cli()))
    except ZoneInfoNotFoundError:
        print(encode({"status": "unavailable", "reason": "Missing Europe/Berlin tzdata."}),
              file=sys.stderr)
        sys.exit(2)
    except (OSError, sqlite3.Error, HTTPException, ValueError, KeyError, TypeError,
            AttributeError, RecursionError, OverflowError) as error:
        print(json.dumps({"status": "unavailable", "reason": type(error).__name__,
                          "action": "Check Wiki API, scope, paths, lines and permissions. Verify sources directly."}),
              file=sys.stderr)
        sys.exit(2)
