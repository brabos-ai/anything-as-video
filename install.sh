#!/bin/sh
# everything-as-video (eav) installer for Linux and macOS.
#
#   curl -fsSL <install.sh-url> | sh -s -- --providers claude,codex
#
# Never asks anything without a terminal: with no --providers (or EAV_PROVIDERS) and no TTY, exits with code 1.
# By default downloads the latest stable release. Options:
#   --providers claude,codex   agents that get the skills (required without a terminal)
#   --project                  installs in ./.eav and in the project skill folders
#   --version X.Y.Z            specific release
#   --channel stable|beta      channel (default stable)
#   --main                     "main" pre-release (latest build of the main branch)
#   --ref <branch|commit>      downloads the code and builds it on the spot (needs npm)
#   --zip <file.zip>           installs from a local zip (with SHA256SUMS next to it, if present)
#   --repo owner/name          source repository (default brabos-ai/everything-as-video)
#   --force                    overwrites hand-edited files
#   --no-path                  does not touch PATH
#   --json                     JSON output (with the absolute path of eav)
# Variables: EAV_PROVIDERS, EAV_VERSION, EAV_CHANNEL, EAV_REF, EAV_REPO, EAV_ZIP, EAV_PROJECT, EAV_NO_PATH.
# A token is only needed for a private repository or fork. Order: EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN, "gh auth token".
# The token is only used for downloads and is never written to disk.
set -eu

REPO="${EAV_REPO:-brabos-ai/everything-as-video}"
PROVIDERS="${EAV_PROVIDERS:-}"
VERSION="${EAV_VERSION:-}"
CHANNEL="${EAV_CHANNEL:-stable}"
REF="${EAV_REF:-}"
ZIP="${EAV_ZIP:-}"
MAIN=0
PROJECT="${EAV_PROJECT:-}"
FORCE=0
NO_PATH="${EAV_NO_PATH:-}"
JSON=0
API="${EAV_GITHUB_API:-https://api.github.com}"

say() { [ "$JSON" = 1 ] && return 0; printf '%s\n' "$*" >&2; }
die() {
  code="$1"; shift
  if [ "$JSON" = 1 ]; then
    msg=$(printf '%s' "$*" | sed 's/\\/\\\\/g; s/"/\\"/g')
    printf '{"status":"failed","error":"%s"}\n' "$msg"
  else
    printf 'eav install: %s\n' "$*" >&2
  fi
  exit "$code"
}
need_value() { [ $# -ge 2 ] && [ -n "$2" ] || die 1 "option $1 needs a value"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --providers) need_value "$@"; PROVIDERS="$2"; shift 2 ;;
    --providers=*) PROVIDERS="${1#*=}"; shift ;;
    --project) PROJECT=1; shift ;;
    --version) need_value "$@"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#*=}"; shift ;;
    --channel) need_value "$@"; CHANNEL="$2"; shift 2 ;;
    --channel=*) CHANNEL="${1#*=}"; shift ;;
    --main) MAIN=1; shift ;;
    --ref) need_value "$@"; REF="$2"; shift 2 ;;
    --ref=*) REF="${1#*=}"; shift ;;
    --zip) need_value "$@"; ZIP="$2"; shift 2 ;;
    --zip=*) ZIP="${1#*=}"; shift ;;
    --repo) need_value "$@"; REPO="$2"; shift 2 ;;
    --repo=*) REPO="${1#*=}"; shift ;;
    --force) FORCE=1; shift ;;
    --no-path) NO_PATH=1; shift ;;
    --json) JSON=1; shift ;;
    -y|--yes) shift ;;
    -h|--help) sed -n '2,22p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die 1 "unknown option: $1" ;;
  esac
done

case "$CHANNEL" in stable|beta) ;; *) die 1 "--channel accepts stable or beta" ;; esac

