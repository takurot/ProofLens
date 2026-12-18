import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from trusted_rules import MAX_RULE_BYTES, RULE_PATHS, read_rule


SCRIPT = Path(__file__).with_name("trusted_rules.py")


class TrustedRulesTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.git("init", "-q")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "core.symlinks", "true")
        for path in RULE_PATHS:
            target = self.repo / path
            target.parent.mkdir(exist_ok=True)
            target.write_bytes(b'{"rule":"PR data"}\n')
        self.head = self.commit()

    def git(self, *args):
        return subprocess.run(
            ["git", "-C", self.repo, *args],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
        ).stdout.decode().strip()

    def commit(self):
        self.git("add", "-A")
        return self.commit_index()

    def commit_index(self):
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def extract(self, head):
        return subprocess.run(
            [sys.executable, SCRIPT, self.repo, head, self.root / "out"],
            capture_output=True,
        )

    def assert_rejected(self, head, reason):
        result = self.extract(head)
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(reason, result.stderr)
        self.assertFalse((self.root / "out").exists())

    def test_only_allowlisted_bytes_including_exact_limit_are_extracted(self):
        path = self.repo / RULE_PATHS[0]
        path.write_bytes(b" " * MAX_RULE_BYTES)
        (self.repo / "bin").mkdir()
        (self.repo / "bin" / "prooflens").write_text("#!/bin/sh\ntouch /tmp/never-run")
        (self.repo / ".github" / "workflows").mkdir(parents=True)
        (self.repo / ".github" / "workflows" / "trusted-rules.yml").write_text("name: PR override")
        (self.repo / ".env").write_text("API_KEY=fixture")
        (self.repo / "lean-toolchain").write_text("untrusted")
        (self.repo / "package.json").write_text('{"scripts":{"postinstall":"false"}}')
        (path.parent / "other.json").write_text("{}")
        result = self.extract(self.commit())
        self.assertEqual(result.returncode, 0, result.stderr)
        output = self.root / "out"
        self.assertEqual(
            {str(entry.relative_to(output)) for entry in output.rglob("*") if entry.is_file()},
            set(RULE_PATHS),
        )
        self.assertEqual((output / RULE_PATHS[0]).read_bytes(), path.read_bytes())

    def test_rejects_path_traversal_and_outside_paths(self):
        for path in ("../outside.json", "examples/../outside.json", "/etc/config.json", "other.json"):
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "allowlist"):
                read_rule(self.repo, self.head, path)

    def test_rejects_symlink_leaf_before_reading(self):
        path = self.repo / RULE_PATHS[0]
        path.unlink()
        path.symlink_to(self.root / "outside.json")
        self.assert_rejected(self.commit(), b"regular file")

    def test_rejects_symlink_parent_before_descending(self):
        for path in RULE_PATHS:
            (self.repo / path).unlink()
        directory = (self.repo / RULE_PATHS[0]).parent
        directory.rmdir()
        directory.symlink_to(self.root, target_is_directory=True)
        self.assert_rejected(self.commit(), b"directory")

    def test_rejects_non_file_gitlink(self):
        path = RULE_PATHS[0]
        self.git("update-index", "--add", "--cacheinfo", f"160000,{self.head},{path}")
        self.assert_rejected(self.commit_index(), b"regular file")

    def test_rejects_directory_at_leaf(self):
        path = self.repo / RULE_PATHS[0]
        path.unlink()
        path.mkdir()
        (path / "child.json").write_text("{}")
        self.assert_rejected(self.commit(), b"regular file")

    def test_rejects_executable_blob(self):
        os.chmod(self.repo / RULE_PATHS[0], 0o755)
        self.assert_rejected(self.commit(), b"regular file")

    def test_rejects_over_limit(self):
        (self.repo / RULE_PATHS[0]).write_bytes(b" " * (MAX_RULE_BYTES + 1))
        self.assert_rejected(self.commit(), b"64 KiB")

    def test_rejects_missing_rule(self):
        (self.repo / RULE_PATHS[0]).unlink()
        self.assert_rejected(self.commit(), b"missing")

    def test_rejects_non_commit_selector(self):
        self.assert_rejected("HEAD", b"commit ID")


if __name__ == "__main__":
    unittest.main()
