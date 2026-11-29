# Hamiya Cloudflare transition

The migration branch does not change production. Proposed Worker name: hamiya-customer. Proposed R2 bucket: hamiya-releases. Use the Cloudflare account selected for Hamiya; do not touch unrelated Workers or DNS.

## Build and release
- Enable R2, verify account/billing and create the dedicated bucket. Connect the existing repository to Cloudflare build tooling; build with Node 24 and the pinned pnpm version from package.json.
- Configure the Worker entrypoint cloudflare/worker.mjs, static asset directory dist, ASSETS binding, RELEASES R2 binding, and Worker-first routing for /app, /app/, /updates/* and /api/* (including paths that also exist in static assets). Set the existing /updates CORS policy, no-store manifest and immutable archive behavior. Confirm deployed routes and correct HTML entry.
- Configure existing Supabase publishable credentials, existing pinned update verification key, and the original release signing key via protected build secrets; never rotate the key during migration or expose it in client code. Pin VITE_HAMIYA_UPDATE_ORIGIN to the verified HTTPS Cloudflare origin. Never point clients at an unverified hostname.
- Run pnpm test, pnpm lint, pnpm typecheck, pnpm build and browser smoke tests. Verify full commit identity, archive SHA-256, manifest signature and APK signing certificate. Upload the archive and APK first, verify reads and checksums, then publish latest.json last. Never overwrite an immutable commit archive with differing bytes.
- Verify /app, /, authentication email redirect and callback, customer and staff access, order flow, offline/reconnect, cache behavior, update check/install/restart on a real Android device. Add the Cloudflare callback origin to Supabase only after confirming the exact URL.
- Native APK updater also needs inspection and migration; do not change the Android package identity or signing certificate.

## Existing installed clients
Existing versions request the exact Vercel origin and reject foreign-origin manifests. A signed bridge release must be served from that legacy origin, with HAMIYA_RELEASE_ORIGIN set to the legacy origin but VITE_HAMIYA_UPDATE_ORIGIN set to the verified Cloudflare origin. The bridge archive contains the new update origin; its manifest must advertise the legacy archive URL. Preserve the old signing key. Verify a pre-migration installation can receive, install and restart into the bridge, then fetch and install a subsequent Cloudflare release. Publish a new signed native APK if required for hard-coded native updater endpoints. If the legacy Vercel endpoint cannot be recovered, an installed version that only trusts Vercel cannot receive this bridge automatically; a one-time signed APK upgrade may be necessary.
- Keep Vercel alive until transition and rollback are proven; no DNS cutover or deletion without validation. A custom domain for future releases avoids this hosting-provider dependency.
- Rollback: retain the old endpoint and artifacts; restore the last known-good manifest only after confirming updater behavior. Do not silently fall back to unsigned builds.
