#!/bin/bash
# Rebuild the official Debian package after applying the timezone correction.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=constants.sh
. "$ROOT/packaging/constants.sh"

OFFICIAL_DEB="${1:-$ROOT/build/official/$OFFICIAL_DEB_NAME}"
OUTDIR="${2:-$ROOT/artifacts}"
WORKDIR="${3:-$ROOT/build/repack}"

need() {
	command -v "$1" >/dev/null 2>&1 || {
		echo "missing required tool: $1" >&2
		exit 1
	}
}

need dpkg-deb
need python3
need gzip
need brotli
need md5sum
need node

if [ "$(id -u)" -ne 0 ]; then
	echo "rebuild-package.sh must run as root to preserve package ownership" >&2
	exit 1
fi

actual_sha="$(sha256sum "$OFFICIAL_DEB" | awk '{print $1}')"
if [ "$actual_sha" != "$OFFICIAL_SHA256" ]; then
	echo "official package SHA256 mismatch: $actual_sha" >&2
	exit 1
fi
if [ "$(dpkg-deb -f "$OFFICIAL_DEB" Version)" != "$OFFICIAL_VERSION" ]; then
	echo "official package version mismatch" >&2
	exit 1
fi

rm -rf "$WORKDIR"
mkdir -p "$WORKDIR/tree" "$OUTDIR"
dpkg-deb -R "$OFFICIAL_DEB" "$WORKDIR/tree"
chmod 755 "$WORKDIR/tree/DEBIAN"
chmod 644 "$WORKDIR/tree/DEBIAN/control" "$WORKDIR/tree/DEBIAN/conffiles" "$WORKDIR/tree/DEBIAN/md5sums"
chmod 755 "$WORKDIR/tree/DEBIAN/postinst" "$WORKDIR/tree/DEBIAN/postrm" "$WORKDIR/tree/DEBIAN/prerm"

python3 "$ROOT/packaging/patch-timezone.py" "$WORKDIR/tree"

CLIENT="$WORKDIR/tree/usr/share/grommunio-web/client"
node --check "$CLIENT/grommunio-debug.js"
node --check "$CLIENT/grommunio.js"

rm -f "$CLIENT/grommunio.js.gz" "$CLIENT/grommunio.js.br"
gzip -n -9 -c "$CLIENT/grommunio.js" > "$CLIENT/grommunio.js.gz"
brotli -q 11 -c "$CLIENT/grommunio.js" > "$CLIENT/grommunio.js.br"
gzip -dc "$CLIENT/grommunio.js.gz" | cmp -s - "$CLIENT/grommunio.js"
brotli -d -c "$CLIENT/grommunio.js.br" | cmp -s - "$CLIENT/grommunio.js"
chmod 644 "$CLIENT/grommunio.js.gz" "$CLIENT/grommunio.js.br"
chown root:root "$CLIENT/grommunio.js.gz" "$CLIENT/grommunio.js.br"

VERSION_FILE="$WORKDIR/tree/usr/share/grommunio-web/version"
current_version="$(tr -d '\n' < "$VERSION_FILE")"
if [ "$current_version" != "$OFFICIAL_VERSION" ]; then
	echo "unexpected version file contents: $current_version" >&2
	exit 1
fi
printf '%s\n' "$TARGET_VERSION" > "$VERSION_FILE"
chmod 644 "$VERSION_FILE"
chown root:root "$VERSION_FILE"

python3 - "$WORKDIR/tree/DEBIAN/control" "$OFFICIAL_VERSION" "$TARGET_VERSION" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
official, target = sys.argv[2], sys.argv[3]
text = path.read_text(encoding="utf-8")
old = f"Version: {official}\n"
new = f"Version: {target}\n"
if text.count(old) != 1:
    raise SystemExit("control Version field is absent or ambiguous")
if f"Version: {target}\n" in text:
    raise SystemExit("control Version is already the target version")
path.write_text(text.replace(old, new, 1), encoding="utf-8", newline="\n")
PY

