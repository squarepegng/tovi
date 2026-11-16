#!/bin/bash
# Build Tovi.app: a double-clickable Mac app that bundles everything a designer would otherwise install by hand
# (Node.js with npm, and GitHub's "gh" app), plus Tovi itself. Git comes from Apple's command line tools, which
# Tovi's setup check installs with one click.
#
#   scripts/build-mac-app.sh                      # downloads Node and gh (official releases, checksums verified)
#   scripts/build-mac-app.sh --node-dir DIR --gh BIN   # use a Node folder (bin/node + lib/node_modules/npm) and a gh you already have
#
# Output: dist/Tovi.app (unsigned) and dist/Tovi.zip. Unsigned apps open with right-click → Open the first time;
# signing and notarising need an Apple Developer account (see docs/PRODUCTION-REMAINING-TASKS.md).
#
# What the app does when opened: starts Tovi's start page on this Mac only (127.0.0.1:4100) unless it's already
# running, then opens it in the default browser. Keys are kept in ~/Kerf/.env, outside the app, so updates
# never lose them. Quit from the start page's menu.
set -euo pipefail

NODE_VERSION="${NODE_VERSION:-20.19.5}"
GH_VERSION="${GH_VERSION:-2.62.0}"
ARCH="$(uname -m)"; [ "$ARCH" = "x86_64" ] && NARCH="x64" || NARCH="arm64"
[ "$ARCH" = "x86_64" ] && GARCH="amd64" || GARCH="arm64"

ENGINE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${OUT:-$ENGINE/../dist}"
NODE_DIR=""; GH_BIN=""
while [ $# -gt 0 ]; do
  case "$1" in
    --node-dir) NODE_DIR="$2"; shift 2 ;;
    --gh) GH_BIN="$2"; shift 2 ;;
    *) echo "Unknown option $1"; exit 1 ;;
  esac
done

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
APP="$OUT/Tovi.app"
R="$APP/Contents/Resources"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$R/bin"

# 1. Node.js (with npm and npx, which installing projects needs).
if [ -z "$NODE_DIR" ]; then
  NAME="node-v$NODE_VERSION-darwin-$NARCH"
  echo "› Downloading $NAME from nodejs.org"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$NAME.tar.gz" -o "$WORK/node.tgz"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$WORK/SHASUMS256.txt"
  WANT="$(grep " $NAME.tar.gz\$" "$WORK/SHASUMS256.txt" | cut -d' ' -f1)"
  GOT="$(shasum -a 256 "$WORK/node.tgz" | cut -d' ' -f1)"
  [ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "Node download didn't match its checksum. Stopping."; exit 1; }
  tar -xzf "$WORK/node.tgz" -C "$WORK"; NODE_DIR="$WORK/$NAME"
fi
[ -x "$NODE_DIR/bin/node" ] && [ -d "$NODE_DIR/lib/node_modules/npm" ] || { echo "$NODE_DIR needs bin/node and lib/node_modules/npm"; exit 1; }
mkdir -p "$R/node/bin" "$R/node/lib/node_modules"
cp "$NODE_DIR/bin/node" "$R/node/bin/node"
cp -R "$NODE_DIR/lib/node_modules/npm" "$R/node/lib/node_modules/npm"
ln -s ../lib/node_modules/npm/bin/npm-cli.js "$R/node/bin/npm"
ln -s ../lib/node_modules/npm/bin/npx-cli.js "$R/node/bin/npx"

# 2. GitHub's app (gh): sign-in on github.com, private repos, pull requests.
if [ -z "$GH_BIN" ]; then
  NAME="gh_${GH_VERSION}_macOS_${GARCH}"
  echo "› Downloading $NAME from github.com/cli/cli"
  curl -fsSL "https://github.com/cli/cli/releases/download/v$GH_VERSION/$NAME.zip" -o "$WORK/gh.zip"
  curl -fsSL "https://github.com/cli/cli/releases/download/v$GH_VERSION/gh_${GH_VERSION}_checksums.txt" -o "$WORK/gh.sums"
  WANT="$(grep " $NAME.zip\$" "$WORK/gh.sums" | cut -d' ' -f1)"
  GOT="$(shasum -a 256 "$WORK/gh.zip" | cut -d' ' -f1)"
  [ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "gh download didn't match its checksum. Stopping."; exit 1; }
  (cd "$WORK" && unzip -q gh.zip); GH_BIN="$WORK/$NAME/bin/gh"
fi
cp "$GH_BIN" "$R/bin/gh"

# 3. Tovi's engine: only what it runs (no keys, no tests, no developer tools).
echo "› Copying Tovi"
mkdir -p "$R/engine"
for d in bin src editor package.json package-lock.json; do cp -R "$ENGINE/$d" "$R/engine/"; done
rm -f "$R/engine/.env"
(cd "$R/engine" && PATH="$R/node/bin:$PATH" "$R/node/bin/node" "$R/node/bin/npm" ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
VERSION="$("$R/node/bin/node" -p "require('$R/engine/package.json').version")"

# 4. The app itself: a small launcher and its description for macOS.
cat > "$APP/Contents/MacOS/Tovi" <<'LAUNCH'
#!/bin/bash
R="$(cd "$(dirname "$0")/../Resources" && pwd)"
export PATH="$R/node/bin:$R/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
export TOVI_ENV="$HOME/Kerf/.env" TOVI_APP=1 GH_NO_UPDATE_NOTIFIER=1
PORT="${KERF_PORT:-4100}"
up() { /usr/bin/curl -s -m 1 -o /dev/null "http://127.0.0.1:$PORT/api/about"; }
if ! up; then
  mkdir -p "$HOME/Kerf/logs"
  nohup "$R/node/bin/node" "$R/engine/bin/kerf-home.mjs" >> "$HOME/Kerf/logs/start-page.out" 2>&1 &
  for _ in $(seq 1 60); do up && break; sleep 0.25; done
fi
/usr/bin/open "http://localhost:$PORT/"
LAUNCH
chmod +x "$APP/Contents/MacOS/Tovi"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Tovi</string>
  <key>CFBundleDisplayName</key><string>Tovi</string>
  <key>CFBundleIdentifier</key><string>com.usetovi.tovi</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleExecutable</key><string>Tovi</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST

(cd "$OUT" && rm -f Tovi.zip && /usr/bin/ditto -c -k --keepParent Tovi.app Tovi.zip)
echo "› Built $APP ($(du -sh "$APP" | cut -f1)), zipped as $OUT/Tovi.zip"