# Providers: only asks with a real terminal.
if [ -z "$PROVIDERS" ]; then
  if [ -t 0 ] && [ -r /dev/tty ] && [ "$JSON" != 1 ]; then
    printf 'Which agents should get the skills? (claude, codex or claude,codex) ' >&2
    read -r PROVIDERS </dev/tty || true
  fi
  [ -n "$PROVIDERS" ] || die 1 "missing --providers (claude, codex or claude,codex). Nothing is asked without a terminal."
fi

command -v node >/dev/null 2>&1 || die 1 "needs Node.js 22.19 or newer (https://nodejs.org)."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=19)?0:1)' || die 1 "needs Node.js 22.19 or newer (found $(node -v))."

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t eav)
trap 'rm -rf "$TMP"' EXIT INT TERM

TOKEN="${EAV_TOKEN:-${GITHUB_TOKEN:-${GH_TOKEN:-}}}"
if [ -z "$TOKEN" ] && [ -z "$ZIP" ] && command -v gh >/dev/null 2>&1; then
  TOKEN=$(gh auth token 2>/dev/null || true)
fi

# Downloads a URL. The token goes in a temporary header file (mode 600), not on the command line.
fetch() { # fetch <url> <accept> <output>
  if [ -n "$TOKEN" ]; then
    hdr="$TMP/.auth"
    ( umask 077; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$hdr" )
    curl -fsSL --retry 2 -H "Accept: $2" -H "X-GitHub-Api-Version: 2022-11-28" -H "@$hdr" -o "$3" "$1"
    status=$?
    rm -f "$hdr"
    return $status
  fi
  curl -fsSL --retry 2 -H "Accept: $2" -H "X-GitHub-Api-Version: 2022-11-28" -o "$3" "$1"
}
api_get() { # api_get <path> <output>
  fetch "$API/repos/$REPO/$1" "application/vnd.github+json" "$2" || {
    if [ -z "$TOKEN" ]; then die 1 "could not read $REPO ($1). If it is private, run \"gh auth login\" or set EAV_TOKEN."; fi
    die 1 "could not read $REPO ($1)."
  }
}
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex"))' "$1"
  fi
}
verify_sums() { # verify_sums <zip> <SHA256SUMS>
  name=$(basename "$1")
  want=$(grep " \*\{0,1\}$name\$" "$2" | head -n1 | cut -d' ' -f1)
  [ -n "$want" ] || die 1 "SHA256SUMS does not list $name."
  got=$(sha256_of "$1")
  [ "$want" = "$got" ] || die 1 "checksum mismatch for $name (expected $want, got $got)."
}
extract() { # extract <file> <dest>
  mkdir -p "$2"
  case "$1" in
    *.zip) if command -v unzip >/dev/null 2>&1; then unzip -q "$1" -d "$2"; else tar -xf "$1" -C "$2"; fi ;;
    *) tar -xzf "$1" -C "$2" ;;
  esac
}

SRC="$TMP/src"
SOURCE_TYPE=release
SOURCE_REF=""
if [ -n "$ZIP" ]; then
  [ -f "$ZIP" ] || die 1 "zip not found: $ZIP"
  sums="$(dirname "$ZIP")/SHA256SUMS"
  if [ -f "$sums" ]; then verify_sums "$ZIP" "$sums"; else say "Warning: no SHA256SUMS next to $ZIP, checksum not verified."; fi
  extract "$ZIP" "$SRC"
  SOURCE_TYPE=zip
  SOURCE_REF=$(basename "$ZIP")
elif [ -n "$REF" ]; then
  command -v npm >/dev/null 2>&1 || die 1 "--ref builds the code on the spot and needs npm."
  say "Downloading $REPO@$REF and building..."
  fetch "$API/repos/$REPO/tarball/$REF" "application/vnd.github+json" "$TMP/src.tgz" || die 1 "could not download $REPO@$REF."
  extract "$TMP/src.tgz" "$TMP/ref"
  top=$(ls "$TMP/ref" | head -n1)
  ( cd "$TMP/ref/$top" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null ) || die 1 "the build of $REF failed."
  SRC="$TMP/ref/$top"
  SOURCE_TYPE=ref
  SOURCE_REF="$REF"
