"""Offline fixtures, no real projects, tokens, network or Graphify runs."""
import json
from hashlib import sha256
import os
from pathlib import Path
import tempfile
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
        graph.unlink()
        with self.assertRaises(OSError):
            scoped.graph("m")
