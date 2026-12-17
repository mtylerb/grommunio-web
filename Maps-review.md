# Grommunio Web Maps review

Local branch `fix/maps-geocoding`, commit `ea4f796cdfc91cf104d061b99b30ba5a47279c6d`, based on upstream `04bdb90b5`. The initially empty workspace required a fresh clone of https://github.com/grommunio/grommunio-web.git. Only MapsTab.js and a Node regression test are in the commit. The example workflow and release files are separate. No push, merge, PR or deployment occurred.

## Findings and changes

The original tab showed Vienna before any result, passed raw strings to the provider and centered on the last response at zoom 6. It accumulated old markers and did not handle rejected searches. ContactDetailsParser combines fields with CRLF and nonbreaking spaces. The new query builder normalizes whitespace, separators and Canadian postal codes, strips common English PO Box forms, preserves US ZIP+4, Unicode and local ordering, and omits absent directory fields. It never writes to a record. A locality remaining after box removal can yield an approximate result. Localized mailbox terms and unusual routing suffixes may still need handling.

Leaflet now starts and resets at world extent, uses https://tile.openstreetmap.org/{z}/{x}/{y}.png with strict-origin-when-cross-origin and retains attribution. A feature group fits all successful points with zoom capped at 16. A generation token suppresses obsolete callbacks and queued searches. In-flight requests can finish and populate the page cache. Each search times out after 15 seconds. The existing container notifier receives translated address titles and gettext-wrapped warning.maps or error.maps messages. New strings need the normal translation catalog cycle.

The page shares a serial queue with at least one second between starts and a FIFO cache of 100 normalized queries, including misses. Failures are retried only on a subsequent lookup. Reloading clears the cache. A hung request can delay a new contact until timeout.

## Verification

The plugin tree, plugins/shared.mk, package files and tools/precompress.mjs match between the base and c27ca9ecc. The patch applied cleanly to an archive of the latter's Maps and build files. Both builds used the same locked dependencies, Node 24.22.3 and GNU Make. The Maps Makefile concatenates MapsPlugin.js and MapsTab.js and uses shared Terser flags. The root Makefile skips debug bundles and source maps during precompression. All five output files matched byte for byte across builds. Both compressed variants decompressed to maps.js. ESLint passed for MapsTab.js. Four tests passed on source and release JS on each revision, covering normalization, partial success, box-only input, directory fields, failures, eviction, spacing and stale requests.

Tests use simulated Ext, Leaflet, time and provider responses. No installed server, browser integration, live geocoding, tile requests or hosted Actions run was tested. Local package modifications could differ from Git.

## Rebuild

In a clean checkout at either base, run `git switch -c review/maps` then `git am /path/to/maps.patch`. Skip patch application if already on the implementation commit. Use the npm and shell steps in maps-build.yml from the repository root with Node 24.22.3. Use a fresh output directory. The Makefile needs an absolute DESTDIR. For GitHub Actions, place the example under .github/workflows/ in a private downstream build repository containing the patched tree. Manual dispatch requires the workflow on that repository's default branch. Select the patched ref and record its SHA. The workflow uploads assets only. Pin action tags to audited commit SHAs for stricter reproducibility.

## Deployment checklist

1. Review [Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/) and [tile policy](https://operations.osmfoundation.org/policies/tiles/). Public Nominatim prohibits sending personal or confidential data. Use a private or appropriately contracted endpoint for such contacts before enabling this feature. The inherited public provider remains the default. A page queue cannot enforce the application-wide one-request-per-second ceiling across users or windows. For shared deployments configure a suitable provider or centrally throttled caching proxy, verify identification and attribution, and avoid autocomplete and bulk use.
2. In staging, verify the installed revision, plugin manifest, vendor libraries and active asset path. Run `sha256sum -c SHA256SUMS` inside the extracted assets directory. Back up the existing plugins/maps/js assets including compressed siblings and permissions. Stage maps.js, maps.js.gz, maps.js.br, maps.js.map and maps-debug.js together with web-readable permissions. Preserve vendor files and configuration. Source mode additionally needs the patched MapsTab.js from Git. Remove stale compressed debug/map siblings from the staged release.
3. Switch releases atomically, invalidate relevant caches and verify identity, gzip and br responses decode identically with correct Content-Encoding and Vary headers. With synthetic data check empty, unmatched, offline, single and multiple addresses, rapid switching, reopening, resizing, directory entries and localized notifications. Confirm tile requests carry the expected origin referrer. Check stored contact fields remain unchanged.
4. After separate approval, use the same procedure for production. Roll back by restoring the complete saved set together and invalidating caches. Package upgrades may overwrite local assets.
