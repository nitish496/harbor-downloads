Original design based on documented workflows; no measured private-dashboard values. Warm off-white canvas, dark ink sidebar, violet actions, compact file rows, strong whitespace. All component sizes/colors use CSS variables. Buttons >=44px hit area, visible focus, labeled icon buttons. Status updates live-region; dialogs labeled and keyboard dismissed. Progress includes numeric labels. Mobile uses horizontal compact navigation, one-column cards and stacked rows. UI contains actual task/disk data only; no fabricated downloads or speeds.

## Stitch Quiet Cloud refresh — 2026-10-16
Reference: https://stitch.withgoogle.com/projects/14241736031697050677
Adapt the four mobile screen compositions to the existing web app. Palette uses the user's Harbor design: violet accent #5e52d6, warm background #f8f7f4, ink #1e222b, and semantic dark green for readable status text. System sans fallback; Inter when available. No imported proprietary assets, external fonts, decorative network requests, or sample data.

Mobile shell: sticky compact logo/status header, fixed four-tab bottom navigation, safe-area padding, 44px minimum primary actions. Desktop retains sidebar navigation with the same light surfaces. Changing sections resets scroll to top.
Metrics: 2x2 mobile / 4-column wide grid with actual transfer counts, download speed, disk free bytes. Throughput card reports actual aggregate download speed and active count; no fabricated upload telemetry or graph.
Cards: independent rounded surfaces, state badges, byte counters, progress and engine hints. Keep existing pause/resume/delete confirmation flows. Files expose labeled Download and browser-compatible Open/play actions. Unsupported media retains download behavior.
Settings: actual LAN addresses with copy, disk summary, engine status and existing security information. Mockup-only engine toggles, seed controls, QR codes, uptime and machine models are omitted rather than presented as working controls.
Validation: tokens contrast 11 pairs, 0 failures; unit tests 15 passed; TypeScript and production build passed. Browser verification on 390px phone and 1440px desktop; screenshots in replica/clone-screens/stitch.

### Supplied HTML measurements
Four HTML exports supersede the canvas-level estimates: bg #faf9f6, ink #1a1c1a, muted #474554, accent #4536bd; mobile header 64px, gutters 20px, headline 26/32px and body 14/20px. Mobile brand subtitle carries host status. Clear input is an accessible non-submit button. File-type filters use aria-pressed and actual extension categories (media classification is separate from browser playback support). Filter counts come from transfer state. Open files buttons preserve the existing authenticated browse flow. No external CDN script or dummy event handler is shipped.
