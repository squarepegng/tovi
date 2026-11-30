#!/bin/bash
# Runs every time the codespace starts: starts Tovi's start page (port 4100) and opens the Northfold demo,
# so it's ready to edit by the time the tester looks.
set -u
cd "$(dirname "$0")/../engine" || exit 1
mkdir -p "$HOME/Kerf/logs"
export TOVI_ENV="$HOME/Kerf/.env"
up() { curl -s -m 1 -o /dev/null http://127.0.0.1:4100/api/about; }
if ! up; then
  # GitHub's built-in token here only reaches the Tovi repository; Tovi signs testers in to their own GitHub itself.
  setsid nohup env -u GITHUB_TOKEN node bin/kerf-home.mjs >> "$HOME/Kerf/logs/start-page.out" 2>&1 < /dev/null &
  for _ in $(seq 1 60); do up && break; sleep 0.5; done
fi
curl -s -X POST http://127.0.0.1:4100/api/open -H 'Content-Type: application/json' \
  -d '{"source":"https://github.com/squarepegng/northfold-demo","trust":true}' > /dev/null || true
echo "Tovi is starting. Open the Ports tab and click the globe next to “Tovi” (port 4100) if it didn’t open by itself."
