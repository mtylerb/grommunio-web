#!/usr/bin/env python3
"""Compare official and repackaged payloads and account for every difference."""

from __future__ import annotations

import argparse
import hashlib
import os
import stat
import sys
from pathlib import Path

ALLOWED_PAYLOAD = {
	"usr/share/grommunio-web/client/grommunio-debug.js",
	"usr/share/grommunio-web/client/grommunio.js",
	"usr/share/grommunio-web/client/grommunio.js.gz",
	"usr/share/grommunio-web/client/grommunio.js.br",
	"usr/share/grommunio-web/version",
	"usr/share/doc/grommunio-web/changelog.Debian.gz",
}

SERVER_MARKERS = [
	"usr/share/grommunio-web/server/includes/core/class.userdebuglog.php",
	"usr/share/grommunio-web/server/includes/core/class.conversion.php",
	"usr/share/grommunio-web/server/includes/core/class.operations.php",
	"usr/share/grommunio-web/server/includes/core/class.settings.php",
	"usr/share/grommunio-web/server/includes/modules/class.hierarchymodule.php",
	"usr/share/grommunio-web/server/includes/modules/class.settingsmodule.php",
	"usr/share/grommunio-web/server/includes/modules/class.reminderlistmodule.php",
	"usr/share/grommunio-web/server/includes/modules/class.listmodule.php",
	"usr/share/grommunio-web/server/includes/modules/class.appointmentitemmodule.php",
	"usr/share/grommunio-web/server/includes/modules/class.advancedsearchlistmodule.php",
	"usr/share/grommunio-web/server/includes/core/class.properties.php",
	"usr/share/grommunio-web/server/includes/bootstrap.php",
	"usr/share/grommunio-web/server/includes/util.php",
	"usr/share/grommunio-web/server/includes/upload_attachment.php",
]


def abort(message: str) -> None:
	raise SystemExit(message)


def sha256(path: Path) -> str:
	digest = hashlib.sha256()
	with path.open("rb") as handle:
		for chunk in iter(lambda: handle.read(1024 * 1024), b""):
			digest.update(chunk)
	return digest.hexdigest()


def walk(root: Path) -> dict[str, Path]:
	found: dict[str, Path] = {}
	for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
		dirnames.sort()
		for name in sorted(dirnames + filenames):
			path = Path(dirpath) / name
			rel = path.relative_to(root).as_posix()
			found[rel] = path
	return found


def describe(path: Path) -> tuple:
	info = path.lstat()
	mode = stat.S_IMODE(info.st_mode)
	owner = (info.st_uid, info.st_gid)
	if path.is_symlink():
		return ("symlink", mode, owner, os.readlink(path))
	if path.is_dir():
		return ("dir", mode, owner, None)
	if path.is_file():
		return ("file", mode, owner, sha256(path))
	return ("other", mode, owner, None)


def main() -> int:
	parser = argparse.ArgumentParser()
	parser.add_argument("official_tree")
	parser.add_argument("repack_tree")
	args = parser.parse_args()
	official = Path(args.official_tree)
	repack = Path(args.repack_tree)

	left = {rel: path for rel, path in walk(official).items() if rel != "DEBIAN" and not rel.startswith("DEBIAN/")}
	right = {rel: path for rel, path in walk(repack).items() if rel != "DEBIAN" and not rel.startswith("DEBIAN/")}
	if set(left) != set(right):
		missing = sorted(set(left) - set(right))
		extra = sorted(set(right) - set(left))
		abort(f"path set differs; missing={missing} extra={extra}")

	differences = []
	for rel in sorted(left):
		before = describe(left[rel])
		after = describe(right[rel])
		if before[0] != after[0] or before[1] != after[1] or before[2] != after[2]:
			abort(f"type, permission or ownership differs: {rel}: {before} vs {after}")
		if before[0] == "symlink" and before[3] != after[3]:
			abort(f"symlink target differs: {rel}: {before[3]} vs {after[3]}")
		if before[0] == "file" and before[3] != after[3]:
			differences.append(rel)

	unexpected = [rel for rel in differences if rel not in ALLOWED_PAYLOAD]
	missing_expected = [rel for rel in sorted(ALLOWED_PAYLOAD) if rel not in differences]
	if unexpected:
		abort("unaccounted payload differences: " + ", ".join(unexpected))
	if missing_expected:
		abort("expected payload differences are absent: " + ", ".join(missing_expected))

	for rel in SERVER_MARKERS:
		path = official / rel
		if not path.is_file():
			abort(f"official server marker is missing: {rel}")
		if sha256(path) != sha256(repack / rel):
			abort(f"official server-side file changed: {rel}")

	php_changed = []
	for rel, path in left.items():
		if rel.endswith(".php") and path.is_file() and sha256(path) != sha256(right[rel]):
			php_changed.append(rel)
	if php_changed:
		abort("PHP files changed: " + ", ".join(php_changed))

	print("payload comparison passed")
	print("accounted differences:")
	for rel in differences:
		print("  " + rel)
	print("official server-side markers unchanged")
	return 0


if __name__ == "__main__":
	sys.exit(main())
