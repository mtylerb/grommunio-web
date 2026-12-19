#!/bin/bash
# Compare this deployment package with official grommunio-web 5.3.15, then install
# that package, upgrade, and roll back. Local /etc/grommunio-web edits must remain.
set -eu

OFFICIAL_URL="https://download.grommunio.com/community/Debian_13/pool/main/g/grommunio-web/grommunio-web_5.3.15.gd98f70102-1+826.1_all.deb"
OFFICIAL_DEB="/tmp/grommunio-web_official.deb"
OFFICIAL_SHA256="8fd575ef4556ce7e76bde634c9eaeef90fcc5f6d4920722d17dd8de992bf76c8e"
OFFICIAL_SAVED="debian/official/grommunio-web_5.3.15.gd98f70102-1+826.1_all.deb"
REPORT="${1:-validation-report.txt}"
ROOT="$(pwd)"
PARENT="$(dirname "$ROOT")"

export DEBIAN_FRONTEND=noninteractive

say() {
	printf '%s\n' "$*" | tee -a "$REPORT"
}

fail() {
	say "FAIL: $*"
	exit 1
}

: > "$REPORT"
say "Debian 13 package validation"

apt-get update
apt-get install -y --no-install-recommends ca-certificates curl opensysusers init-system-helpers
if curl -fsSL -o "$OFFICIAL_DEB" "$OFFICIAL_URL"; then
	say "downloaded official package from $OFFICIAL_URL"
else
	say "official download URL is unavailable; using the saved official package"
	test -f "$OFFICIAL_SAVED"
	cp "$OFFICIAL_SAVED" "$OFFICIAL_DEB"
fi
actual="$(sha256sum "$OFFICIAL_DEB" | cut -d ' ' -f 1)"
say "official package sha256 $actual"
if [ "$actual" != "$OFFICIAL_SHA256" ]; then
	fail "official package checksum mismatch"
fi
test "$(dpkg-deb -f "$OFFICIAL_DEB" Version)" = "5.3.15.gd98f70102-1+826.1"

mapfile -t built < <(find "$PARENT" -maxdepth 1 -type f -name 'grommunio-web_*+draco1*_all.deb')
if [ "${#built[@]}" -ne 1 ]; then
	fail "expected one deployment deb in $PARENT, found ${built[*]:-none}"
fi
REVIEW_DEB="${built[0]}"

say "Official: $(dpkg-deb -f "$OFFICIAL_DEB" Version)"
say "Package: $(dpkg-deb -f "$REVIEW_DEB" Version)"

rm -rf /tmp/official-tree /tmp/review-tree /tmp/official-ctrl /tmp/review-ctrl
mkdir -p /tmp/official-tree /tmp/review-tree /tmp/official-ctrl /tmp/review-ctrl
dpkg-deb -x "$OFFICIAL_DEB" /tmp/official-tree
dpkg-deb -x "$REVIEW_DEB" /tmp/review-tree
dpkg-deb --ctrl-tarfile "$OFFICIAL_DEB" | tar -x -C /tmp/official-ctrl
dpkg-deb --ctrl-tarfile "$REVIEW_DEB" | tar -x -C /tmp/review-ctrl

say ""
say "Conffiles"
if ! cmp -s /tmp/official-ctrl/conffiles /tmp/review-ctrl/conffiles; then
	diff -u /tmp/official-ctrl/conffiles /tmp/review-ctrl/conffiles || true
	fail "conffile list differs"
fi
while read -r conf; do
	[ -n "$conf" ] || continue
	if ! cmp -s "/tmp/official-tree${conf}" "/tmp/review-tree${conf}"; then
		diff -u "/tmp/official-tree${conf}" "/tmp/review-tree${conf}" || true
		fail "conffile content differs: $conf"
	fi
done < /tmp/official-ctrl/conffiles
say "conffile list and contents match, including /etc/grommunio-web"

say ""
say "Symlinks"
(cd /tmp/official-tree && find . -type l -printf '%p -> %l\n' | sort > /tmp/official-links)
(cd /tmp/review-tree && find . -type l -printf '%p -> %l\n' | sort > /tmp/review-links)
if ! cmp -s /tmp/official-links /tmp/review-links; then
	diff -u /tmp/official-links /tmp/review-links || true
	fail "symlink targets differ"
fi
say "symlink targets match"

say ""
say "Packaging paths"
for prefix in etc usr/lib/systemd usr/lib/sysusers.d usr/libexec usr/share/grommunio-common usr/share/grommunio-auth var/lib/grommunio-web; do
	(cd /tmp/official-tree && find "$prefix" -print | sort > /tmp/off-paths)
	(cd /tmp/review-tree && find "$prefix" -print | sort > /tmp/rev-paths)
	if ! cmp -s /tmp/off-paths /tmp/rev-paths; then
		diff -u /tmp/off-paths /tmp/rev-paths || true
		fail "path list differs under $prefix"
	fi
