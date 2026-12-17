#!/bin/sh
# Instalador do everything-as-video (eav) para Linux e macOS.
#
#   curl -fsSL <url-do-install.sh> | sh -s -- --providers claude,codex
#
# Nunca pergunta nada sem terminal: sem --providers (ou EAV_PROVIDERS) e sem TTY, sai com código 1.
# Por padrão baixa o último release estável. Opções:
#   --providers claude,codex   agentes que recebem as skills (obrigatório sem terminal)
#   --project                  instala em ./.eav e nas pastas de skills do projeto
#   --version X.Y.Z            release específico
#   --channel stable|beta      canal (padrão stable)
#   --main                     pré-release "main" (último build da branch main)
#   --ref <branch|commit>      baixa o código e compila na hora (precisa de npm)
#   --zip <arquivo.zip>        instala de um zip local (com SHA256SUMS ao lado, se houver)
#   --repo dono/nome           repositório de origem (padrão xmaiconx/everything-as-video)
#   --force                    sobrescreve arquivos alterados à mão
#   --no-path                  não mexe no PATH
#   --json                     saída em JSON (com o caminho absoluto do eav)
# Variáveis: EAV_PROVIDERS, EAV_VERSION, EAV_CHANNEL, EAV_REF, EAV_REPO, EAV_ZIP, EAV_PROJECT, EAV_NO_PATH.
# Token para repositório privado, nesta ordem: EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN, "gh auth token".
# O token só é usado nos downloads e nunca é gravado em disco.
set -eu

REPO="${EAV_REPO:-xmaiconx/everything-as-video}"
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
need_value() { [ $# -ge 2 ] && [ -n "$2" ] || die 1 "a opção $1 precisa de um valor"; }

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
    *) die 1 "opção desconhecida: $1" ;;
  esac
done

case "$CHANNEL" in stable|beta) ;; *) die 1 "--channel aceita stable ou beta" ;; esac

# Provedores: pergunta só com terminal de verdade.
if [ -z "$PROVIDERS" ]; then
  if [ -t 0 ] && [ -r /dev/tty ] && [ "$JSON" != 1 ]; then
    printf 'Para quais agentes instalar as skills? (claude, codex ou claude,codex) ' >&2
    read -r PROVIDERS </dev/tty || true
  fi
  [ -n "$PROVIDERS" ] || die 1 "falta --providers (claude, codex ou claude,codex). Sem terminal nada é perguntado."
fi

command -v node >/dev/null 2>&1 || die 1 "precisa do Node.js 22.19 ou mais novo (https://nodejs.org)."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=19)?0:1)' || die 1 "precisa do Node.js 22.19 ou mais novo (encontrei $(node -v))."

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t eav)
trap 'rm -rf "$TMP"' EXIT INT TERM

TOKEN="${EAV_TOKEN:-${GITHUB_TOKEN:-${GH_TOKEN:-}}}"
if [ -z "$TOKEN" ] && [ -z "$ZIP" ] && command -v gh >/dev/null 2>&1; then
  TOKEN=$(gh auth token 2>/dev/null || true)
fi

# Baixa uma URL. O token vai num arquivo de cabeçalho temporário (modo 600), não na linha de comando.
fetch() { # fetch <url> <accept> <saida>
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
api_get() { # api_get <caminho> <saida>
  fetch "$API/repos/$REPO/$1" "application/vnd.github+json" "$2" || {
    if [ -z "$TOKEN" ]; then die 1 "não consegui ler $REPO ($1). Repositório privado: rode \"gh auth login\" ou defina EAV_TOKEN."; fi
    die 1 "não consegui ler $REPO ($1)."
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
  [ -n "$want" ] || die 1 "SHA256SUMS não lista $name."
  got=$(sha256_of "$1")
  [ "$want" = "$got" ] || die 1 "checksum não confere para $name (esperado $want, veio $got)."
}
extract() { # extract <arquivo> <destino>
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
  [ -f "$ZIP" ] || die 1 "zip não encontrado: $ZIP"
  sums="$(dirname "$ZIP")/SHA256SUMS"
  if [ -f "$sums" ]; then verify_sums "$ZIP" "$sums"; else say "Aviso: sem SHA256SUMS ao lado de $ZIP, checksum não conferido."; fi
  extract "$ZIP" "$SRC"
  SOURCE_TYPE=zip
  SOURCE_REF=$(basename "$ZIP")
elif [ -n "$REF" ]; then
  command -v npm >/dev/null 2>&1 || die 1 "--ref compila o código na hora e precisa de npm."
  say "Baixando $REPO@$REF e compilando..."
  fetch "$API/repos/$REPO/tarball/$REF" "application/vnd.github+json" "$TMP/src.tgz" || die 1 "não consegui baixar $REPO@$REF."
  extract "$TMP/src.tgz" "$TMP/ref"
  top=$(ls "$TMP/ref" | head -n1)
  ( cd "$TMP/ref/$top" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null ) || die 1 "o build de $REF falhou."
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
    ' "$TMP/releases.json" "$TMP/release.json" || die 1 "nenhum release beta em $REPO."
  fi
  # tag, url do zip, nome do zip, url do SHA256SUMS
  info=$(node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const z = (r.assets || []).find((a) => /^everything-as-video-.*\.zip$/.test(a.name));
    const s = (r.assets || []).find((a) => a.name === "SHA256SUMS");
    if (!z) process.exit(3);
    console.log([r.tag_name, z.url, z.name, s ? s.url : ""].join("\t"));
  ' "$TMP/release.json") || die 1 "o release não tem o zip everything-as-video-*.zip."
  tag=$(printf '%s' "$info" | cut -f1)
  zip_url=$(printf '%s' "$info" | cut -f2)
  zip_name=$(printf '%s' "$info" | cut -f3)
  sums_url=$(printf '%s' "$info" | cut -f4)
  say "Baixando $zip_name ($tag)..."
  fetch "$zip_url" "application/octet-stream" "$TMP/$zip_name" || die 1 "não consegui baixar $zip_name."
  if [ -n "$sums_url" ]; then
    fetch "$sums_url" "application/octet-stream" "$TMP/SHA256SUMS" || die 1 "não consegui baixar SHA256SUMS."
    verify_sums "$TMP/$zip_name" "$TMP/SHA256SUMS"
  else
    die 1 "o release $tag não tem SHA256SUMS."
  fi
  extract "$TMP/$zip_name" "$SRC"
  SOURCE_REF="$tag"
fi

[ -f "$SRC/eav.mjs" ] || [ -f "$SRC/dist/eav.mjs" ] || die 1 "o pacote baixado não tem eav.mjs."
EAV_JS="$SRC/eav.mjs"; [ -f "$EAV_JS" ] || EAV_JS="$SRC/dist/eav.mjs"

set -- install --from "$SRC" --providers "$PROVIDERS" --yes --source-type "$SOURCE_TYPE" --source-repo "$REPO" --channel "$CHANNEL"
[ -n "$SOURCE_REF" ] && set -- "$@" --source-ref "$SOURCE_REF"
[ "$PROJECT" = 1 ] && set -- "$@" --project
[ "$FORCE" = 1 ] && set -- "$@" --force
[ "$JSON" = 1 ] && set -- "$@" --json

# O eav é quem instala de fato; stdin fechado para nunca esperar resposta.
node "$EAV_JS" "$@" </dev/null

# PATH só na instalação global.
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
      say "Adicionei $BIN_DIR ao PATH nos arquivos de perfil. Abra um terminal novo ou rode: $line"
      ;;
  esac
fi
