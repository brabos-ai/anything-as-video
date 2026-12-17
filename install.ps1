# Instalador do everything-as-video (eav) para Windows (PowerShell 5.1 ou 7+).
#
#   & ([scriptblock]::Create((irm <url-do-install.ps1>))) -Providers claude,codex
#
# Nunca pergunta nada sem terminal: sem -Providers (ou EAV_PROVIDERS) e sem console interativo, sai com código 1.
# Mesmas opções do install.sh: -Providers, -Project, -Version, -Channel, -Main, -Ref, -Zip, -Repo, -Force, -NoPath, -Json.
# Token para repositório privado, nesta ordem: EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN, "gh auth token". Nunca é gravado.
[CmdletBinding()]
param(
  [string]$Providers = $env:EAV_PROVIDERS,
  [switch]$Project,
  [string]$Version = $env:EAV_VERSION,
  [string]$Channel = $(if ($env:EAV_CHANNEL) { $env:EAV_CHANNEL } else { 'stable' }),
  [switch]$Main,
  [string]$Ref = $env:EAV_REF,
  [string]$Zip = $env:EAV_ZIP,
  [string]$Repo = $(if ($env:EAV_REPO) { $env:EAV_REPO } else { 'xmaiconx/everything-as-video' }),
  [switch]$Force,
  [switch]$NoPath,
  [switch]$Json,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Api = if ($env:EAV_GITHUB_API) { $env:EAV_GITHUB_API } else { 'https://api.github.com' }
if ($env:EAV_PROJECT -eq '1') { $Project = $true }
if ($env:EAV_NO_PATH -eq '1') { $NoPath = $true }

function Say([string]$msg) { if (-not $Json) { [Console]::Error.WriteLine($msg) } }
function Fail([string]$msg) {
  if ($Json) { @{ status = 'failed'; error = $msg } | ConvertTo-Json -Compress | Write-Output }
  else { [Console]::Error.WriteLine("eav install: $msg") }
  exit 1
}

if ($Channel -notin @('stable', 'beta')) { Fail '-Channel aceita stable ou beta' }

if (-not $Providers) {
  $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and -not $Json -and -not $Yes
  if ($interactive) { $Providers = Read-Host 'Para quais agentes instalar as skills? (claude, codex ou claude,codex)' }
  if (-not $Providers) { Fail 'falta -Providers (claude, codex ou claude,codex). Sem terminal nada é perguntado.' }
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'precisa do Node.js 22.19 ou mais novo (https://nodejs.org).' }
$nodeVer = [version](& node -p "process.versions.node")
if ($nodeVer -lt [version]'22.19.0') { Fail "precisa do Node.js 22.19 ou mais novo (encontrei $(& node -v))." }

$Token = $env:EAV_TOKEN
if (-not $Token) { $Token = $env:GITHUB_TOKEN }
if (-not $Token) { $Token = $env:GH_TOKEN }
if (-not $Token -and -not $Zip -and (Get-Command gh -ErrorAction SilentlyContinue)) {
  try { $Token = (& gh auth token 2>$null) } catch { $Token = $null }
}

$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("eav-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Tmp | Out-Null

function Fetch([string]$url, [string]$accept, [string]$out) {
  $headers = @{ Accept = $accept; 'X-GitHub-Api-Version' = '2022-11-28' }
  if ($Token) { $headers.Authorization = "Bearer $Token" }
  Invoke-WebRequest -Uri $url -Headers $headers -OutFile $out -UseBasicParsing | Out-Null
}
function ApiGet([string]$path) {
  $out = Join-Path $Tmp 'api.json'
  try { Fetch "$Api/repos/$Repo/$path" 'application/vnd.github+json' $out }
  catch {
    if (-not $Token) { Fail "não consegui ler $Repo ($path). Repositório privado: rode ""gh auth login"" ou defina EAV_TOKEN." }
    Fail "não consegui ler $Repo ($path)."
  }
  return Get-Content -Raw -LiteralPath $out | ConvertFrom-Json
}
function VerifySums([string]$file, [string]$sums) {
  $name = Split-Path -Leaf $file
  $line = Get-Content -LiteralPath $sums | Where-Object { $_.Trim().EndsWith($name) } | Select-Object -First 1
  if (-not $line) { Fail "SHA256SUMS não lista $name." }
  $want = ($line.Trim() -split '\s+')[0].ToLower()
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLower()
  if ($want -ne $got) { Fail "checksum não confere para $name (esperado $want, veio $got)." }
}

try {
  $Src = Join-Path $Tmp 'src'
  $SourceType = 'release'
  $SourceRef = ''
  if ($Zip) {
    if (-not (Test-Path -LiteralPath $Zip)) { Fail "zip não encontrado: $Zip" }
    $sums = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $Zip)) 'SHA256SUMS'
    if (Test-Path -LiteralPath $sums) { VerifySums (Resolve-Path -LiteralPath $Zip).Path $sums }
    else { Say "Aviso: sem SHA256SUMS ao lado de $Zip, checksum não conferido." }
    Expand-Archive -LiteralPath $Zip -DestinationPath $Src -Force
    $SourceType = 'zip'; $SourceRef = Split-Path -Leaf $Zip
  }
  elseif ($Ref) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail '-Ref compila o código na hora e precisa de npm.' }
    Say "Baixando $Repo@$Ref e compilando..."
    $tgz = Join-Path $Tmp 'src.tgz'
    Fetch "$Api/repos/$Repo/tarball/$Ref" 'application/vnd.github+json' $tgz
    $refDir = Join-Path $Tmp 'ref'
    New-Item -ItemType Directory -Path $refDir | Out-Null
    & tar -xzf $tgz -C $refDir
    if ($LASTEXITCODE -ne 0) { Fail "não consegui extrair o código de $Ref." }
    $Src = (Get-ChildItem -LiteralPath $refDir -Directory | Select-Object -First 1).FullName
    $env:PUPPETEER_SKIP_DOWNLOAD = '1'
    Push-Location $Src
    try {
      & npm ci --no-audit --no-fund | Out-Null; if ($LASTEXITCODE -ne 0) { Fail "npm ci falhou em $Ref." }
      & npm run build | Out-Null; if ($LASTEXITCODE -ne 0) { Fail "o build de $Ref falhou." }
    } finally { Pop-Location }
    $SourceType = 'ref'; $SourceRef = $Ref
  }
  else {
    if ($Main) { $rel = ApiGet 'releases/tags/main' }
    elseif ($Version) { $tag = if ($Version.StartsWith('v')) { $Version } else { "v$Version" }; $rel = ApiGet "releases/tags/$tag" }
    elseif ($Channel -eq 'stable') { $rel = ApiGet 'releases/latest' }
    else {
      $list = ApiGet 'releases?per_page=50'
      $rel = $list | Where-Object { $_.tag_name -match '-beta\.\d+$' } | Select-Object -First 1
      if (-not $rel) { $rel = $list | Where-Object { -not $_.prerelease } | Select-Object -First 1 }
      if (-not $rel) { Fail "nenhum release beta em $Repo." }
    }
    $zipAsset = $rel.assets | Where-Object { $_.name -match '^everything-as-video-.*\.zip$' } | Select-Object -First 1
    $sumsAsset = $rel.assets | Where-Object { $_.name -eq 'SHA256SUMS' } | Select-Object -First 1
    if (-not $zipAsset) { Fail 'o release não tem o zip everything-as-video-*.zip.' }
    if (-not $sumsAsset) { Fail "o release $($rel.tag_name) não tem SHA256SUMS." }
    Say "Baixando $($zipAsset.name) ($($rel.tag_name))..."
    $zipFile = Join-Path $Tmp $zipAsset.name
    $sumsFile = Join-Path $Tmp 'SHA256SUMS'
    Fetch $zipAsset.url 'application/octet-stream' $zipFile
    Fetch $sumsAsset.url 'application/octet-stream' $sumsFile
    VerifySums $zipFile $sumsFile
    Expand-Archive -LiteralPath $zipFile -DestinationPath $Src -Force
    $SourceRef = $rel.tag_name
  }

  $eavJs = Join-Path $Src 'eav.mjs'
  if (-not (Test-Path -LiteralPath $eavJs)) { $eavJs = Join-Path $Src 'dist\eav.mjs' }
  if (-not (Test-Path -LiteralPath $eavJs)) { Fail 'o pacote baixado não tem eav.mjs.' }

  $eavArgs = @('install', '--from', $Src, '--providers', $Providers, '--yes', '--source-type', $SourceType, '--source-repo', $Repo, '--channel', $Channel)
  if ($SourceRef) { $eavArgs += @('--source-ref', $SourceRef) }
  if ($Project) { $eavArgs += '--project' }
  if ($Force) { $eavArgs += '--force' }
  if ($Json) { $eavArgs += '--json' }
  $null | & node $eavJs @eavArgs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  if (-not $Project -and -not $NoPath) {
    $home_ = if ($env:EAV_USER_HOME) { $env:EAV_USER_HOME } else { $HOME }
    $binDir = if ($env:EAV_HOME) { Join-Path $env:EAV_HOME 'bin' } else { Join-Path (Join-Path $home_ '.eav') 'bin' }
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not $userPath) { $userPath = '' }
    if (-not ($userPath -split ';' | Where-Object { $_ -eq $binDir })) {
      [Environment]::SetEnvironmentVariable('Path', (($userPath.TrimEnd(';') + ";$binDir").TrimStart(';')), 'User')
      Say "Adicionei $binDir ao PATH do usuário. Abra um terminal novo para usar o comando eav."
    }
  }
}
finally {
  Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
