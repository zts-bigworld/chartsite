#!/usr/bin/env python3
"""Check the working tree and, when present, Git's index without printing secrets.

Python 3.10+, standard library only. Ignored files are deliberately inspected too.
"""
from __future__ import annotations

import ast
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "__pycache__"}
SKIP_FILES = {"scripts/check_secrets.py", "static/klinecharts.min.js"}
SECRET_NAMES = {
    "EODHD_API_KEY", "TWELVEDATA_API_KEYS", "TWELVEDATA_API_KEY", "FRED_API_KEY",
    "CF_ACCESS_AUD", "CF_ACCESS_TEAM_DOMAIN", "SECRET", "PASSWORD", "API_KEY",
}
ASSIGNMENT = re.compile(
    r"(?<![\w])['\"]?(" + "|".join(sorted(SECRET_NAMES, key=len, reverse=True))
    + r")[ '\"]*(?:=(?!=)|:)[ \t]*", re.IGNORECASE,
)
PRIVATE_KEY = re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")
TOKEN = re.compile(
    r"(?<![A-Za-z0-9_])(?:sk-|ghp_|github_pat_|AIza|xoxb-)[A-Za-z0-9_-]+"
)
PRIVATE_HOST = re.compile(r"ws02", re.IGNORECASE)


def is_placeholder(value: object) -> bool:
    if value is None:
        return True
    if isinstance(value, (list, tuple, set)):
        return all(is_placeholder(item) for item in value)
    if not isinstance(value, (str, bytes)):
        return False
    if isinstance(value, bytes):
        value = value.decode("utf-8", errors="replace")
    value = value.strip()
    if not value:
        return True
    return bool(re.fullmatch(
        r"(?:<[^<>]+>|\$\{[^{}]+\}|\$env:[A-Z_][A-Z0-9_]*|\*+|x{3,}|"
        r"(?:your|replace|insert|example|placeholder)[_-][A-Z0-9_.<>/-]+|"
        r"placeholder|example|dummy|demo|test|changeme|change_me|redacted|none|null|\.\.\.|"
        r"https?://<[^<>]+>(?:[./][A-Z0-9_./-]*)?)",
        value, re.IGNORECASE,
    ))


def literal_value(node: ast.AST) -> object:
    # Accept only literal values, including concatenated strings. Calls and env
    # lookups are intentionally not evaluated (nor is any scanned code executed).
    if isinstance(node, ast.JoinedStr):
        if all(isinstance(item, ast.Constant) and isinstance(item.value, str) for item in node.values):
            return "".join(item.value for item in node.values)
        raise ValueError("not a literal string")
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = literal_value(node.left), literal_value(node.right)
        if isinstance(left, str) and isinstance(right, str):
            return left + right
        raise ValueError("not a literal string")
    return ast.literal_eval(node)


def target_names(target: ast.AST) -> list[str]:
    if isinstance(target, ast.Name):
        return [target.id]
    if isinstance(target, ast.Attribute):
        return [target.attr]
    if isinstance(target, ast.Subscript) and isinstance(target.slice, ast.Constant):
        return [str(target.slice.value)]
    if isinstance(target, (ast.Tuple, ast.List)):
        return [name for item in target.elts for name in target_names(item)]
    return []


def python_assignments(source: str) -> list[tuple[int, str]]:
    tree = ast.parse(source)
    issues = set()

    def check(name: str, value: ast.AST) -> None:
        if name.upper() not in SECRET_NAMES:
            return
        try:
            literal = literal_value(value)
        except (ValueError, TypeError, SyntaxError):
            return
        if not is_placeholder(literal):
            issues.add((value.lineno, f"non-empty literal assignment to {name.upper()}"))

    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                for name in target_names(target):
                    check(name, node.value)
        elif isinstance(node, (ast.AnnAssign, ast.NamedExpr)) and node.value is not None:
            for name in target_names(node.target):
                check(name, node.value)
        elif isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):
                if isinstance(key, ast.Constant) and isinstance(key.value, str):
                    check(key.value, value)
        elif isinstance(node, ast.keyword) and node.arg:
            check(node.arg, node.value)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            positional = node.args.posonlyargs + node.args.args
            for arg, value in zip(positional[-len(node.args.defaults):], node.args.defaults):
                check(arg.arg, value)
            for arg, value in zip(node.args.kwonlyargs, node.args.kw_defaults):
                if value is not None:
                    check(arg.arg, value)
    return sorted(issues)


def text_assignments(source: str, *, python: bool = False) -> list[tuple[int, str]]:
    issues = []
    for match in ASSIGNMENT.finditer(source):
        raw = source[match.end():].lstrip(" \t")
        if raw.startswith(("\r", "\n")):
            # Multiline JSON/JS literals; an empty dotenv value remains empty.
            raw = raw.lstrip()
            if not raw or raw[0] not in "\"'`":
                continue
        if not raw or raw.startswith(("#", "//")):
            continue
        if raw[0] in "\"'`":
            quoted = re.match(r"(['\"`])((?:\\.|(?!\1)[\s\S])*)\1", raw)
            if not quoted:
                continue
            value = quoted.group(2)
        elif python:
            # Invalid/incomplete Python is still checked for quoted secrets.
            continue
        else:
            value = re.split(r"\r|\n|\s+#|[,;}`]", raw, maxsplit=1)[0].strip()
        if not is_placeholder(value):
            number = source.count("\n", 0, match.start()) + 1
            issues.append((number, f"non-empty literal assignment to {match.group(1).upper()}"))
    return issues


