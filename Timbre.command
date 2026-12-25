#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
if [[ ! -x .venv/bin/python ]] || ! .venv/bin/python -c 'from models import installed, MODELS; import sys; sys.exit(not all(map(installed, MODELS)))'; then
  echo "Run setup.command first to install the local models."
  exit 1
fi
url=http://127.0.0.1:8765
# Reuse a running studio, or start one and open the tab as soon as it's ready.
ready() {
  curl -fsS --max-time 1 "$url/api/status" 2>/dev/null | grep -q '"speak":true'
}
if ready; then
  open "$url"
  exit 0
fi
(
  for n in {1..60}; do
    if ready; then
      open "$url"
      break
    fi
    sleep .5
  done
) &
exec .venv/bin/python server.py
