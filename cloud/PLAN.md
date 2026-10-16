# Harbor shared library rollout

Status: separate Harbor cloud project and owner-scoped schema provisioned; isolated /library UI and auth client implemented locally. Native sync workers, signed-in browser verification, Vercel configuration and deployment remain pending.

## Verified starting point
Next.js website relies on a custom Node server, local SQLite, and aria2. Android has its own SharedPreferences library and libtorrent worker. They do not sync. Existing website addition immediately starts a Mac transfer. APK 0.4 already separates torrent metadata from explicit phone payload admission. Existing UI and local files must remain usable during migration.

## Target and boundaries
Vercel hosts the authenticated catalog website. A separate Supabase project hosts auth and metadata tables with owner RLS. There is no cloud payload storage, torrent server or claim of infinite free resources. Android and the Mac agent contact the cloud over HTTPS; no Tailscale or inbound local network connection is required for catalog sync.

A browser saves a source immediately, but TCP/UDP torrent metadata must be fetched by an online native client. Without one, show "Saved — waiting for a device to fetch file details". Direct HTTP metadata may also be fetched locally; never manufacture sizes from magnet display names. The user must explicitly select a device for payload downloads. A command waiting on an offline device says queued, not downloading. A browser without a native torrent engine offers the app or a paired agent, not a fake browser download.

## Build order and acceptance gates
1. Separate cloud catalog, devices, copies and explicit device commands. Tests: traversal rejection, >4GB integer preservation, device-specific completion, stale telemetry labels. Local tests implemented; SQL applied to separate Harbor project.
2. Provision a NEW Harbor Supabase project after organization choice and cost check. Do not modify Semester Console. Enable auth, apply audited SQL, verify anonymous and cross-user access are denied and valid owner CRUD succeeds. Never expose service-role credentials. Configure site/redirect URLs after actual deployment URL is known.
3. Add a cloud website mode with the existing design and real auth. Catalog insert does not call local add(). Owner can save/import metadata, inspect file lists, select a registered device, and see per-device copy status. Required settings must fail clearly rather than silently using the local server.
4. Add durable outbound Mac agent sync. Explicit commands map idempotently to existing aria2/direct transfers; metadata retrieval disables payload. Persist command and cloud-item mappings so restart cannot duplicate downloads. Native engine remains the existing local service. Browser-to-Mac localhost calls are unnecessary.
5. Add Android cloud session/sync to existing native engine while preserving local records and signing certificate. No payload bytes upload. Publish metadata only after validation. Persist pending operations offline; retry metadata/copy updates idempotently. Cloud deletion removes a catalog reference, never automatically deletes local payloads. No automatic import/upload of historical user links.
6. End-to-end generated-file proof: website insert → native metadata only → both see file list → explicit phone download, zero Mac payload → explicit Mac download, independent phone file → Mac OFF, cloud catalog accessible and existing phone download continues. Auth isolation and offline/restart tests required. Physical phone remains unverified unless actually tested.
7. Build/secret sweep then Vercel deployment of only web sources. Exclude data/, native libs, private keys, snapshots of user transfers, and .tooling. Prefer a .vercel.app URL; do not buy a domain or use a paid plan without authorization. Keep original Mac app running until migration is proven. Provide real URL and signed APK only when verified.

## Data and APIs
Design in schema.sql: four tables, all owner-scoped, composite owner FKs prohibit cross-owner references. Catalog contains bounded .torrent metadata and safe file manifests, never media bytes or absolute local paths. Device reports use 64-bit counters, known matching totals to claim completion, and last-seen times. Owner REST operations use authenticated Supabase Data API. Agents consume targeted pending commands and persist acceptance before native admission. UUID command IDs are idempotency keys. Source kind stays separate from metadata status and per-device transfer state.

## Provisioning verified — 2026-10-16
User chose nitish496's Org. Supabase quoted $0/month; project harbor (bcfyarjruesiayceangf) created in ap-south-1. Migration harbor_shared_catalog applied. All four tables have RLS and owner policies. Security advisor reports no lints. Transactional generated-user test verified owner select/update, cross-owner select/insert denial and anonymous read denial; test fixtures rolled back. An earlier larger test expired and is not counted as verification. No user link history or payload was uploaded; Semester Console unchanged.

/library uses the pinned official Supabase client 2.118.0 and only a publishable key. A human must create the shared-library account and enter its password directly in the browser. No user credentials are stored in source. The current isolated page explicitly says native sync is pending; it is not a completed download workflow. Local root app remains operational.

Vercel has not been connected or deployed. A signed-in cloud-account browser test and native sync integration remain required before rollout. This staging UI is not presented as a finished cloud download service.

## Vercel preview published
2026-10-16: website-only shared catalog preview deployed to https://web-gamma-ebon-98.vercel.app using user-authorized Vercel CLI. Build READY, public HTTP 200, live sign-in page verified. Phone/laptop sync remains pending. Root local app on port 4310 remains unchanged.
