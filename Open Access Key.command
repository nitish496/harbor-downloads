#!/bin/zsh
cd "${0:A:h}" || exit 1
if [[ -f data/access-key.txt ]]; then
  open -a TextEdit data/access-key.txt
else
  print 'Start Harbor once to generate your private access key.'
  read -k 1
fi
