grommunio Web downstream binary repack
======================================

This branch is a downstream repackaging of the official Debian 13 binary
distribution of grommunio Web. It is not a source build from commit
``5ccb19daf``, and it does not substitute public master or reconstruct the
unpublished source history.

The exact upstream source commit ``5ccb19daf`` is unavailable publicly. The
authoritative deployment baseline is therefore the official package:

- Package: ``grommunio-web_5.3.112.g5ccb19daf-1+838.1_all.deb``
- SHA256: ``778c4ed4453748b86a29a10271efe021e7a4963c1d64f63d02d8ca3168e7ef29``
- Repository: ``https://download.grommunio.com/community/Debian_13/``
- Target package: ``grommunio-web_5.3.112.g5ccb19daf-1+838.1+draco1_all.deb``

The only functional change is the previously tested single-transition
correction from ``fix/recurrence-timezone-minimal`` / PR #237. When
``Date.getTimezoneStruct()`` finds exactly one UTC offset change in the
current calendar year, the patched runtime returns the offset currently in
effect and clears the daylight fields. All other official JavaScript and PHP
functionality is preserved, including unpublished server-side changes that
are present in the official package and absent from public master.

This branch does not contain the Canadian PO Box geocoding changes, and it
does not modify PR #237 or ``fix/recurrence-timezone-minimal``.

Provenance
==========

The packaging scripts download the official package from the signed
grommunio Debian 13 repository and abort unless all of the following hold:

- ``InRelease`` and ``Release.gpg`` verify with the grommunio repository
  signing key ``87B1 B28E 1E1F 6721 798C D1CD F448 DE9B 1BE2 31D9``
- ``Packages`` and ``Packages.gz`` match the hashes published in ``Release``
- the ``grommunio-web`` stanza matches the expected version, filename, size
  and checksums
- the downloaded ``.deb`` matches SHA256
  ``778c4ed4453748b86a29a10271efe021e7a4963c1d64f63d02d8ca3168e7ef29``

Patching procedure
==================

On a Debian 13 system with root privileges::

    bash packaging/ci-build.sh

That command verifies the official package, extracts it with ``dpkg-deb -R``,
and runs ``packaging/patch-timezone.py``. The patcher locates every client
file containing ``getTimezoneStruct()`` and requires that set to be exactly:

- ``client/grommunio-debug.js``
- ``client/grommunio.js``
- ``client/grommunio.js.map``

It then replaces the unique original one-transition implementation in the
debug and minified runtime bundles. The patcher aborts if the original
implementation is absent, ambiguous, or already corrected.

``grommunio.js.gz`` and ``grommunio.js.br`` are regenerated from the patched
minified bundle. The official nginx snippet enables ``gzip_static``, and the
package comment documents brotli siblings for ``brotli_static``. Leaving the
official compressed files in place would allow a browser to receive the
unpatched minified runtime.

The source map is not an executable runtime bundle. It has no
``sourcesContent`` and is left unchanged. Asset URLs are cache-busted with
``?version=`` plus the contents of the installed ``version`` file, so that
file is updated to ``5.3.112.g5ccb19daf-1+838.1+draco1``. The separate
``cachebuster`` file is unused by the official asset loader and is left
unchanged.

The Debian control version is updated, ``Installed-Size`` and ``md5sums``
are regenerated, and the official dependencies, conffiles, maintainer
scripts, ownership, permissions and symlinks are preserved.

Validation
==========

``packaging/validate.sh`` runs the timezone regression suite against the
extracted debug and minified runtime bundles, checks JavaScript syntax,
confirms that the compressed siblings match the patched minified bundle,
and compares the official and repackaged payloads. Every payload difference
must be one of the patched bundles, the regenerated compressed siblings,
the version file, or the Debian changelog.

A Debian 13 rebuild of this branch produced
``grommunio-web_5.3.112.g5ccb19daf-1+838.1+draco1_all.deb`` with SHA256
``e18eec6548bfb46e64aa0e9df709c4e68c144809b0b7703c8daf39f351e6ada7``.
The runtime suite passed 30 tests against the patched debug and minified
bundles. The unpatched official bundles failed the single-transition
cases. Payload comparison found only the accounted differences. Official
install, upgrade to the repack, and rollback to the official package
completed, and locally modified conffiles were kept.

``packaging/install-test.sh`` installs the official package, upgrades to the
repack, and rolls back in the same Debian 13 environment, keeping locally
modified conffiles.

The suite covers:

- the existing synthetic fixed-offset, northern DST, southern DST and
  single-transition cases
- an Alberta 2026 model with one March offset change and no November offset
  change
- the live ``America/Edmonton`` zone from the validation host timezone data
- permanent standard-time zones ``America/Phoenix`` and ``America/Regina``
- ordinary two-transition zones ``America/New_York`` and ``Europe/Berlin``
- unaffected zones ``UTC`` and ``Asia/Kolkata``

Debian 13 ``tzdata`` 2026f and the local Windows Node ICU data still report
two ``America/Edmonton`` offset transitions in 2026: 8 March and 1 November.
No IANA zone on those hosts currently produces a one-transition scan. The
Alberta single-transition case is therefore verified with the same offset
model that produced the original defect, and the live Edmonton zone is
verified against whatever transition count the host timezone data reports.

Limitations
===========

- This package is a binary repack. It cannot be reproduced from a public
  source checkout of ``5ccb19daf``.
- Recurring appointment expansion against a live gromox store is not part
  of the package build.
- ``PidLidTimeZoneStruct`` still stores one bias and at most one yearly
  daylight period. A year with one offset change is stored as a fixed
  current offset, so occurrences on the other side of that change can still
  be off by the offset difference.
- The scan still covers only the current calendar year.
- The source map is left as published. Debugger mapping of the patched
  minified function may be inaccurate. Browsers do not execute the map.
- Authenticated browser initialization on a live grommunio host is not part
  of this packaging branch.
- This branch does not deploy to Draco.

Deployment
==========

Install the rebuilt package on a Debian 13 host that already meets the
official dependencies::

    apt-get install ./grommunio-web_5.3.112.g5ccb19daf-1+838.1+draco1_all.deb

Confirm the installed version file contains
``5.3.112.g5ccb19daf-1+838.1+draco1``. Roll back by reinstalling the official
``5.3.112.g5ccb19daf-1+838.1`` package. Locally modified files in
``/etc/grommunio-web`` remain dpkg conffiles.

The published prerelease is
https://github.com/mtylerb/grommunio-web/releases/tag/draco-web-5.3.112-1.
The CI run is
https://github.com/mtylerb/grommunio-web/actions/runs/51105573805.

See ``HANDOVER.md`` for the retained artifacts, validation record and
cleanup notes.
