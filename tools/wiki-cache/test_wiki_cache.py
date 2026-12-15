"""Offline fixtures, no real projects, tokens, network or Graphify runs."""
import json
from hashlib import sha256
import os
from pathlib import Path
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from threading import Barrier
import unittest
from unittest.mock import patch

import wiki_cache as wc

PAGE = "wiki/concepts/start.md"
SOURCE = "raw/sources/a.txt"


class CacheTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        self.root = home / "project"
        self.page = self.root / PAGE
        self.source = self.root / SOURCE
        for file in [self.page, self.source]:
            file.parent.mkdir(parents=True, exist_ok=True)
        self.page.write_text("# Start\nVerified [[Details|link]]\nPrivate notes")
        self.source.write_text("first")
        self.project = dict(id="one", name="Example", path=str(self.root))
        self.state = home / "private"
        self.repo = home / "code"
        self.repo.mkdir()
        self.code = self.repo / "main.py"
        self.code.write_text("v1")
        self.cache = wc.Cache(self.project, self.state)
        self.addCleanup(self.cache.close)

    def test_roundtrip_across_sessions(self):
        self.assertEqual(self.cache.get(PAGE)["status"], "miss")
        self.cache.put(PAGE, "2:2", [SOURCE])
        other = wc.Cache(self.project, self.state)
        self.addCleanup(other.close)
        hit = other.get(PAGE)
        self.assertEqual(hit["status"], "hit")
        self.assertEqual(hit["excerpt"], "Verified [[Details|link]]")
        self.assertIn(SOURCE, hit["sha256"])
        self.assertEqual(hit["lines"], "2:2")
        self.assertEqual(other.stats()["wiki"], {"miss": 1, "hit": 1})
        self.assertEqual(self.state.stat().st_mode & 0o777, 0o700)
        for file in self.state.iterdir():
            self.assertNotIn(b"Verified", file.read_bytes())
            self.assertNotIn(b"Private notes", file.read_bytes())

    def test_project_identity_includes_id_and_directory(self):
        self.cache.put(PAGE, "2:2", [])
        for change in (dict(id="two"), dict(path=str(self.repo))):
            other = wc.Cache(dict(self.project, **change), self.state)
            self.addCleanup(other.close)
            self.assertEqual(other.get(PAGE)["status"], "miss")

    def test_source_change_even_when_size_and_time_match(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        old = self.source.stat()
        self.source.write_text("other")
        os.utime(self.source, ns=(old.st_atime_ns, old.st_mtime_ns))
        response = self.cache.get(PAGE)
        self.assertEqual(response["status"], "stale")
        self.assertEqual(response["changed"], [SOURCE])
        self.assertNotIn("excerpt", response)
        self.assertNotIn("Verified", str(response))
        self.assertEqual(self.cache.get(PAGE)["status"], "stale")
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.assertEqual(self.cache.get(PAGE)["status"], "hit")

    def test_unrelated_change_does_not_invalidate(self):
        self.cache.put(PAGE, "2:2", [])
        self.source.write_text("changed")
        self.assertEqual(self.cache.get(PAGE)["status"], "hit")
        self.page.write_text("# Start\nChanged\n")
        self.assertEqual(self.cache.get(PAGE)["changed"], [PAGE])

    def test_deleted_source_and_updated_page(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.page.write_text("other")
        self.source.unlink()
        self.assertEqual(set(self.cache.get(PAGE)["changed"]), {PAGE, SOURCE})

    def test_expiration_without_silent_refresh(self):
        with patch("wiki_cache.time.time", return_value=100):
            self.cache.put(PAGE, "2:2", [])
        self.assertEqual(self.cache.get(PAGE)["status"], "expired")
        self.assertNotIn("excerpt", self.cache.get(PAGE))

    def test_confined_paths_only(self):
        for name in ("../x", "/tmp/file", "wiki/../secret.md", "wiki/.git/config.md",
                     "wiki//concepts/start.md", "wiki\\test.md", "other/test.md", "wiki/a.txt"):
            with self.subTest(name=name), self.assertRaises((ValueError, OSError)):
                self.cache.put(name, "1:1", [])
        for name in ("../x", ".env", "raw/sources/../../outside", str(self.source)):
            with self.assertRaises((ValueError, OSError)):
                self.cache.put(PAGE, "2:2", [name])

    def test_reject_symlink_directory_and_fifo(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.source.unlink()
        self.source.symlink_to(self.page)
        self.assertEqual(self.cache.get(PAGE)["status"], "stale")
        self.source.unlink()
        os.mkfifo(self.source)
        with self.assertRaises((ValueError, OSError)):
            self.cache.put(PAGE, "2:2", [SOURCE])
        (self.root / "wiki/link").symlink_to(self.page.parent)
        with self.assertRaises((ValueError, OSError)):
            self.cache.put("wiki/link/start.md", "2:2", [])

    def test_no_truncated_or_empty_answers(self):
        for lines in ("0:1", "3:2", "1:4", "1", "-1:2"):
            with self.assertRaises(ValueError):
                self.cache.put(PAGE, lines, [])
        for content in ("  \n", "x" * 4000):
            self.page.write_text(content)
            with self.assertRaises(ValueError):
                self.cache.put(PAGE, "1:1", [])

    def test_registry_rejects_ambiguous_names_and_unknown_projects(self):
        for name in ["Example", "Missing", "current"]:
            with self.assertRaises(ValueError):
                wc.select([self.project, dict(self.project, id="two")], name)
        self.assertEqual(wc.select([self.project], "one"), self.project)

    def test_brief_preserves_evidence_but_leaves_digests_in_full_view(self):
        stored = self.cache.put(PAGE, "2:2", [SOURCE])
        full = self.cache.get(PAGE)
        short = wc.brief(full)
        for key in ("page", "lines", "status", "excerpt", "verified", "expires"):
            self.assertEqual(full[key], short[key])
        self.assertEqual(short["sources"], [SOURCE])
        self.assertNotIn("sha256", short)
        self.assertEqual(full["sha256"], stored["sha256"])
        self.assertLess(len(json.dumps(short)), len(json.dumps(full)))

    def test_brief_does_not_hide_changed_files_or_return_stale_text(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.source.unlink()
        for page in [PAGE, "wiki/unknown.md"]:
            value = self.cache.get(page)
            self.assertEqual(wc.brief(value), value)
            self.assertNotIn("excerpt", wc.brief(value))

    def test_brief_cli_uses_same_scope_and_mixed_batch(self):
        scoped = self.scoped()
        scoped.put(PAGE, "2:2", [SOURCE], ["main.py"])
        with patch("wiki_cache.registry", return_value=[self.project]), \
                patch("wiki_cache.profile", return_value=("sample", self.repo)), \
                patch("wiki_cache.Path.read_text", return_value="{}"), \
                patch("wiki_cache.Cache", return_value=scoped), \
                patch("sys.argv", ["wiki-cache", "get", "Example", PAGE, "wiki/unknown.md",
                                   "--repo", "sample", "--brief"]):
            rows = wc.cli()
        self.assertEqual([r["status"] for r in rows], ["hit", "miss"])
        self.assertEqual(rows[0]["sources"], [SOURCE, "code:main.py"])
        self.assertNotIn("sha256", rows[0])

    def test_batch_is_bounded_and_each_page_has_its_own_result(self):
        self.cache.put(PAGE, "2:2", [])
        results = self.cache.batch([PAGE, "wiki/other.md"])
        self.assertEqual([r["status"] for r in results], ["hit", "miss"])
        for invalid in [[], [PAGE, PAGE], [f"wiki/{i}.md" for i in range(4)]]:
            with self.assertRaises(ValueError):
                self.cache.batch(invalid)

    def test_stats_split_page_and_batch_denominators(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        one = self.cache.get(PAGE)
        mixed = self.cache.batch([PAGE, "wiki/missing.md"], compact=True)
        self.source.unlink()
        stale = self.cache.batch([PAGE], compact=True)[0]
        stats = self.cache.stats(days=1)["totals"]
        self.assertEqual(stats["wiki"], dict(pages=4, hit=2, miss=1, stale=1, expired=0, hit_pct=50.0))
        self.assertEqual(stats["calls"], dict(total=3, full=1, partial=1, none=1, full_pct=33.3))
        self.assertEqual(stats["output_chars"], sum(len(json.dumps(x)) + 1 for x in (one, mixed, stale)))
        self.assertEqual(stats["full_hits"]["markdown_chars"], len(self.page.read_text()))
        self.assertEqual(stats["full_hits"]["json_chars"], len(json.dumps(one)) + 1)
        self.assertLess(stats["full_hits"]["difference_chars"], 0)
        self.assertEqual(stats["brief"]["calls"], 2)
        self.assertEqual(stats["brief"]["difference_chars"],
                         len(json.dumps(one)) - len(json.dumps(mixed[0])))

    def test_unicode_and_batch_framing_are_counted(self):
        self.page.write_bytes("größe ⚽\r\nä".encode())
        second = "wiki/other.md"
        (self.root / second).write_text("日記")
        for page in [PAGE, second]:
            self.cache.put(page, "1:1", [])
        rows = self.cache.batch([PAGE, second], compact=True)
        stats = self.cache.stats(days=1)["totals"]
        self.assertEqual(stats["output_chars"], len(json.dumps(rows, ensure_ascii=True) + "\n"))
        self.assertEqual(stats["full_hits"]["markdown_chars"], len("größe ⚽\r\nä日記"))
        self.assertEqual(stats["calls"]["total"], 1)
        self.assertEqual(stats["wiki"]["pages"], 2)

    def test_previous_counters_have_no_invented_timestamp(self):
        with self.cache.db:
            self.cache.db.execute("INSERT INTO counters VALUES (?, 'wiki', 'hit', 8)",
                                  (self.cache.namespace,))
        self.assertEqual(self.cache.stats()["wiki"], {"hit": 8})
        report = self.cache.stats(days=7, daily=True)
        self.assertIsNone(report["totals"]["wiki"]["hit_pct"])
        self.assertIsNone(report["totals"]["calls"]["full_pct"])
        self.assertFalse(report["daily"])
        for n in (0, -1, 367):
            with self.assertRaises(ValueError):
                self.cache.stats(days=n)

    def test_berlin_day_boundary_and_expiry(self):
        def instant(iso):
            return patch("wiki_cache.time.time", return_value=datetime.fromisoformat(iso).timestamp())
        with instant("2026-07-04T20:00:00+00:00"):
            self.cache.put(PAGE, "2:2", [], days=1)
        with instant("2026-07-05T21:59:59+00:00"):
            self.cache.get(PAGE)
        with instant("2026-07-05T22:00:00+00:00"):
            self.cache.get("wiki/nothing.md")
            self.assertEqual(self.cache.stats(days=1)["totals"]["wiki"]["expired"], 0)
            report = self.cache.stats(days=2, daily=True)
            self.assertEqual(list(report["daily"]), ["2026-07-05", "2026-07-06"])
            self.assertEqual(report["totals"]["wiki"]["expired"], 1)

    def test_anonymous_aggregates_and_no_count_mode(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.assertEqual(self.cache.batch([PAGE], count=False)[0]["status"], "hit")
        self.assertFalse(self.cache.stats()["wiki"])
        self.assertEqual(self.cache.stats(days=7)["totals"]["calls"]["total"], 0)
        self.cache.get(PAGE)
        self.scoped().get(PAGE)
        self.assertEqual(self.cache.stats(days=1)["totals"]["wiki"]["pages"], 1)
        combined = self.cache.stats(days=1, all_scopes=True)
        self.assertEqual(combined["totals"]["wiki"]["pages"], 2)
        stored = str(self.cache.db.execute("SELECT * FROM daily").fetchall())
        for item in (PAGE, SOURCE, "Verified", "Example", str(self.root)):
            self.assertNotIn(item, stored + str(combined))

    def test_parallel_readers_do_not_lose_counts(self):
        self.cache.put(PAGE, "2:2", [])
        barrier = Barrier(4)
        def read():
            cache = wc.Cache(self.project, self.state)
            try:
                barrier.wait(timeout=5)
                for _ in range(3):
                    cache.get(PAGE)
            finally:
                cache.close()
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda _: read(), range(4)))
        self.assertEqual(self.cache.stats(days=1)["totals"]["calls"]["full"], 12)
        self.assertEqual(self.cache.stats()["wiki"], {"hit": 12})

    def test_missing_timezone_does_not_prevent_lookup_or_invent_utc_day(self):
        self.cache.put(PAGE, "2:2", [])
        from zoneinfo import ZoneInfoNotFoundError
        with patch("wiki_cache.ZoneInfo", side_effect=ZoneInfoNotFoundError), \
                patch("wiki_cache.sys.stderr") as warning:
            self.assertEqual(self.cache.get(PAGE)["status"], "hit")
            self.assertIn("tzdata", str(warning.write.call_args_list))
            self.assertEqual(self.cache.stats()["wiki"], {"hit": 1})
        self.assertEqual(self.cache.stats(days=1)["totals"]["calls"]["total"], 0)

    def test_already_stale_result_lists_other_concurrently_replaced_sources(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        self.source.write_text("changed")
        read = wc.read_file

        def replace_early_file(root, name, *args, **kwargs):
            if name == SOURCE:
                self.page.write_text("replaced too")
            return read(root, name, *args, **kwargs)

        with patch("wiki_cache.read_file", side_effect=replace_early_file):
            row = self.cache.get(PAGE)
        self.assertEqual(row["status"], "stale")
        self.assertCountEqual(row["changed"], [PAGE, SOURCE])

    def test_batch_revalidates_earlier_page_at_the_end(self):
        self.cache.put(PAGE, "2:2", [])
        other = "wiki/other.md"
        (self.root / other).write_text("ok")
        self.cache.put(other, "1:1", [])
        read = wc.read_file
        def change_during_second(root, name, *args, **kwargs):
            if name == other:
                self.page.write_text("changed")
            return read(root, name, *args, **kwargs)
        with patch("wiki_cache.read_file", side_effect=change_during_second):
            first, second = self.cache.batch([PAGE, other])
        self.assertEqual(first["status"], "stale")
        self.assertNotIn("excerpt", first)
        self.assertEqual(second["status"], "hit")

    def test_cli_all_has_no_project_or_profile_and_no_raw_data(self):
        self.cache.get(PAGE)
        with patch("wiki_cache.registry", return_value=[self.project]), \
                patch("wiki_cache.Cache", return_value=self.cache), \
                patch("sys.argv", ["wiki-cache", "stats", "--all", "--days", "7", "--daily"]):
            report = wc.cli()
        self.assertEqual(report["totals"]["wiki"]["miss"], 1)
        self.assertNotIn(PAGE, str(report))

    def test_prevent_overwriting_a_different_selection_or_dropping_evidence(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        for lines, sources in [("2:2", []), ("3:3", [SOURCE])]:
            with self.assertRaises(ValueError):
                self.cache.put(PAGE, lines, sources)
        with self.assertRaises(ValueError):
            self.cache.put(PAGE, "2:2", [SOURCE], expected="0" * 64)
        self.assertEqual(self.cache.get(PAGE)["excerpt"], "Verified [[Details|link]]")

    def test_profile_requires_explicit_project_and_location(self):
        config = {"sample": dict(root=str(self.repo), project_id="one",
                                 project_path=str(self.root))}
        self.assertEqual(wc.profile(self.project, "sample", config), ("sample", self.repo))
        for change in (dict(id="other"), dict(path=str(self.repo))):
            with self.assertRaises(ValueError):
                wc.profile(dict(self.project, **change), "sample", config)

    def test_invalid_store_is_not_followed(self):
        self.root.chmod(0o755)
        with self.assertRaises(ValueError):
            wc.Cache(self.project, self.root)
        shadow = self.state.parent / "shadow"
        shadow.symlink_to(self.state)
        with self.assertRaises(ValueError):
            wc.Cache(self.project, shadow)

    def test_registry_does_not_send_credentials_on_redirect(self):
        with patch("wiki_cache.HTTPConnection") as conn:
            conn.return_value.getresponse.return_value.status = 302
            with self.assertRaises(ValueError):
                wc.registry()
            conn.return_value.request.assert_called_once_with("GET", "/api/v1/health", headers={})

    def test_api_that_allows_anonymous_requests_is_rejected(self):
        with patch("wiki_cache.HTTPConnection") as conn, patch.dict(os.environ, LLM_WIKI_API_TOKEN="dummy"):
            response = conn.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = b'{"ok":true,"authConfigured":true,"authRequired":false,"projects":[]}'
            with self.assertRaises(ValueError):
                wc.registry()
            self.assertEqual(conn.return_value.request.call_count, 1)

    def test_explicit_worktree_root_but_no_hidden_relative_paths(self):
        root = self.repo / ".worktrees" / "feature"
        root.mkdir(parents=True)
        (root / "main.py").write_text("v2")
        self.repo = root
        scoped = self.scoped()
        scoped.put(PAGE, "2:2", [], ["main.py"])
        self.assertEqual(scoped.get(PAGE)["status"], "hit")
        with self.assertRaises(ValueError):
            scoped.put(PAGE, "2:2", [], [".git/config"])

    def test_pin_reviewed_sources_and_code_before_save(self):
        scoped = self.scoped()
        paper = sha256(self.source.read_bytes()).hexdigest() + ":" + SOURCE
        code = sha256(self.code.read_bytes()).hexdigest() + ":main.py"
        expected = sha256(self.page.read_bytes()).hexdigest()
        scoped.put(PAGE, "2:2", [paper], [code], expected=expected)
        for plain, src in ((self.source, "first"), (self.code, "v1")):
            plain.write_text("changed")
            with self.assertRaises(ValueError):
                scoped.put(PAGE, "2:2", [paper], [code], expected=expected)
            self.assertEqual(scoped.get(PAGE)["status"], "stale")
            plain.write_text(src)

    def test_atomic_replacement_during_dependency_scan_never_hits(self):
        self.cache.put(PAGE, "2:2", [SOURCE])
        read = wc.read_file

        def replace_page(root, name, *args, **kwargs):
            if name == SOURCE:
                replacement = self.page.with_suffix(".tmp")
                replacement.write_text("revised")
                replacement.replace(self.page)
            return read(root, name, *args, **kwargs)

        with patch("wiki_cache.read_file", side_effect=replace_page):
            result = self.cache.get(PAGE)
            self.assertEqual(result["status"], "stale")
            self.assertEqual(result["changed"], [PAGE])
            self.assertNotIn("excerpt", result)
            with self.assertRaises(ValueError):
                self.cache.put(PAGE, "1:1", [SOURCE], replace=True)

    def test_edge_preserves_long_endpoint(self):
        node = "module_" + "a" * 250
        graph = {"nodes": [{"id": node}], "edges": [{"source": node, "target": "other"}]}
        self.assertEqual(wc.neighborhood(json.dumps(graph), node)["edges"][0]["source"], node)

    def scoped(self):
        cache = wc.Cache(self.project, self.state, ("sample", self.repo))
        self.addCleanup(cache.close)
        return cache

    def test_code_changes_and_scope_separation(self):
        scoped = self.scoped()
        scoped.put(PAGE, "2:2", [], ["main.py"])
        self.assertEqual(self.cache.get(PAGE)["status"], "miss")
        self.assertEqual(scoped.get(PAGE)["status"], "hit")
        self.code.write_text("v2")
        self.assertEqual(scoped.get(PAGE)["changed"], ["code:main.py"])
        with self.assertRaises(ValueError):
            self.cache.put(PAGE, "2:2", [], ["main.py"])

    def test_graph_cache_is_navigation_only(self):
        graph = self.repo / "graphify-out/graph.json"
        graph.parent.mkdir()
        data = {"built_at_commit": "a" * 40,
                "nodes": [{"id": "m", "source_file": "main.py"}, {"id": "n"}],
                "links": [{"source": "n", "target": "m", "relation": "calls"}]}
        graph.write_text(json.dumps(data))
        scoped = self.scoped()
        with self.assertRaises(ValueError):
            self.cache.graph("m")
        first = scoped.graph("m")
        self.assertEqual(first["status"], "miss")
        self.assertEqual(first["use"], "navigation_only")
        self.assertIn("calls", str(first["edges"]))
        with patch("wiki_cache.neighborhood", side_effect=AssertionError):
            self.assertEqual(scoped.graph("m")["status"], "hit")
        data["links"] = []
        graph.write_text(json.dumps(data))
        fresh = scoped.graph("m")
        self.assertEqual(fresh["status"], "refreshed")
        self.assertFalse(fresh["edges"])
        self.assertEqual(scoped.stats()["graph"], {"miss": 1, "hit": 1, "refreshed": 1})
        scoped.graph("m", count=False)
        totals = scoped.stats(days=1)["totals"]
        self.assertEqual(totals["graph"], {"miss": 1, "hit": 1, "refreshed": 1})
        self.assertEqual(totals["wiki"]["pages"], 0)
        graph.unlink()
        with self.assertRaises(OSError):
            scoped.graph("m")
