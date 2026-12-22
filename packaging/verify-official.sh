#!/bin/bash
# Download and verify the official Debian 13 grommunio-web package against
# signed repository metadata and the expected SHA256.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=constants.sh
. "$ROOT/packaging/constants.sh"

WORKDIR="${1:-$ROOT/build/official}"
mkdir -p "$WORKDIR"
cd "$WORKDIR"

need() {
	command -v "$1" >/dev/null 2>&1 || {
		echo "missing required tool: $1" >&2
		exit 1
	}
}

need curl
need gpg
need sha256sum
need gzip
need python3

curl -fsSL -o RPM-GPG-KEY-grommunio "$GPG_KEY_URL"
curl -fsSL -o InRelease "$INRELEASE_URL"
curl -fsSL -o Release "$RELEASE_URL"
curl -fsSL -o Release.gpg "$RELEASE_GPG_URL"
curl -fsSL -o Packages.gz "$PACKAGES_GZ_URL"
curl -fsSL -o "$OFFICIAL_DEB_NAME" "$OFFICIAL_DEB_URL"
gzip -dc Packages.gz > Packages

rm -f grommunio.gpg
gpg --batch --dearmor -o grommunio.gpg RPM-GPG-KEY-grommunio
actual_fp="$(gpg --batch --with-colons --show-keys grommunio.gpg | awk -F: '/^fpr:/ {print $10; exit}')"
if [ "$actual_fp" != "$GPG_FINGERPRINT" ]; then
	echo "unexpected repository key fingerprint: $actual_fp" >&2
	exit 1
fi

gpg --batch --no-default-keyring --keyring "$WORKDIR/grommunio.gpg" --verify InRelease
gpg --batch --no-default-keyring --keyring "$WORKDIR/grommunio.gpg" --verify Release.gpg Release

packages_sha="$(sha256sum Packages | awk '{print $1}')"
packages_gz_sha="$(sha256sum Packages.gz | awk '{print $1}')"
if [ "$packages_sha" != "$PACKAGES_SHA256" ]; then
	echo "Packages SHA256 mismatch: $packages_sha" >&2
	exit 1
fi
if [ "$packages_gz_sha" != "$PACKAGES_GZ_SHA256" ]; then
	echo "Packages.gz SHA256 mismatch: $packages_gz_sha" >&2
	exit 1
fi
grep -F "$PACKAGES_SHA256" Release >/dev/null
grep -F "$PACKAGES_GZ_SHA256" Release >/dev/null

python3 - "$WORKDIR/Packages" "$OFFICIAL_VERSION" "$OFFICIAL_DEB_NAME" "$OFFICIAL_SHA256" "$OFFICIAL_SIZE" "$OFFICIAL_SHA1" "$OFFICIAL_MD5" "$OFFICIAL_SHA512" <<'PY'
import sys
from pathlib import Path

packages, version, filename, sha256, size, sha1, md5, sha512 = sys.argv[1:]
text = Path(packages).read_text(encoding="utf-8")
entry = None
for block in text.split("\n\n"):
    if block.startswith("Package: grommunio-web\n") and f"Version: {version}\n" in block:
        entry = block
        break
if entry is None:
    raise SystemExit("official Packages entry for the expected version is absent")

required = {
    "Filename": f"pool/main/g/grommunio-web/{filename}",
    "Size": size,
    "SHA256": sha256,
    "SHA1": sha1,
    "MD5sum": md5,
    "SHA512": sha512,
}
fields = {}
for line in entry.splitlines():
    if ": " in line:
        key, value = line.split(": ", 1)
        fields[key] = value
for key, expected in required.items():
    actual = fields.get(key)
    if actual != expected:
        raise SystemExit(f"Packages {key} mismatch: {actual!r} != {expected!r}")
print("Packages entry matches the expected official package")
PY

deb_sha="$(sha256sum "$OFFICIAL_DEB_NAME" | awk '{print $1}')"
deb_size="$(stat -c %s "$OFFICIAL_DEB_NAME")"
if [ "$deb_sha" != "$OFFICIAL_SHA256" ]; then
	echo "downloaded package SHA256 mismatch: $deb_sha" >&2
	exit 1
fi
if [ "$deb_size" != "$OFFICIAL_SIZE" ]; then
	echo "downloaded package size mismatch: $deb_size" >&2
	exit 1
fi

echo "official package verified: $WORKDIR/$OFFICIAL_DEB_NAME"
echo "sha256 $deb_sha"