else
  if [ "$MAIN" = 1 ]; then api_get "releases/tags/main" "$TMP/release.json"
  elif [ -n "$VERSION" ]; then
    case "$VERSION" in v*) tag="$VERSION" ;; *) tag="v$VERSION" ;; esac
    api_get "releases/tags/$tag" "$TMP/release.json"
  elif [ "$CHANNEL" = stable ]; then api_get "releases/latest" "$TMP/release.json"
  else
    api_get "releases?per_page=50" "$TMP/releases.json"
    node -e '
      const l = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const r = l.find((x) => /-beta\.\d+$/.test(x.tag_name)) || l.find((x) => !x.prerelease);
      if (!r) process.exit(3);
      require("fs").writeFileSync(process.argv[2], JSON.stringify(r));
    ' "$TMP/releases.json" "$TMP/release.json" || die 1 "no beta release in $REPO."
  fi
  # tag, zip url, zip name, SHA256SUMS url
  info=$(node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const z = (r.assets || []).find((a) => /^everything-as-video-.*\.zip$/.test(a.name));
    const s = (r.assets || []).find((a) => a.name === "SHA256SUMS");
    if (!z) process.exit(3);
    console.log([r.tag_name, z.url, z.name, s ? s.url : ""].join("\t"));
  ' "$TMP/release.json") || die 1 "the release has no everything-as-video-*.zip asset."
  tag=$(printf '%s' "$info" | cut -f1)
  zip_url=$(printf '%s' "$info" | cut -f2)
  zip_name=$(printf '%s' "$info" | cut -f3)
  sums_url=$(printf '%s' "$info" | cut -f4)
  say "Downloading $zip_name ($tag)..."
  fetch "$zip_url" "application/octet-stream" "$TMP/$zip_name" || die 1 "could not download $zip_name."
  if [ -n "$sums_url" ]; then
    fetch "$sums_url" "application/octet-stream" "$TMP/SHA256SUMS" || die 1 "could not download SHA256SUMS."
    verify_sums "$TMP/$zip_name" "$TMP/SHA256SUMS"
  else
    die 1 "release $tag has no SHA256SUMS."
  fi
  extract "$TMP/$zip_name" "$SRC"
  SOURCE_REF="$tag"
fi

[ -f "$SRC/eav.mjs" ] || [ -f "$SRC/dist/eav.mjs" ] || die 1 "the downloaded package has no eav.mjs."
EAV_JS="$SRC/eav.mjs"; [ -f "$EAV_JS" ] || EAV_JS="$SRC/dist/eav.mjs"

set -- install --from "$SRC" --providers "$PROVIDERS" --yes --source-type "$SOURCE_TYPE" --source-repo "$REPO" --channel "$CHANNEL"
[ -n "$SOURCE_REF" ] && set -- "$@" --source-ref "$SOURCE_REF"
[ "$PROJECT" = 1 ] && set -- "$@" --project
[ "$FORCE" = 1 ] && set -- "$@" --force
[ "$JSON" = 1 ] && set -- "$@" --json

# eav does the actual install; stdin is closed so it never waits for an answer.
node "$EAV_JS" "$@" </dev/null

# PATH only for the global install.
if [ "$PROJECT" != 1 ] && [ "$NO_PATH" != 1 ]; then
  BIN_DIR="${EAV_HOME:-${EAV_USER_HOME:-$HOME}/.eav}/bin"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *)
      line="export PATH=\"$BIN_DIR:\$PATH\""
      for rc in "${EAV_USER_HOME:-$HOME}/.profile" "${EAV_USER_HOME:-$HOME}/.bashrc" "${EAV_USER_HOME:-$HOME}/.zshrc"; do
        [ -f "$rc" ] || [ "$rc" = "${EAV_USER_HOME:-$HOME}/.profile" ] || continue
        grep -qsF "$BIN_DIR" "$rc" 2>/dev/null || printf '\n# everything-as-video\n%s\n' "$line" >> "$rc"
      done
      say "Added $BIN_DIR to PATH in the profile files. Open a new terminal or run: $line"
      ;;
  esac
fi
