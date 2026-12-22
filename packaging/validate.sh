#!/bin/bash
# Validate the patched runtime bundles and the rebuilt Debian package.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=constants.sh
. "$ROOT/packaging/constants.sh"

OFFICIAL_DEB="${1:-$ROOT/build/official/$OFFICIAL_DEB_NAME}"
REPACK_DEB="${2:-$ROOT/artifacts/$TARGET_DEB_NAME}"
REPORT="${3:-$ROOT/validation-report.txt}"
WORKDIR="${4:-$ROOT/build/validate}"

: > "$REPORT"
say() {
	printf '%s\n' "$*" | tee -a "$REPORT"
}
fail() {
	say "FAIL: $*"
	exit 1
}

if [ "$(id -u)" -ne 0 ]; then
	fail "validate.sh must run as root to preserve extracted ownership"
fi

rm -rf "$WORKDIR"
mkdir -p "$WORKDIR/official" "$WORKDIR/repack" "$WORKDIR/official-ctrl" "$WORKDIR/repack-ctrl"
dpkg-deb -R "$OFFICIAL_DEB" "$WORKDIR/official"
dpkg-deb -R "$REPACK_DEB" "$WORKDIR/repack"
dpkg-deb --ctrl-tarfile "$OFFICIAL_DEB" | tar -x -C "$WORKDIR/official-ctrl"
dpkg-deb --ctrl-tarfile "$REPACK_DEB" | tar -x -C "$WORKDIR/repack-ctrl"

say "Official package: $(dpkg-deb -f "$OFFICIAL_DEB" Version) $(sha256sum "$OFFICIAL_DEB" | awk '{print $1}')"
say "Repackaged package: $(dpkg-deb -f "$REPACK_DEB" Version) $(sha256sum "$REPACK_DEB" | awk '{print $1}')"

[ "$(dpkg-deb -f "$REPACK_DEB" Version)" = "$TARGET_VERSION" ] || fail "repackaged version is not $TARGET_VERSION"
[ "$(tr -d '\n' < "$WORKDIR/repack/usr/share/grommunio-web/version")" = "$TARGET_VERSION" ] || fail "installed version file was not updated"

say ""
say "Control metadata"
for field in Depends Conflicts Replaces Provides Architecture Maintainer Section Priority; do
	[ "$(dpkg-deb -f "$OFFICIAL_DEB" "$field")" = "$(dpkg-deb -f "$REPACK_DEB" "$field")" ] || fail "control field $field differs"
done
cmp -s "$WORKDIR/official-ctrl/conffiles" "$WORKDIR/repack-ctrl/conffiles" || fail "conffiles differ"
for script in postinst postrm prerm; do
	cmp -s "$WORKDIR/official-ctrl/$script" "$WORKDIR/repack-ctrl/$script" || fail "$script differs"
done
say "dependencies, conffiles and maintainer scripts match the official package"

say ""
say "JavaScript syntax"
node --check "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio-debug.js"
node --check "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js"
say "patched debug and minified bundles parse"

say ""
say "Compressed runtime assets"
gzip -dc "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js.gz" | cmp -s - "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js" || fail "gzip sibling does not match patched grommunio.js"
brotli -d -c "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js.br" | cmp -s - "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js" || fail "brotli sibling does not match patched grommunio.js"
if gzip -dc "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js.gz" | grep -F '1==t?i:2==t?' >/dev/null; then
	fail "gzip sibling still contains the unpatched minified implementation"
fi
if brotli -d -c "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js.br" | grep -F '1==t?i:2==t?' >/dev/null; then
	fail "brotli sibling still contains the unpatched minified implementation"
fi
say "gzip and brotli siblings decompress to the patched minified bundle"
say "nginx gzip_static can therefore not serve the official unpatched minified bundle"

say ""
say "Unpatched official runtime fails the one-transition cases"
if BUNDLE_DEBUG="$WORKDIR/official/usr/share/grommunio-web/client/grommunio-debug.js" \
	BUNDLE_MIN="$WORKDIR/official/usr/share/grommunio-web/client/grommunio.js" \
	node --test "$ROOT/tests/timezoneStructRuntimeTest.js" > "$WORKDIR/unpatched-tests.txt" 2>&1; then
	fail "unpatched official runtime unexpectedly passed the regression suite"
fi
grep -F "one offset increase" "$WORKDIR/unpatched-tests.txt" >/dev/null || fail "unpatched failure output did not mention the one-transition case"
if grep -F "TypeError" "$WORKDIR/unpatched-tests.txt" >/dev/null; then
	fail "unpatched runtime failed because the test harness could not execute the bundle"
fi
grep -F "AssertionError" "$WORKDIR/unpatched-tests.txt" >/dev/null || fail "unpatched runtime did not fail the timezone assertions"
say "official debug and minified bundles fail the single-transition regression"

say ""
say "Patched runtime regression"
BUNDLE_DEBUG="$WORKDIR/repack/usr/share/grommunio-web/client/grommunio-debug.js" \
BUNDLE_MIN="$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js" \
node --test "$ROOT/tests/timezoneStructRuntimeTest.js" | tee -a "$REPORT"
say "patched debug and minified bundles passed the runtime regression suite"

say ""
say "Payload comparison"
python3 "$ROOT/packaging/compare-payloads.py" "$WORKDIR/official" "$WORKDIR/repack" | tee -a "$REPORT"

say ""
say "Source map and cache identifiers"
python3 - "$WORKDIR/official/usr/share/grommunio-web/client/grommunio.js.map" "$WORKDIR/repack/usr/share/grommunio-web/client/grommunio.js.map" <<'PY' | tee -a "$REPORT"
import json, sys
from pathlib import Path
official = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
repack = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
if official != repack:
    raise SystemExit("source map changed")
if official.get("sources") != ["grommunio-debug.js"]:
    raise SystemExit("unexpected source map sources")
if "sourcesContent" in official:
    raise SystemExit("source map contains sourcesContent")
print("source map is unchanged, has no sourcesContent, and is not an executable runtime bundle")
PY
[ "$(tr -d '\n' < "$WORKDIR/official/usr/share/grommunio-web/cachebuster")" = "$(tr -d '\n' < "$WORKDIR/repack/usr/share/grommunio-web/cachebuster")" ] || fail "cachebuster file changed"
say "cachebuster file is unchanged; asset URLs use the version file query string"
say "version file changed from $OFFICIAL_VERSION to $TARGET_VERSION so browsers fetch the patched bundles"

say ""
say "PHP syntax of official server files"
if command -v php >/dev/null 2>&1; then
	find "$WORKDIR/repack/usr/share/grommunio-web" -name '*.php' -type f -print0 | xargs -0 -n1 php -l >/dev/null
	say "php -l passed for packaged PHP files"
else
	say "php -l was not run because php-cli is unavailable"
fi

say ""
say "validation report: $REPORT"
