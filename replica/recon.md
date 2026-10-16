# Recon: personal browser download manager
Scope: web, one owner, hosted on the owner's Mac. Rebuild functionality with original code and branding. No original source or private API access. Public documentation only; authenticated layouts have NOT been observed. Layout is an original design, not a claimed screenshot match.

## Sources
| URL | Evidence |
| https://www.seedr.cc/faq/ | Background fetch, file organization, playback, device access, source availability, storage |
| https://www.seedr.cc/pulse/articles/69a9938c330e298f5763caf5-how-to-add-links-and-files-seedr-v2/ | Unified input and upload flow |
| https://www.seedr.cc/termsofuse/ | Original branding/assets excluded |
| https://aria2.github.io/manual/en/html/aria2c.html | Official native engine and RPC |

## Screens (proposed, not observed)
S01 Login: code entry, error, submitting, expired session.
S02 Overview: source input, stats, recent transfers, empty/loading/engine error/mobile.
S03 Transfers: progress, pause/resume, retry/cancel, upload torrent, selected files.
S04 Files: folders, search, sorting, rename, move collection, delete, download, empty/errors.
S05 Player: completed browser-compatible media, seek, playback errors, download fallback.
S06 Settings: disk space, phone access, engine status, limits explanation, sign out.

## Flows
F01 Sign in -> paste URL/magnet or upload torrent -> progress -> complete -> download.
F02 Transfer -> pause/resume/retry/cancel -> state survives server restart.
F03 Files -> folder/search -> rename/download/remove -> confirm destructive action.
F04 Files -> media preview -> seek -> download original.
F05 Settings -> same-WiFi phone URL -> sign in with access key.

## Components
Navigation, status card, source form, transfer row, progress meter, file row, folder picker, confirmation dialog, media dialog, empty state, live status message.

## Inferred model
Transfer(id, owner_id, source, kind, state, folder_id, progress, bytes, engine_id), Folder(id, owner_id, name), Session(token_hash, owner_id, expires_at). High confidence in functional need; original internal schema unknown. Files are inspected from disk, never arbitrary user paths.

## Boundaries
No copied brand/assets/source. No Seedr accounts or server usage. No distributed cache, paid integrations, extension, cloud-drive OAuth, instant incomplete-torrent streaming, or all-format transcoding in v1. No promised infinite disk or guaranteed speeds. Local mode exposes Mac's connection to sources and stops when Mac sleeps/offline.

Size: M. Hard parts: persistent engine state, safe disk/URL access, media range responses.
