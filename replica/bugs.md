# Reproduced bugs
B01 S1 fixed: pinned lookup returned one IP when Node asked for an array, blocking real HTTP downloads. Fixed callback shape and added regression test. Public source byte comparison passed afterward.
B02 S2 fixed: root containment compared /var with macOS canonical /private/var, rejecting valid temporary paths. Canonicalized root and tested traversal/symlinks.
B03 S2 fixed during review: completed torrent file listing depended on ephemeral engine GID after restart. Completed file listing now uses disk and skips selection metadata; full restart listing assertion passed.
B04 S3 fixed: form validation errors appeared behind the dialog. Dialog now displays the error; browser regression added.
Test harness correction: media fixture selector matched action buttons too; changed accessible selector to anchored name. Not a product bug.
Open reproduced S1/S2: none. To verify: real public peer swarm, physical phone LAN connectivity, multi-GB files, unsupported codec fallback on Safari.

B05 S2 fixed (2026-10-13): transfer rows never rendered a numerical percentage and zero-size magnet tasks were labeled Downloading without an explanation. Added explicit percentage/speed, persisted connection/seeder counts, metadata detection that does not confuse a magnet display name with resolved file size, and indeterminate progress until size is known. Existing owner transfer preserved through restart. Added 6 unit regressions and one browser regression with isolated response fixtures; no edits to the owner's source or file selection.

B06 S2 fixed: a saved torrent could resume under a different aria2 GID after restart, while Harbor kept the stale GID and treated any RPC failure as task loss. Reconnect by the private job directory; skip metadata parents; retain GID on temporary RPC errors; retry attaches an existing active job before creating another. Added three regression tests. Live owner task reattached successfully and real engine rate limits verified as zero (unlimited).
