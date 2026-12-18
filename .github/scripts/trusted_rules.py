"""Stage only allowlisted rule blobs from a PR commit in a Git object store."""

from pathlib import Path
import re
import subprocess
import sys

RULE_PATHS = ("examples/deploy.json", "examples/feature.json")
MAX_RULE_BYTES = 64 * 1024


def git(repo, *args):
    return subprocess.run(
        ["git", "--no-replace-objects", "--literal-pathspecs", "-C", repo, *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
    ).stdout


def tree_entry(repo, tree, component):
    entry = git(repo, "ls-tree", "-z", tree, "--", component)
    if not entry:
        raise ValueError("missing")
    match = re.fullmatch(rb"([0-7]{6}) (blob|commit|tree) ([0-9a-f]+)\t([^\0]+)\0", entry)
    if not match or match[4] != component.encode():
        raise ValueError("unexpected Git tree entry")
    return tuple(field.decode("ascii") for field in match.groups()[:3])


def read_rule(repo, commit, path):
    if path not in RULE_PATHS:
        raise ValueError("path is outside the trusted allowlist")
    components = path.split("/")
    tree = git(repo, "rev-parse", "--verify", f"{commit}^{{tree}}").decode().strip()
    for component in components[:-1]:
        mode, kind, tree = tree_entry(repo, tree, component)
        if (mode, kind) != ("040000", "tree"):
            raise ValueError("parent must be a Git directory")
    mode, kind, blob = tree_entry(repo, tree, components[-1])
    if (mode, kind) != ("100644", "blob"):
        raise ValueError("rule must be a non-executable regular file")
    if git(repo, "cat-file", "-t", blob) != b"blob\n":
        raise ValueError("expected a Git blob")
    size = int(git(repo, "cat-file", "-s", blob))
    if size > MAX_RULE_BYTES:
        raise ValueError("rule exceeds 64 KiB")
    return git(repo, "cat-file", "blob", blob)


def main(repo, commit, output):
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("expected an exact Git commit ID")
    if git(repo, "cat-file", "-t", commit) != b"commit\n":
        raise ValueError("expected a Git commit")
    staged = []
    for path in RULE_PATHS:
        try:
            staged.append((path, read_rule(repo, commit, path)))
        except ValueError as error:
            raise ValueError(f"{path}: {error}") from None
    output.mkdir()
    for path, contents in staged:
        destination = output / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("xb") as handle:
            handle.write(contents)


if __name__ == "__main__":
    try:
        if len(sys.argv) != 4:
            raise ValueError("expected Git object store, commit ID and new output directory")
        main(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]))
    except ValueError as error:
        print(f"ProofLens input: {error}", file=sys.stderr)
        sys.exit(2)
    except (OSError, subprocess.CalledProcessError):
        print("ProofLens input: could not stage rule blobs", file=sys.stderr)
        sys.exit(2)
