#!/bin/zsh
cd "${0:A:h}" || exit 1
if [[ ! -d .next ]]; then
  npm run build || exit 1
fi
print 'Open http://localhost:4310 in your browser.'
print 'Your access key is in data/access-key.txt. Use Open Access Key.command to view it.'
print 'This keeps the Mac awake while Harbor runs. Press Control-C to stop.'
caffeinate -i npm start
