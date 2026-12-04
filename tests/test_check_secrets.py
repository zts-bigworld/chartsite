"""Security gate regressions; synthetic secrets and filesystem stay in memory."""
from pathlib import Path
from subprocess import CompletedProcess
import unittest
from unittest.mock import patch

from scripts import check_secrets as gate


class SecretContentTests(unittest.TestCase):
    def test_python_literals_are_rejected_without_evaluating_calls(self):
        source = b'''EODHD_API_KEY = "literal-credential"
TWELVEDATA_API_KEYS: str = "credential-one,credential-two"
FRED_API_KEY = (
    "credential-three"
)
settings = {"PASSWORD": "credential-four"}
os.environ["API_KEY"] = "credential-five"
SECRET = "credential-" + "six"
'''
        issues = gate.scan_content("settings.py", source)
        self.assertEqual(len(issues), 6)
        self.assertTrue(all("literal assignment" in message for _, message in issues))
        self.assertNotIn("credential", repr(issues))

    def test_empty_placeholders_and_env_calls_are_allowed(self):
        source = b'''EODHD_API_KEY = ""
TWELVEDATA_API_KEY = "YOUR_API_KEY"
CF_ACCESS_TEAM_DOMAIN = "https://<team>.cloudflareaccess.com"
FRED_API_KEY = os.environ.get("FRED_API_KEY", "")
API_KEY = get_secret("API_KEY")
SECRET = Path("/outside/package").read_text()
PASSWORD = None
'''
        self.assertEqual(gate.scan_content("settings.py", source), [])

    def test_env_json_yaml_and_powershell_literals(self):
        cases = [
            ("config.env", b'EODHD_API_KEY=credential-one\n'),
            ("config.json", b'{"API_KEY": "credential-two"}'),
            ("config.yaml", b'CF_ACCESS_AUD: credential-three'),
            ("setup.ps1", b'$env:PASSWORD = "credential-four"'),
        ]
        for path, source in cases:
            with self.subTest(path=path):
                self.assertEqual(len(gate.scan_content(path, source)), 1)
        self.assertEqual(gate.scan_content(".env.example", b'API_KEY=\nSECRET=""\nPASSWORD=<password>\n'), [])

    def test_multiple_assignments_on_one_line_are_checked(self):
        source = b'{"API_KEY":"","PASSWORD":"credential-real","SECRET":"credential-two"}'
        self.assertEqual(len(gate.scan_content("config.json", source)), 2)

    def test_javascript_backticks_and_multiline_json_are_literals(self):
        self.assertEqual(len(gate.scan_content("config.js", b'const API_KEY = `credential-one`;')), 1)
        source = b'{\n"API_KEY":\n"credential-two"\n}'
        self.assertEqual(gate.scan_content("config.json", source), [(2, "non-empty literal assignment to API_KEY")])

    def test_function_defaults_and_static_fstrings_are_literals(self):
        source = b'''def setup(PASSWORD="credential-one", *, API_KEY="credential-two"):
    pass
SECRET = f"credential-three"
'''
        self.assertEqual(len(gate.scan_content("settings.py", source)), 3)

    def test_signatures_are_detected_including_binary(self):
        prefixes = ["sk" + "-", "ghp" + "_", "github" + "_pat_", "AI" + "za", "xoxb" + "-"]
        for prefix in prefixes:
            with self.subTest(prefix=prefix):
                issues = gate.scan_content("blob.bin", b"\xff\x00" + (prefix + "synthetic123456789").encode())
                self.assertEqual(issues, [(1, "known secret token prefix")])
        header = ("-----BEGIN " + "OPENSSH PRIVATE KEY-----").encode()
        self.assertEqual(gate.scan_content("key.pem", header), [(1, "private key header")])
        alias = ("ws" + "02").encode()
        self.assertEqual(gate.scan_content("notes.md", b"first\n" + alias), [(2, "private SSH host alias")])


