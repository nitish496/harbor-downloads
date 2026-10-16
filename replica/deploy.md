# Harbor Vercel deployment — 2026-10-16

User explicitly requested Vercel deployment. Package: deploy/web (separate website-only directory). Existing Mac app remains unchanged.

Verified: production build succeeds; root and /library render cloud sign-in; all 19 library/security tests passed in the source project. No local engine APIs, SQLite, user downloads, private credentials, native libraries or screenshots in upload directory. Supabase publishable key only; owner RLS verified previously. Preview notice explicitly discloses that native sync is in development. Login and authenticated catalog require the user's cloud account. Existing APK is not cloud paired.

Vercel CLI 64.3.1 installed through official npm package. Initial whoami: Logged out. Account sign-in launched; deployment is pending human authentication. No live URL has been created and no deployment claimed complete.

Release scope: authenticated shared-catalog preview. Native device sync, end-to-end transfer verification and cloud account deletion flow are unfinished. No paid plan or custom domain to be purchased. Do not present this as a complete Seedr cloud download service.

## Published and verified
Vercel user: mbeastreacts471-1480. Scope acme-117c. Project web, projectId prj_YUVgnarRNZrjHP3YmhBks4k9kttv. Deployment dpl_EzeYTMxS3AfdZRXoiH2MwKd3BpiC reports READY.
Production URL: https://web-gamma-ebon-98.vercel.app
Immutable deployment: https://web-2op3zzo3l-acme-117c.vercel.app
Vercel remote npm ci and Next.js build succeeded. Uploaded only 16 web files (~106KB source). Public curl returned HTTP 200, and browser visibly showed Harbor sign-in with the unfinished-device-sync notice. Screenshot replica/clone-screens/vercel-live.jpg. No native APK or local payload server deployed.
Signed-in cloud catalog actions and email confirmation redirect behavior are not verified on production. Native device sync remains pending; do not claim downloads work on cloud yet.

## Short address and Android installer
Short production domain: https://harbor-space.vercel.app (production project domain, not only a deployment alias). Public HTTP 200 verified. Public Android installer path: /android/Harbor.apk, signed personal APK0.5 only. No keystore/private key uploaded. This installer restyles the existing local phone engine; cloud synchronization remains unfinished.
Final deployment dpl_GTgM7cq7VJABs3evcEUgqqdJvoEN READY, production harbor-space.vercel.app. Live page has exactly one v0.5 installer link. Public installer bytes match local SHA256 cacc108c4ef94d3814d20db34f0d9e62a443d7004299d34d6ad2de15e9dcaf53. Public APK download no longer depends on the Mac server.
