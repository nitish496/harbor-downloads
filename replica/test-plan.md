# Verification plan
F01-H1 login, public direct file, exact bytes, completion, file download; torrent metadata validation, real torrent engine integration.
F01-N1 unauthenticated API 401; wrong key; local address and redirect-to-local rejected; hostile Host and origin rejected.
F02-H1 pause/resume and persisted status, restart restore, cancellation, deletion after worker abort.
F03-H1 folder creation, duplicate rejection, move, unicode rename, no clobber, confirmed delete.
F03-N1 path traversal, symlink, downloading incomplete file rejected.
F04-H1 completed browser media preview and valid/suffix byte Range; invalid/out-of-bounds Range 416.
F05-H1 desktop 1440x900 and phone viewport 390x844, no overflow, keyboard login/source/dialog, axe scan, no console errors.
Physical phone and peer-dependent large public torrents require separate evidence; do not infer them from viewport or engine health.
