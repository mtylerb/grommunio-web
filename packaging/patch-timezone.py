#!/usr/bin/env python3
"""Apply the tested single-transition timezone correction to official runtime bundles.

The patcher aborts unless each expected original implementation is present
exactly once and the correction is not already applied.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

DEBUG_REL = Path("usr/share/grommunio-web/client/grommunio-debug.js")
MIN_REL = Path("usr/share/grommunio-web/client/grommunio.js")
MAP_REL = Path("usr/share/grommunio-web/client/grommunio.js.map")
GZ_REL = Path("usr/share/grommunio-web/client/grommunio.js.gz")
BR_REL = Path("usr/share/grommunio-web/client/grommunio.js.br")

DEBUG_ORIGINAL = (
	"\t\t} else if(switchCount == 1) {\n"
	"\t\t\t// This should be impossible unless DST started somewhere in the year 2000\n"
	"\t\t\t// and ended more than a year later. This is an error.\n"
	"\t\t\treturn tzStruct;\n"
	"\t\t} else if(switchCount == 2) {"
)

DEBUG_CORRECTED = (
	"\t\t} else if(switchCount == 1) {\n"
	"\t\t\t// A single transition is not a yearly daylight period. Returning an\n"
	"\t\t\t// empty structure left the timezone fields unset and produced\n"
	"\t\t\t// incorrectly timed recurring appointments.\n"
	"\t\t\ttzStruct = {\n"
	"\t\t\t\ttimezone : (new Date()).getTimezoneOffset(),\n"
	"\t\t\t\ttimezonedst : 0,\n"
	"\t\t\t\tdststartday : 0,\n"
	"\t\t\t\tdststartweek : 0,\n"
	"\t\t\t\tdststartmonth : 0,\n"
	"\t\t\t\tdststarthour : 0,\n"
	"\t\t\t\tdstendday : 0,\n"
	"\t\t\t\tdstendweek : 0,\n"
	"\t\t\t\tdstendmonth : 0,\n"
	"\t\t\t\tdstendhour : 0\n"
	"\t\t\t};\n"
	"\n"
	"\t\t\treturn tzStruct;\n"
	"\t\t} else if(switchCount == 2) {"
)

MIN_ORIGINAL = "1==t?i:2==t?"
MIN_CORRECTED = (
	"1==t?i={timezone:(new Date()).getTimezoneOffset(),timezonedst:0,"
	"dststartday:0,dststartweek:0,dststartmonth:0,dststarthour:0,"
	"dstendday:0,dstendweek:0,dstendmonth:0,dstendhour:0}:2==t?"
)

CORRECTED_MARK = "A single transition is not a yearly daylight period"


class PatchError(SystemExit):
	pass


def abort(message: str) -> None:
	raise PatchError(message)


def read_text(path: Path) -> str:
	return path.read_text(encoding="utf-8")


def write_text(path: Path, text: str) -> None:
	path.write_text(text, encoding="utf-8", newline="\n")


def locate_runtime_files(root: Path) -> list[Path]:
	found: list[Path] = []
	client = root / "usr/share/grommunio-web/client"
	if not client.is_dir():
		abort(f"client directory is missing: {client}")
	for path in sorted(client.rglob("*")):
		if not path.is_file():
			continue
		if path.suffix not in {".js", ".map"}:
			continue
		text = path.read_text(encoding="utf-8", errors="replace")
		if "getTimezoneStruct" in text:
			found.append(path.relative_to(root))
	return found


def patch_debug(path: Path) -> None:
	text = read_text(path)
	original_count = text.count(DEBUG_ORIGINAL)
	corrected_count = text.count(DEBUG_CORRECTED)
	if CORRECTED_MARK in text or corrected_count:
		abort(f"{path}: debug bundle is already corrected")
	if original_count == 0:
		abort(f"{path}: expected original debug one-transition implementation is absent")
	if original_count != 1:
		abort(f"{path}: original debug one-transition implementation is ambiguous ({original_count})")
	if text.count("getTimezoneStruct: function()") != 1:
		abort(f"{path}: debug getTimezoneStruct definition count is not 1")
	updated = text.replace(DEBUG_ORIGINAL, DEBUG_CORRECTED, 1)
	if updated.count(DEBUG_ORIGINAL) != 0 or updated.count(DEBUG_CORRECTED) != 1:
		abort(f"{path}: debug replacement did not produce a unique corrected implementation")
	write_text(path, updated)


def patch_minified(path: Path) -> None:
	text = read_text(path)
	original_count = text.count(MIN_ORIGINAL)
	corrected_count = text.count(MIN_CORRECTED)
	if corrected_count or MIN_CORRECTED in text:
		abort(f"{path}: minified bundle is already corrected")
	if original_count == 0:
		abort(f"{path}: expected original minified one-transition implementation is absent")
	if original_count != 1:
		abort(f"{path}: original minified one-transition implementation is ambiguous ({original_count})")
	if text.count("getTimezoneStruct:function()") != 1:
		abort(f"{path}: minified getTimezoneStruct definition count is not 1")
	updated = text.replace(MIN_ORIGINAL, MIN_CORRECTED, 1)
	if updated.count(MIN_ORIGINAL) != 0 or updated.count(MIN_CORRECTED) != 1:
		abort(f"{path}: minified replacement did not produce a unique corrected implementation")
	write_text(path, updated)


def main() -> int:
	parser = argparse.ArgumentParser()
	parser.add_argument("root", type=Path, help="extracted official package root")
	args = parser.parse_args()
	root = args.root.resolve()

	found = locate_runtime_files(root)
	expected = [DEBUG_REL, MIN_REL, MAP_REL]
	if found != expected:
		abort(
			"unexpected getTimezoneStruct files: "
			+ ", ".join(str(path) for path in found)
		)

	debug = root / DEBUG_REL
	minified = root / MIN_REL
	source_map = root / MAP_REL
	gz = root / GZ_REL
	br = root / BR_REL

	for required in (debug, minified, source_map, gz, br):
		if not required.is_file():
			abort(f"required runtime asset is missing: {required}")

	if (root / "usr/share/grommunio-web/client/grommunio-debug.js.gz").exists():
		abort("unexpected compressed debug bundle is present")
	if (root / "usr/share/grommunio-web/client/grommunio-debug.js.br").exists():
		abort("unexpected compressed debug bundle is present")

	source_map_data = json.loads(read_text(source_map))
	if "sourcesContent" in source_map_data:
		abort("source map unexpectedly contains sourcesContent")
	if source_map_data.get("sources") != ["grommunio-debug.js"]:
		abort("source map does not reference only grommunio-debug.js")

	patch_debug(debug)
	patch_minified(minified)
	print("patched debug and minified runtime bundles")
	return 0


if __name__ == "__main__":
	sys.exit(main())
