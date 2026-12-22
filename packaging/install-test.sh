#!/bin/bash
# Install the official package, upgrade to the repack, and roll back.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=constants.sh
. "$ROOT/packaging/constants.sh"

OFFICIAL_DEB="${1:-$ROOT/build/official/$OFFICIAL_DEB_NAME}"
REPACK_DEB="${2:-$ROOT/artifacts/$TARGET_DEB_NAME}"
REPORT="${3:-$ROOT/validation-report.txt}"

say() {
	printf '%s\n' "$*" | tee -a "$REPORT"
}
fail() {
	say "FAIL: $*"
	exit 1
}

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends opensysusers init-system-helpers

say ""
say "Installation, upgrade and rollback"
dpkg --force-depends --force-confdef --force-confold -i "$OFFICIAL_DEB"
[ "$(dpkg-query -W -f '${Version}' grommunio-web)" = "$OFFICIAL_VERSION" ] || fail "official install version mismatch"
grep -q 'This should be impossible unless DST started somewhere in the year 2000' /usr/share/grommunio-web/client/grommunio-debug.js || fail "official install did not provide the unpatched debug bundle"
test -L /usr/share/grommunio-web/config.php
[ "$(readlink /usr/share/grommunio-web/config.php)" = "/etc/grommunio-web/config.php" ] || fail "config.php symlink mismatch"

printf '\n// draco-local-config-marker\n' >> /etc/grommunio-web/config.php
printf '\n// draco-local-maps-marker\n' >> /etc/grommunio-web/config-maps.php
cp -a /etc/grommunio-web/config.php /tmp/config.kept
cp -a /etc/grommunio-web/config-maps.php /tmp/maps.kept

dpkg --force-depends --force-confdef --force-confold -i "$REPACK_DEB"
[ "$(dpkg-query -W -f '${Version}' grommunio-web)" = "$TARGET_VERSION" ] || fail "upgrade version mismatch"
cmp -s /tmp/config.kept /etc/grommunio-web/config.php || fail "local config.php was not kept"
cmp -s /tmp/maps.kept /etc/grommunio-web/config-maps.php || fail "local config-maps.php was not kept"
grep -q 'A single transition is not a yearly daylight period' /usr/share/grommunio-web/client/grommunio-debug.js || fail "upgrade did not install the patched debug bundle"
grep -F '1==t?i={timezone:(new Date()).getTimezoneOffset()' /usr/share/grommunio-web/client/grommunio.js >/dev/null || fail "upgrade did not install the patched minified bundle"
gzip -dc /usr/share/grommunio-web/client/grommunio.js.gz | cmp -s - /usr/share/grommunio-web/client/grommunio.js || fail "installed gzip sibling does not match patched minified bundle"
[ "$(tr -d '\n' < /usr/share/grommunio-web/version)" = "$TARGET_VERSION" ] || fail "installed version file mismatch"
[ "$(stat -c %a /var/lib/grommunio-web)" = "770" ] || fail "state directory mode mismatch"
[ "$(stat -c %U:%G /var/lib/grommunio-web)" = "groweb:groweb" ] || fail "state directory owner mismatch"
[ "$(readlink /usr/share/grommunio-web/server/includes/mapi)" = "../../../php-mapi/includes" ] || fail "mapi symlink mismatch"
BUNDLE_DEBUG=/usr/share/grommunio-web/client/grommunio-debug.js \
BUNDLE_MIN=/usr/share/grommunio-web/client/grommunio.js \
node --test "$ROOT/tests/timezoneStructRuntimeTest.js" >/tmp/install-runtime-tests.txt
say "upgrade installed the patched runtime and kept local conffiles"

dpkg --force-depends --force-confdef --force-confold -i "$OFFICIAL_DEB"
[ "$(dpkg-query -W -f '${Version}' grommunio-web)" = "$OFFICIAL_VERSION" ] || fail "rollback version mismatch"
cmp -s /tmp/config.kept /etc/grommunio-web/config.php || fail "rollback did not keep local config.php"
cmp -s /tmp/maps.kept /etc/grommunio-web/config-maps.php || fail "rollback did not keep local config-maps.php"
grep -q 'This should be impossible unless DST started somewhere in the year 2000' /usr/share/grommunio-web/client/grommunio-debug.js || fail "rollback did not restore the official debug bundle"
[ "$(tr -d '\n' < /usr/share/grommunio-web/version)" = "$OFFICIAL_VERSION" ] || fail "rollback version file mismatch"

say "official install, deployment upgrade and official rollback completed"
say "locally modified config.php and config-maps.php were kept"
say "rollback version: $(dpkg-query -W -f '${Version}' grommunio-web)"
