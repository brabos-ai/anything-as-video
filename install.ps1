# everything-as-video (eav) installer for Windows (PowerShell 5.1 or 7+).
#
#   & ([scriptblock]::Create((irm <install.ps1-url>))) -Providers claude,codex
#
# Never asks anything without a terminal: with no -Providers (or EAV_PROVIDERS) and no interactive console, exits with code 1.
# Same options as install.sh: -Providers, -Project, -Version, -Channel, -Main, -Ref, -Zip, -Repo (default brabos-ai/everything-as-video), -Force, -NoPath, -Json.
# A token is only needed for a private repository or fork. Order: EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN, "gh auth token". Never written to disk.
[CmdletBinding()]
param(
  [string]$Providers = $env:EAV_PROVIDERS,
  [switch]$Project,
  [string]$Version = $env:EAV_VERSION,
  [string]$Channel = $(if ($env:EAV_CHANNEL) { $env:EAV_CHANNEL } else { 'stable' }),
  [switch]$Main,
  [string]$Ref = $env:EAV_REF,
  [string]$Zip = $env:EAV_ZIP,
  [string]$Repo = $(if ($env:EAV_REPO) { $env:EAV_REPO } else { 'brabos-ai/everything-as-video' }),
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

if ($Channel -notin @('stable', 'beta')) { Fail '-Channel accepts stable or beta' }

if (-not $Providers) {
  $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and -not $Json -and -not $Yes
  if ($interactive) { $Providers = Read-Host 'Which agents should get the skills? (claude, codex or claude,codex)' }
  if (-not $Providers) { Fail 'missing -Providers (claude, codex or claude,codex). Nothing is asked without a terminal.' }
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'needs Node.js 22.19 or newer (https://nodejs.org).' }
$nodeVer = [version](& node -p "process.versions.node")
if ($nodeVer -lt [version]'22.19.0') { Fail "needs Node.js 22.19 or newer (found $(& node -v))." }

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
    if (-not $Token) { Fail "could not read $Repo ($path). If it is private, run ""gh auth login"" or set EAV_TOKEN." }
    Fail "could not read $Repo ($path)."
  }
  return Get-Content -Raw -LiteralPath $out | ConvertFrom-Json
}
function VerifySums([string]$file, [string]$sums) {
  $name = Split-Path -Leaf $file
  $line = Get-Content -LiteralPath $sums | Where-Object { $_.Trim().EndsWith($name) } | Select-Object -First 1
  if (-not $line) { Fail "SHA256SUMS does not list $name." }
  $want = ($line.Trim() -split '\s+')[0].ToLower()
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLower()
  if ($want -ne $got) { Fail "checksum mismatch for $name (expected $want, got $got)." }
}

try {
  $Src = Join-Path $Tmp 'src'
  $SourceType = 'release'
  $SourceRef = ''
  if ($Zip) {
    if (-not (Test-Path -LiteralPath $Zip)) { Fail "zip not found: $Zip" }
    $sums = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $Zip)) 'SHA256SUMS'
    if (Test-Path -LiteralPath $sums) { VerifySums (Resolve-Path -LiteralPath $Zip).Path $sums }
    else { Say "Warning: no SHA256SUMS next to $Zip, checksum not verified." }
    Expand-Archive -LiteralPath $Zip -DestinationPath $Src -Force
    $SourceType = 'zip'; $SourceRef = Split-Path -Leaf $Zip
  }
  elseif ($Ref) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail '-Ref builds the code on the spot and needs npm.' }
    Say "Downloading $Repo@$Ref and building..."
    $tgz = Join-Path $Tmp 'src.tgz'
    Fetch "$Api/repos/$Repo/tarball/$Ref" 'application/vnd.github+json' $tgz
    $refDir = Join-Path $Tmp 'ref'
    New-Item -ItemType Directory -Path $refDir | Out-Null
    & tar -xzf $tgz -C $refDir
    if ($LASTEXITCODE -ne 0) { Fail "could not extract the code of $Ref." }
    $Src = (Get-ChildItem -LiteralPath $refDir -Directory | Select-Object -First 1).FullName
    $env:PUPPETEER_SKIP_DOWNLOAD = '1'
    Push-Location $Src
    try {
      & npm ci --no-audit --no-fund | Out-Null; if ($LASTEXITCODE -ne 0) { Fail "npm ci failed for $Ref." }
      & npm run build | Out-Null; if ($LASTEXITCODE -ne 0) { Fail "the build of $Ref failed." }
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
      if (-not $rel) { Fail "no beta release in $Repo." }
    }
    $zipAsset = $rel.assets | Where-Object { $_.name -match '^everything-as-video-.*\.zip$' } | Select-Object -First 1
    $sumsAsset = $rel.assets | Where-Object { $_.name -eq 'SHA256SUMS' } | Select-Object -First 1
    if (-not $zipAsset) { Fail 'the release has no everything-as-video-*.zip asset.' }
    if (-not $sumsAsset) { Fail "release $($rel.tag_name) has no SHA256SUMS." }
    Say "Downloading $($zipAsset.name) ($($rel.tag_name))..."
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
  if (-not (Test-Path -LiteralPath $eavJs)) { Fail 'the downloaded package has no eav.mjs.' }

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
      Say "Added $binDir to the user PATH. Open a new terminal to use the eav command."
    }
  }
}
finally {
  Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
}
