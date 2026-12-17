# Canadian contact geocoding in Maps

Review the [net change from upstream](https://github.com/mtylerb/grommunio-web/compare/04bdb90b5..069450e6f) or use maps.patch. The patch is a single Git diff against 04bdb90b5 covering MapsTab.js and its regression test. The branch retains earlier review history. The current implementation is [069450e6f](https://github.com/mtylerb/grommunio-web/commit/069450e6fc93af92073342ba15e5e0df4118b811).

## Scope

The original plugin passed combined contact strings directly to GeoSearch and displayed Vienna even when nothing matched. Each home, business and other address now uses its own country field. Canada, CA and CAN in that field identify Canada. Any other populated country prevents normalization. Without that field, the formatted address must end with a separate Canada component or a Canadian province or territory abbreviation followed by a Canadian-format postal code. This checks syntax, not postal assignment. A bare CA in free text is insufficient.

Only Canadian query copies get normalized separators, whitespace and postal case and spacing. Only whole numbered PO Box or Post Office Box components are removed. Mixed or ambiguous lines, rural routes, civic units and bare Box references survive. A Canadian box alone, optionally followed by Canada, produces no request. A remaining locality may yield an approximate point. International and uncertain contact queries retain their original strings. Directory records use upstream formatting. Stored contacts are never written.

Leaflet starts and resets at world extent. Only current results determine marker bounds. Empty and failed lookups use translated Grommunio notifications. The canonical tile URL uses strict-origin-when-cross-origin. No provider change, shared queue, cache, timeouts, or new lifecycle infrastructure remains.

## Evidence and reproduction

Four tests passed against both source and minified JS on the implementation branch and a separate c27ca9ecc checkout with the consolidated patch applied. They cover Canadian civic and rural examples, units, box-only and mixed addresses, unchanged foreign and ambiguous strings, independent country fields and stale responses. ESLint passed for MapsTab.js on both. Make and Terser produced identical debug JS, release JS, source map, gzip and Brotli files across revisions. Both compressed variants decoded byte for byte to release JS. SHA-256 checks passed.

On a clean checkout of either base, run `git apply --check /path/to/maps.patch` then `git apply /path/to/maps.patch`. Skip these steps on the current implementation branch. Use Node 24.22.3 and run the npm and shell steps in maps-build.yml from the repository root with fresh output directories. The workflow records Git HEAD, so commit applied changes before creating distribution assets. For manual GitHub Actions builds place the example in .github/workflows in a separate downstream build repository with the patched tree and enable manual dispatch on its default branch. It only uploads artifacts. The build step ran locally. Hosted Actions, browser integration, production packaging and live provider accuracy remain unverified.

## Separate operational considerations

Upstream sends addresses to public Nominatim directly and can issue concurrent requests. Review the [provider policy](https://operations.osmfoundation.org/policies/nominatim/) before enabling Maps. Do not send personal or confidential contacts there. Confirm application-wide traffic stays within one request per second, identification and attribution requirements are met and service switching is possible. These existing constraints require separate operational decisions. This patch makes no compliance guarantee.

## Staging and rollback

Verify VERSION.txt and run `sha256sum -c SHA256SUMS` in maps-assets. Back up the installed plugins/maps/js files and permissions. Stage the five matching assets together with web-readable permissions. Preserve vendor files and configuration. Source mode also needs the patched MapsTab.js. Clear stale compressed siblings and caches. Verify identity, gzip and Brotli responses, then use synthetic records to check rural addresses, unrelated international contacts, empty results, offline errors, contact switching and tile referrers. Confirm the saved fields remain unchanged. Restore the complete saved set and clear caches to roll back. No production deployment is included.
