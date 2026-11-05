#!/bin/zsh
cd "${0:A:h}" || exit 1
# Rebuild whenever the code changed (e.g. after an update), not only on first run.
rev=$(git rev-parse HEAD 2>/dev/null || date +%s)
if [[ ! -f .next/BUILD_ID || "$(cat .next/harbor-rev 2>/dev/null)" != "$rev" ]]; then
  print 'Preparing Harbor (first run or update)…'
  npm install --no-audit --no-fund || exit 1
  npm run build || exit 1
  print "$rev" > .next/harbor-rev
fi
print 'Open http://localhost:4310 in your browser.'
print 'Your access key is in data/access-key.txt. Use Open Access Key.command to view it.'
print 'This keeps the Mac awake while Harbor runs. Press Control-C to stop.'
caffeinate -i npm start
