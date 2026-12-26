#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:$PATH"
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "This build requires an Apple Silicon Mac and native arm64 Terminal."
  exit 1
fi
if command -v uv >/dev/null; then
  if [[ ! -x .venv/bin/python ]]; then
    uv venv --python 3.11 .venv
  fi
  uv pip install --python .venv/bin/python -r requirements.txt
else
  if [[ ! -x .venv/bin/python ]]; then
    if ! command -v python3.11 >/dev/null; then
      echo "Install uv or Python 3.11 and rerun setup.command."
      exit 1
    fi
    python3.11 -m venv .venv
  fi
  .venv/bin/python -m ensurepip
  .venv/bin/python -m pip install -r requirements.txt
fi
.venv/bin/python models.py
echo "Setup complete. Double-click The Voice Shop.command to open your local studio."