CHANGELOG="$WORKDIR/tree/usr/share/doc/grommunio-web/changelog.Debian.gz"
if [ ! -f "$CHANGELOG" ]; then
	echo "official changelog is missing" >&2
	exit 1
fi
gzip -dc "$CHANGELOG" > "$WORKDIR/changelog.Debian"
python3 - "$WORKDIR/changelog.Debian" "$TARGET_VERSION" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
version = sys.argv[2]
original = path.read_text(encoding="utf-8")
if version in original:
    raise SystemExit("changelog already contains the target version")
entry = (
    f"grommunio-web ({version}) unstable; urgency=medium\n"
    "\n"
    "  * Downstream binary repack of the official Debian 13 package.\n"
    "  * Apply the tested single-transition Date.getTimezoneStruct correction\n"
    "    to the debug and minified runtime bundles, and regenerate the\n"
    "    corresponding gzip and brotli assets.\n"
    "\n"
    " -- Draco deployment <noreply@localhost>  Tue, 22 Dec 2026 12:00:00 +0000\n"
    "\n"
)
path.write_text(entry + original, encoding="utf-8", newline="\n")
PY
gzip -n -9 -c "$WORKDIR/changelog.Debian" > "$CHANGELOG"
chmod 644 "$CHANGELOG"
chown root:root "$CHANGELOG"

python3 - "$WORKDIR/tree" <<'PY'
from pathlib import Path
import hashlib
import os
import sys

root = Path(sys.argv[1])
lines = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames.sort()
    rel_dir = Path(dirpath).relative_to(root)
    if rel_dir.parts[:1] == ("DEBIAN",):
        continue
    for name in sorted(filenames):
        path = Path(dirpath) / name
        if path.is_symlink() or not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        digest = hashlib.md5(path.read_bytes()).hexdigest()
        lines.append(f"{digest}  {rel}")
(root / "DEBIAN/md5sums").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
PY

installed_size="$(du -ks --exclude=DEBIAN "$WORKDIR/tree" | awk '{print $1}')"
python3 - "$WORKDIR/tree/DEBIAN/control" "$installed_size" <<'PY'
from pathlib import Path
import re
import sys
path = Path(sys.argv[1])
size = sys.argv[2]
text = path.read_text(encoding="utf-8")
updated, count = re.subn(r"^Installed-Size: .*$", f"Installed-Size: {size}", text, count=1, flags=re.M)
if count != 1:
    raise SystemExit("Installed-Size field is absent or ambiguous")
path.write_text(updated, encoding="utf-8", newline="\n")
PY

# Keep official control metadata otherwise unchanged.
for field in Depends Conflicts Replaces Provides Architecture Maintainer Section Priority; do
	official_value="$(dpkg-deb -f "$OFFICIAL_DEB" "$field")"
	new_value="$(awk -v f="$field" 'BEGIN{FS=": "} $1==f {print substr($0, length(f)+3); exit}' "$WORKDIR/tree/DEBIAN/control")"
	if [ "$official_value" != "$new_value" ]; then
		echo "control field $field changed unexpectedly" >&2
		exit 1
	fi
done
cmp -s <(dpkg-deb --ctrl-tarfile "$OFFICIAL_DEB" | tar -xO ./conffiles) "$WORKDIR/tree/DEBIAN/conffiles"
for script in postinst postrm prerm; do
	dpkg-deb --ctrl-tarfile "$OFFICIAL_DEB" | tar -xO "./$script" | cmp -s - "$WORKDIR/tree/DEBIAN/$script"
done

export SOURCE_DATE_EPOCH
rm -f "$OUTDIR/$TARGET_DEB_NAME"
dpkg-deb --root-owner-group -b "$WORKDIR/tree" "$OUTDIR/$TARGET_DEB_NAME"
echo "built $OUTDIR/$TARGET_DEB_NAME"
sha256sum "$OUTDIR/$TARGET_DEB_NAME"
