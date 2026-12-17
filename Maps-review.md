# Canadian contact geocoding in Maps

Review the [net change from upstream](https://github.com/mtylerb/grommunio-web/compare/04bdb90b5..4344564a7) or use maps.patch. The patch is a single Git diff against 04bdb90b5 covering MapsTab.js and its regression test. The branch retains earlier review history. The current implementation is [4344564a7](https://github.com/mtylerb/grommunio-web/commit/4344564a7e06b9d72104bf9f845b9c35d9b53762).

## Scope

Webmail now applies the supplied Admin Web expression to the structured street field for each home, business, other and directory address. The country field must equal Canada exactly. The plugin reads contact data without writing back to the record. It does not infer nationality from postal codes, abbreviations or free text.

Only entire matching LF or CRLF street lines are removed. If any match, the remaining nonempty street lines are trimmed and joined with a comma and space. Webmail appends the locality fields and country. A box-only street produces no request even when a city, province or postal code is present. Without a match the original Webmail query is retained, including commas, line breaks, whitespace and postal case. A missing structured street or country cannot trigger filtering. Inline boxes, bare Box references and station suffixes outside the reference expression are left alone.

The original Vienna view opens at zoom 13. Each successful lookup places the original titled marker and popup at its first result and centers the view at zoom 6. When several addresses resolve, the last successful response for the current contact determines the center. Clearing previous markers and ignoring stale responses prevents a superseded lookup from displaying an old destination. Empty results leave the view unchanged. There is no automatic bounds fitting or added notification UI. Tiles use https://tile.openstreetmap.org/{z}/{x}/{y}.png with strict-origin-when-cross-origin.

## Evidence and reproduction

Five tests passed against both source and minified JS on the implementation branch and a separate c27ca9ecc checkout with the consolidated patch applied. They cover mixed and box-only streets, unit and rural lines, exact country matching, unchanged unrecognized strings, provider calls for contacts and directory records, Vienna, tile configuration, successful marker coordinates, popup, zoom and stale responses.

AdminWeb-parity.mts runs the supplied TypeScript reference against the Webmail helper using the same initial address format and a populated locality. All 144 combinations of six country values, eight street patterns and three line layouts matched on each of the four tested builds. Run `node AdminWeb-parity.mts /path/to/MapsTab.js` or pass the compiled maps.js path. The comparison exercises the reference snippet in isolation. No Admin Web checkout or running application is required.

ESLint passed for MapsTab.js on both. Make and Terser produced identical debug JS, release JS, source map, gzip and Brotli files across revisions. Both compressed variants decoded byte for byte to release JS. SHA-256 checks passed.

On a clean checkout of either base, run `git apply --check /path/to/maps.patch` then `git apply /path/to/maps.patch`. Skip these steps on the current implementation branch. Use Node 24.22.3 and run the npm and shell steps in maps-build.yml from the repository root with fresh output directories. The workflow records Git HEAD, so commit applied changes before creating distribution assets. For manual GitHub Actions builds place the example in .github/workflows in a separate downstream build repository with the patched tree and enable manual dispatch on its default branch. It only uploads artifacts. The build step ran locally. Hosted Actions, browser integration, production packaging and live provider accuracy remain unverified.

## Separate operational considerations

Upstream sends addresses to public Nominatim directly and can issue concurrent requests. Review the [provider policy](https://operations.osmfoundation.org/policies/nominatim/) before enabling Maps. Do not send personal or confidential contacts there. Confirm application-wide traffic stays within one request per second, identification and attribution requirements are met and service switching is possible. These existing constraints require separate operational decisions. This patch makes no compliance guarantee.

## Staging and rollback

Verify VERSION.txt and run `sha256sum -c SHA256SUMS` in maps-assets. Back up the installed plugins/maps/js files and permissions. Stage the five matching assets together with web-readable permissions. Preserve vendor files and configuration. Source mode also needs the patched MapsTab.js. Clear stale compressed siblings and caches. Verify identity, gzip and Brotli responses, then use synthetic records to check rural addresses, unrelated international contacts, empty results, offline errors, contact switching and tile referrers. Confirm the saved fields remain unchanged. Restore the complete saved set and clear caches to roll back. No production deployment is included.