done
say "etc, units, sysusers, nginx, auth script and state directories match"

say ""
say "Shared packaging files"
for path in \
	usr/share/grommunio-common/nginx/locations.d/grommunio-web.conf \
	usr/share/grommunio-common/nginx/upstreams.d/grommunio-web.conf \
	usr/lib/systemd/system/grommunio-web-session-cleanup.service \
	usr/lib/systemd/system/grommunio-web-session-cleanup.timer \
	usr/libexec/grommunio-web/session-cleanup \
	usr/lib/sysusers.d/grommunio-web.conf \
	usr/share/grommunio-auth/adaptor-config-scripts/setup-gk-app-g-web
do
	if ! cmp -s "/tmp/official-tree/$path" "/tmp/review-tree/$path"; then
		diff -u "/tmp/official-tree/$path" "/tmp/review-tree/$path" || true
		fail "file differs: $path"
	fi
done
say "nginx, systemd, sysusers, session cleanup and keycloak script match"

say ""
say "Payload paths present in the official package"
(cd /tmp/official-tree && find . -print | sed 's#^\./##' | sort > /tmp/off-all)
(cd /tmp/review-tree && find . -print | sed 's#^\./##' | sort > /tmp/rev-all)
missing="$(comm -23 /tmp/off-all /tmp/rev-all || true)"
if [ -n "$missing" ]; then
	printf '%s\n' "$missing"
	fail "review package is missing official paths"
fi
say "every official path is present"

say ""
say "Installation, upgrade and rollback"
dpkg --force-depends --force-confdef --force-confold -i "$OFFICIAL_DEB"
test -L /usr/share/grommunio-web/config.php
test "$(readlink /usr/share/grommunio-web/config.php)" = "/etc/grommunio-web/config.php"
printf '\n// draco-local-config-marker\n' >> /etc/grommunio-web/config.php
printf '\n// draco-local-maps-marker\n' >> /etc/grommunio-web/config-maps.php
grep -q "define('PLUGIN_FILES_REDIS_DATABASE', 1);" /etc/grommunio-web/config-files.php
printf '\n// draco-local-files-marker\n' >> /etc/grommunio-web/config-files.php
cp -a /etc/grommunio-web/config.php /tmp/config.kept
cp -a /etc/grommunio-web/config-maps.php /tmp/maps.kept
cp -a /etc/grommunio-web/config-files.php /tmp/files.kept

dpkg --force-depends --force-confdef --force-confold -i "$REVIEW_DEB"
cmp -s /tmp/config.kept /etc/grommunio-web/config.php
cmp -s /tmp/maps.kept /etc/grommunio-web/config-maps.php
cmp -s /tmp/files.kept /etc/grommunio-web/config-files.php
grep -q 'draco-local-config-marker' /etc/grommunio-web/config.php
grep -q 'draco-local-maps-marker' /etc/grommunio-web/config-maps.php
grep -q 'draco-local-files-marker' /etc/grommunio-web/config-files.php
grep -q "define('PLUGIN_FILES_REDIS_DATABASE', 1);" /etc/grommunio-web/config-files.php
grep -q '1+826.1+draco1' /usr/share/grommunio-web/version
node --test client/grommunio/test/timezoneStructTest.js
test "$(stat -c %a /var/lib/grommunio-web)" = "770"
test "$(stat -c %U:%G /var/lib/grommunio-web)" = "groweb:groweb"
test "$(readlink /usr/share/grommunio-web/server/includes/mapi)" = "../../../php-mapi/includes"

dpkg --force-depends --force-confdef --force-confold -i "$OFFICIAL_DEB"
cmp -s /tmp/config.kept /etc/grommunio-web/config.php
cmp -s /tmp/maps.kept /etc/grommunio-web/config-maps.php
cmp -s /tmp/files.kept /etc/grommunio-web/config-files.php
grep -q "define('PLUGIN_FILES_REDIS_DATABASE', 1);" /etc/grommunio-web/config-files.php
grep -q '5.3.15.gd98f70102-1+826.1' /usr/share/grommunio-web/version
test "$(dpkg-query -W -f '${Version}' grommunio-web)" = "5.3.15.gd98f70102-1+826.1"

say "official install, deployment upgrade and official rollback completed"
say "locally modified config.php, config-maps.php and config-files.php were kept"
say "Files Redis database remained 1"
say "deployment version: 5.3.15.gd98f70102-1+826.1+draco1"
say "rollback version: $(dpkg-query -W -f '${Version}' grommunio-web)"
say "state directory mode 0770 owner groweb:groweb"
say "timezone regression passed after the deployment upgrade"
say "validation report: $REPORT"
