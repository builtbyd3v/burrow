#!/usr/bin/env bash
# Isolation probe: prints "<host>:<port> open" or "<host>:<port> closed" for each target (2 s TCP connect each).
# The dispatcher runs it in a throwaway container on the job network and refuses to run jobs if a private target is open.
for t in "$@"; do
  h=${t%:*}; p=${t##*:}
  if timeout 2 bash -c "exec 3<>/dev/tcp/$h/$p" 2>/dev/null; then echo "$t open"; else echo "$t closed"; fi
done
