# Handover: grommunio-web 5.3.112 binary repack

This is a downstream repackaging of the official Debian 13 binary
distribution. It is not a source build from commit `5ccb19daf`.

## Provenance

| Item | Value |
| --- | --- |
| Official package | `grommunio-web_5.3.112.g5ccb19daf-1+838.1_all.deb` |
| Official SHA256 | `778c4ed4453748b86a29a10271efe021e7a4963c1d64f63d02d8ca3168e7ef29` |
| Official size | `29461696` |
| Repository | `https://download.grommunio.com/community/Debian_13/` |
| Signing key | `87B1 B28E 1E1F 6721 798C D1CD F448 DE9B 1BE2 31D9` |
| Target package | `grommunio-web_5.3.112.g5ccb19daf-1+838.1+draco1_all.deb` |
| Correction source | `fix/recurrence-timezone-minimal` / PR #237 |

Public GitHub and Codeberg do not contain commit `5ccb19daf`. Public master
was not used as a substitute.

## What changed

The official debug and minified runtime bundles both contained the original
one-transition implementation of `Date.getTimezoneStruct()`, which returned
an empty object. The patcher replaces only that implementation with the
tested correction that returns the current offset and clears the daylight
fields.

Accounted payload differences:

- `usr/share/grommunio-web/client/grommunio-debug.js`
- `usr/share/grommunio-web/client/grommunio.js`
- `usr/share/grommunio-web/client/grommunio.js.gz`
- `usr/share/grommunio-web/client/grommunio.js.br`
- `usr/share/grommunio-web/version`
- `usr/share/doc/grommunio-web/changelog.Debian.gz`

Control metadata differences are limited to `Version`, `Installed-Size` and
`md5sums`.

## Runtime asset handling

- Release mode loads `client/grommunio.js`.
- Debug mode loads `client/grommunio-debug.js`.
- The official package does not ship unbundled `client/grommunio/Date.js`.
- nginx enables `gzip_static` for `/web/*.js`, so the gzip sibling must be
  regenerated.
- The package also ships a brotli sibling for the minified bundle.
- The source map references `grommunio-debug.js` and has no `sourcesContent`.
- Script and stylesheet URLs append `?version=` from the `version` file.
- No integrity manifest or SRI attribute was present in the official loader
  or templates.

## Validation

The packaging scripts write `validation-report.txt`. The regression suite
loads `Date.getTimezoneStruct()` from the actual debug and minified bundles.

Local Debian 13 validation of this branch:

- official package SHA256 matched `778c4ed4453748b86a29a10271efe021e7a4963c1d64f63d02d8ca3168e7ef29`
- rebuilt package SHA256 `e18eec6548bfb46e64aa0e9df709c4e68c144809b0b7703c8daf39f351e6ada7`
- 30 runtime tests passed against the patched debug and minified bundles
- unpatched official bundles failed the single-transition cases
- payload differences were limited to the accounted files
- official server-side markers were unchanged
- install, upgrade and rollback completed with local conffiles kept

Tests that remain outside this packaging environment:

- authenticated browser initialization on a live grommunio host
- recurrence expansion against a live gromox store
- deployment to Draco
- a live IANA ``America/Edmonton`` one-transition year, because the
  validation hosts' timezone data still report two Edmonton offset
  transitions in 2026

The Alberta single-transition correction is verified with a synthetic 2026
offset model: March changes from UTC-07:00 to UTC-06:00, and November does
not change the UTC offset.

## Deployment

Do not deploy from this handover alone without checking the published
package SHA256. The intended install command is:

```
apt-get install ./grommunio-web_5.3.112.g5ccb19daf-1+838.1+draco1_all.deb
```

Rollback is a reinstall of the official
`grommunio-web_5.3.112.g5ccb19daf-1+838.1_all.deb` package.

## Retained and disposable material

Retain:

- this branch
- GitHub release `draco-web-5.3.112-1`:
  https://github.com/mtylerb/grommunio-web/releases/tag/draco-web-5.3.112-1
- CI run https://github.com/mtylerb/grommunio-web/actions/runs/51105573805
- the previous 5.3.15 releases `draco-web-5.3.15-1` and `draco-web-5.3.15-2`

Disposable after a successful rebuild:

- extracted official and repack trees
- Debian 13 build and install-test containers
- downloaded repository metadata used only for verification

Do not commit the extracted official distribution.
