#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

# Finder may have no Node on PATH. Keep a verified runtime in the user's cache.
ensure_node() {
  if command -v npx >/dev/null && node -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)
  ' 2>/dev/null; then return; fi
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) arch=arm64; sha=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    Darwin-x86_64) arch=x64; sha=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    *) echo "This launcher needs a Mac or Node 22.13+ with npm."; exit 1 ;;
  esac
  cache="$HOME/Library/Caches/Sibyl"
  version=v24.24.0
  name="node-$version-darwin-$arch"
  if [[ ! -x "$cache/$name/bin/node" ]]; then
    echo "Downloading Node.js for Zenith…"
    mkdir -p "$cache"
    (
      work=$(mktemp -d "$cache/install.XXXXXX")
      trap 'rm -rf "$work"' EXIT
      cd "$work"
      curl --proto '=https' -fsSL "https://nodejs.org/dist/$version/$name.tar.gz" -o node.tar.gz
      printf '%s  node.tar.gz\n' "$sha" | shasum -a 256 -c -
      tar -xzf node.tar.gz
      mv "$name" "$cache/"
    )
  fi
  export PATH="$cache/$name/bin:$PATH"
}

# Read configuration as data. Never run shell commands from .env or put keys in argv.
save_setting() {
  printf '%s' "$2" | node -e '
    const fs = require("node:fs");
    const name = process.argv[1];
    const rows = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8").split(/\r?\n/) : [];
    const match = new RegExp("^\\s*(?:export\\s+)?" + name + "\\s*=");
    const next = rows.filter(row => !match.test(row)).join("\n");
    const file = ".env." + process.pid + ".tmp";
    fs.writeFileSync(file, next + (next && !next.endsWith("\n") ? "\n" : "") +
      name + "=" + fs.readFileSync(0, "utf8") + "\n", {flag:"wx", mode:0o600});
    fs.renameSync(file, ".env");
  ' "$1"
}

connect_droid() (
  echo "Anyone with chat access to this server can use this Mac's Droid account."
  echo "Sign in to Factory, choose your model, then quit Droid to continue."
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  (cd "$work" && "$droid")
  save_setting SIBYL_DROID true
  echo "Droid enabled. Restart Zenith if it is already running."
)

ensure_node
manager=$(node -p 'require("./package.json").packageManager')
droid="$PWD/apps/gateway/node_modules/.bin/droid"
if [[ ! -x "$droid" || ! -x apps/web/node_modules/.bin/next ]] ||
   ! cmp -s pnpm-lock.yaml node_modules/.sibyl-lock; then
  echo "Installing Zenith and Droid…"
  npx --prefer-offline --yes "$manager" install --frozen-lockfile
  cp pnpm-lock.yaml node_modules/.sibyl-lock
fi

if [[ ${1:-} == --connect-droid ]]; then
  connect_droid
  exit 0
fi

touch .env
if [[ ${1:-} == --remote-droid ]]; then
  source scripts/setup-remote-droid.sh
  setup_remote_droid
  exit 0
fi
if [[ ${1:-} == --setup-google || ${1:-} == --google-local || ${1:-} == --google-tailscale ]]; then
  source scripts/setup-zenith-google.sh
  setup_zenith_google "$1"
fi
if ! node --env-file=.env -e '
  const key = process.env.OPENROUTER_API_KEY;
  process.exit((key && key !== "sk-or-your-key") || (key === "" && process.env.LLM_PROVIDER === "openrouter") ? 0 : 1)
'; then
  echo "Get your own OpenRouter key at https://openrouter.ai/keys"
  IFS= read -r -s -p "Paste your key (hidden), or press Return to skip: " key
  echo
  if [[ -n "$key" && ( ! "$key" =~ ^sk-or-[A-Za-z0-9_-]+$ || "$key" == sk-or-your-key ) ]]; then
    echo "That does not look like an OpenRouter key. Reopen Start Zenith.command to retry."
    exit 1
  fi
  save_setting OPENROUTER_API_KEY "$key"
  unset key
  save_setting LLM_PROVIDER openrouter
fi

if [[ -z "$(node --env-file=.env -p 'process.env.SIBYL_DROID || ""')" ]]; then
  read -r -p "Connect Droid on this trusted personal server? [y/N] " answer
  case "$answer" in
    y|Y|yes|Yes|YES) connect_droid ;;
    *) save_setting SIBYL_DROID false ;;
  esac
fi

export MODEL_SELECTION=auto SCOUT_PROBE=false
app_url=$(node --env-file=.env -p 'process.env.SIBYL_APP_URL || "http://localhost:3000"')
echo "Open $app_url when ready. Keep this window open while using Zenith."
if [[ $app_url == https://*.ts.net ]]; then
  # Serve a production build over the private HTTPS connection. Refresh it after updates.
  export HOSTNAME=127.0.0.1
  build="$(git rev-parse HEAD 2>/dev/null || echo unversioned)-$app_url"
  if [[ ! -f apps/web/.next/standalone/apps/web/server.js || ! -f apps/gateway/dist/server.cjs ||
        ! -f node_modules/.zenith-build || $(cat node_modules/.zenith-build) != "$build" ]]; then
    npx --prefer-offline --yes "$manager" build
    printf '%s' "$build" > node_modules/.zenith-build
  fi
  exec npx --prefer-offline --yes "$manager" start
fi
if [[ $(uname -s) == Darwin && $(node --env-file=.env -p 'process.env.GATEWAY_HOST || ""') != 127.0.0.1 ]]; then
  ip=$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)
  if [[ -n "$ip" ]]; then echo "Local Wi-Fi preview only (Google requires HTTPS on iPhone) http://$ip:3000"; fi
fi
exec npx --prefer-offline --yes "$manager" dev