def scan_content(path: str, content: bytes) -> list[tuple[int, str]]:
    # Latin-1 fallback preserves ASCII signatures in binary or non-UTF-8 files.
    try:
        source = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        source = content.decode("latin-1")
    issues = []
    for number, line in enumerate(source.splitlines(), 1):
        if PRIVATE_KEY.search(line):
            issues.append((number, "private key header"))
        if TOKEN.search(line):
            issues.append((number, "known secret token prefix"))
        if PRIVATE_HOST.search(line):
            issues.append((number, "private SSH host alias"))
    if path.lower().endswith(".py"):
        try:
            issues.extend(python_assignments(source))
        except (SyntaxError, ValueError):
            issues.extend(text_assignments(source, python=True))
    else:
        issues.extend(text_assignments(source))
    return sorted(set(issues))


def forbidden_path(path: str) -> bool:
    parts = PurePosixPath(path).parts
    name = parts[-1].lower()
    env = (name == ".env" or name.startswith(".env.") or name.endswith(".env"))
    return (
        (env and not name.endswith(".env.example"))
        or name.endswith((".db", ".db-shm", ".db-wal", ".db-journal"))
        or re.search(r"\.sqlite[^/]*$", name) is not None
        or parts[0].lower() == "data"
    )


def skipped(path: str) -> bool:
    return any(part in SKIP_DIRS for part in PurePosixPath(path).parts) or path in SKIP_FILES


def scan_repo(root: Path, *, skip_runtime_content: bool = False) -> tuple[int, list[tuple[str, int, str]]]:
    issues: set[tuple[str, int, str]] = set()
    files: set[str] = set()

    def walk_error(error: OSError) -> None:
        issues.add((str(error.filename or "."), 1, "cannot enumerate directory"))

    for directory, dirs, names in os.walk(root, onerror=walk_error):
        if skip_runtime_content and Path(directory) == root and "data" in dirs:
            issues.add(("data/", 1, "runtime data directory is forbidden in a clean package"))
            dirs.remove("data")
        dirs[:] = sorted(name for name in dirs if name not in SKIP_DIRS)
        for name in dirs:
            entry = Path(directory) / name
            if entry.is_symlink():
                issues.add((entry.relative_to(root).as_posix(), 1, "directory symlink cannot be scanned"))
        for name in names:
            path = (Path(directory) / name).relative_to(root).as_posix()
            if not skipped(path):
                files.add(path)

    # Scan the index too: a staged secret must fail even if the working copy was
    # subsequently sanitized or deleted. Git is only required for Git checkouts.
    indexed: dict[str, str] = {}
    if (root / ".git").exists():
        try:
            result = subprocess.run(
                ["git", "-C", str(root), "ls-files", "--stage", "-z"],
                check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            for entry in result.stdout.split(b"\0"):
                if not entry:
                    continue
                metadata, encoded_path = entry.split(b"\t", 1)
                _, blob, _ = metadata.decode("ascii").split()
                path = os.fsdecode(encoded_path)
                if not skipped(path):
                    indexed[path] = blob
                    files.add(path)
        except (OSError, subprocess.CalledProcessError, ValueError):
            issues.add((".git", 1, "cannot inspect tracked files"))

    if not skip_runtime_content and (root / "data").exists():
        issues.add(("data/", 1, "runtime data directory is forbidden in a clean package"))
    for path in sorted(files):
        if forbidden_path(path):
            issues.add((path, 1, "environment/database/runtime data artifact"))
        # Permit source validation without opening user-excluded runtime artifacts.
        name = PurePosixPath(path).name.lower()
        if skip_runtime_content and (forbidden_path(path) or name.startswith(".env") or ".env." in name):
            continue
        entry = root / path
        if entry.is_symlink():
            issues.add((path, 1, "file symlink cannot be scanned"))
            continue
        if entry.exists():
            try:
                content = entry.read_bytes()
                issues.update((path, line, message) for line, message in scan_content(path, content))
            except OSError:
                issues.add((path, 1, "cannot read file"))
        if path in indexed:
            try:
                content = subprocess.run(
                    ["git", "-C", str(root), "cat-file", "blob", indexed[path]],
                    check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                ).stdout
                issues.update((path + " [index]", line, message)
                              for line, message in scan_content(path, content))
            except (OSError, subprocess.CalledProcessError):
                issues.add((path, 1, "cannot read tracked content"))
    return len(files), sorted(issues)


def main() -> int:
    scanned, issues = scan_repo(ROOT, skip_runtime_content=os.environ.get("CHARTSITE_CHECK_SKIP_RUNTIME_CONTENT") == "1")
    if issues:
        for path, line, message in issues:
            print(f"{path}:{line}: {message}")
        print(f"CHECK_SECRETS_FAIL: scanned {scanned} files, {len(issues)} issues")
        return 1
    print(f"CHECK_SECRETS_PASS: scanned {scanned} files, 0 issues")
    return 0


if __name__ == "__main__":
    sys.exit(main())
