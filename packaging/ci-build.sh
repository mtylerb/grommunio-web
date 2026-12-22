#!/bin/bash
# End-to-end binary repack, validation and Debian 13 install test.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=constants.sh
. "$ROOT/packaging/constants.sh"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
	ca-certificates \
	curl \
	gnupg \
	dpkg-dev \
	python3 \
	gzip \
	brotli \
	nodejs \
	tzdata \
	php-cli \
	opensysusers \
	init-system-helpers

if [ "$(id -u)" -ne 0 ]; then
	echo "ci-build.sh must run as root" >&2
	exit 1
fi

# Keep extracted trees on a Linux filesystem. A Windows or drvfs mount
# reports directory mode 0777, which dpkg-deb refuses for DEBIAN/.
BUILDROOT="${BUILDROOT:-/var/tmp/grommunio-binrepack}"
rm -rf "$BUILDROOT" "$ROOT/build" "$ROOT/artifacts"
mkdir -p "$BUILDROOT" "$ROOT/artifacts"

bash "$ROOT/packaging/verify-official.sh" "$BUILDROOT/official"
bash "$ROOT/packaging/rebuild-package.sh" \
	"$BUILDROOT/official/$OFFICIAL_DEB_NAME" \
	"$BUILDROOT/artifacts" \
	"$BUILDROOT/repack"
bash "$ROOT/packaging/validate.sh" \
	"$BUILDROOT/official/$OFFICIAL_DEB_NAME" \
	"$BUILDROOT/artifacts/$TARGET_DEB_NAME" \
	"$BUILDROOT/validation-report.txt" \
	"$BUILDROOT/validate"
bash "$ROOT/packaging/install-test.sh" \
	"$BUILDROOT/official/$OFFICIAL_DEB_NAME" \
	"$BUILDROOT/artifacts/$TARGET_DEB_NAME" \
	"$BUILDROOT/validation-report.txt"

cp "$BUILDROOT/artifacts/$TARGET_DEB_NAME" "$ROOT/artifacts/"
cp "$BUILDROOT/validation-report.txt" "$ROOT/artifacts/validation-report.txt"
cp "$BUILDROOT/validation-report.txt" "$ROOT/validation-report.txt"
(
	cd "$ROOT/artifacts"
	sha256sum "$TARGET_DEB_NAME" validation-report.txt | tee SHA256SUMS
)

echo "binary repack completed"
