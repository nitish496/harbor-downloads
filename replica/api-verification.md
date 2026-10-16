# API verification

- PASS: Unauthenticated reads rejected (401)
- PASS: Wrong access key rejected
- PASS: Private URL targets and cross-origin mutations rejected
- PASS: Real aria2 RPC engine connected
- PASS: Real HTTPS transfer completed; downloaded bytes match public source
- PASS: Range, suffix range and out-of-bounds media/file requests correct
- PASS: Authenticated file traversal rejected
- PASS: Folder creation, move and Unicode filename rename verified
- PASS: Real .torrent parsed and downloaded through aria2 webseed; piece-verified bytes match source (peer swarm not tested)
- PASS: Magnet accepted; pause/resume verified against real aria2 metadata task (synthetic hash, no content fetch)

Restart recovery and cleanup subsequently passed, as recorded below.

- PASS: completed HTTP/torrent records and paused magnet survived full restart.
- PASS: verification transfers and their files deleted through app API.

- PASS: direct worker resumed a simulated persisted partial file with validator; final bytes match public source.

- PASS: real aria2 two-file torrent selection chose only file 2; generated metadata fixture, no peer payload download.