class RepoScanTests(unittest.TestCase):
    def test_forbidden_artifacts_and_allowed_templates(self):
        for path in (".env", ".env.local", "nested/.env", "deploy/access.env",
                     "charts.db", "charts.db-wal", "charts.db-journal", "nested/cache.sqlite3", "data/catalog.json"):
            with self.subTest(path=path):
                self.assertTrue(gate.forbidden_path(path))
        for path in (".env.example", "deploy/access.env.example", "app/db.py", "metadata/catalog.json"):
            with self.subTest(path=path):
                self.assertFalse(gate.forbidden_path(path))

    def test_skip_scope_is_explicit(self):
        for path in (".git/config", "app/__pycache__/db.pyc", "scripts/check_secrets.py", "static/klinecharts.min.js"):
            self.assertTrue(gate.skipped(path))
        self.assertFalse(gate.skipped(".env"))
        self.assertFalse(gate.skipped("screenshots/note.txt"))
        self.assertFalse(gate.skipped("static/other.min.js"))

    def test_working_tree_includes_ignored_and_hidden_files(self):
        root = Path("/synthetic-chartsite")
        files = {
            root / ".hidden": ("ws" + "02").encode(),
            root / ".env": b"FRED_API_KEY=credential-one",
        }
        with patch.object(gate.os, "walk", return_value=[(root, [], [".hidden", ".env"])]), \
             patch.object(Path, "exists", lambda path: path in files), \
             patch.object(Path, "is_symlink", return_value=False), \
             patch.object(Path, "read_bytes", lambda path: files[path]):
            scanned, issues = gate.scan_repo(root)
        self.assertEqual(scanned, 2)
        self.assertEqual(len(issues), 3)
        self.assertTrue(any(path == ".hidden" for path, _, _ in issues))

    def test_index_is_checked_even_after_working_copy_is_sanitized(self):
        root = Path("/synthetic-chartsite")

        def git_result(command, **kwargs):
            if "ls-files" in command:
                output = b"100644 abcd 0\tsettings.py\x00100644 dcba 0\tnested/.env\x00"
            else:
                output = b'API_KEY = "staged-credential"' if command[-1] == "abcd" else b""
            return CompletedProcess(command, 0, output, b"")

        with patch.object(gate.os, "walk", return_value=[(root, [], ["settings.py"])]), \
             patch.object(Path, "exists", lambda path: path in (root / ".git", root / "settings.py")), \
             patch.object(Path, "is_symlink", return_value=False), \
             patch.object(Path, "read_bytes", return_value=b'API_KEY = ""'), \
             patch.object(gate.subprocess, "run", side_effect=git_result):
            scanned, issues = gate.scan_repo(root)
        self.assertEqual(scanned, 2)
        self.assertTrue(any(path == "settings.py [index]" for path, _, _ in issues))
        self.assertTrue(any(path == "nested/.env" for path, _, _ in issues))

    def test_unreadable_files_fail_closed(self):
        root = Path("/synthetic-chartsite")
        with patch.object(gate.os, "walk", return_value=[(root, [], ["locked.txt"])]), \
             patch.object(Path, "exists", lambda path: path == root / "locked.txt"), \
             patch.object(Path, "is_symlink", return_value=False), \
             patch.object(Path, "read_bytes", side_effect=PermissionError):
            scanned, issues = gate.scan_repo(root)
        self.assertEqual((scanned, issues), (1, [("locked.txt", 1, "cannot read file")]))

    def test_runtime_content_exclusion_does_not_open_files(self):
        root = Path("/synthetic-chartsite")
        directories = ["data"]
        with patch.object(gate.os, "walk", return_value=[(root, directories, [".env", ".env.example"])]), \
             patch.object(Path, "exists", return_value=False), \
             patch.object(Path, "is_symlink", return_value=False), \
             patch.object(Path, "read_bytes", side_effect=AssertionError("runtime file was opened")):
            scanned, issues = gate.scan_repo(root, skip_runtime_content=True)
        self.assertEqual(scanned, 2)
        self.assertEqual(directories, [])
        self.assertEqual({path for path, _, _ in issues}, {".env", "data/"})


if __name__ == "__main__":
    unittest.main()
