& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $true
  if (-not $PSCommandPath) { throw 'Run the complete numbered .ps1 file. Do not paste commands.' }
  . (Join-Path $PSScriptRoot 'fallback.ps1')
  if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
  Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop

  $Remote    = 'https://github.com/ozzzmond/GTAR.git'
  $Tag       = 'v1.2.X'
  $Sha       = '<full tested PROD SHA>'
  $DevTag    = 'v1.1.X-dev.N'
  $PublicUrl = '<canonical public PROD https origin from the B0 issue>'
  if ($Tag -cnotmatch '^v1\.2\.(0|[1-9][0-9]*)$' -or $Sha -cnotmatch '^[a-f0-9]{40}$' -or $PublicUrl -cnotmatch '^https://[^/\s<>]+$') { throw 'Fill in the exact tag, SHA and origin' }

  $actor = gh api user --jq '.login'; Assert-NativeSuccess 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must tag stable PROD' }
  $localSha = git rev-parse --verify "refs/tags/$Tag^{commit}"; Assert-NativeSuccess 'read local tag'
  if ($localSha -cne $Sha) { throw 'Local tag does not peel to the tested SHA' }
  $objType = git cat-file -t "refs/tags/$Tag"; Assert-NativeSuccess 'read local tag type'
  if ($objType -cne 'tag') { throw 'Local tag is not annotated' }
  $remoteTag = git ls-remote $Remote "refs/tags/$Tag"; Assert-NativeSuccess 'check remote tag'
  if ($remoteTag) { throw 'Remote tag exists. Read it back instead of pushing.' }
  $main = git ls-remote --exit-code $Remote 'refs/heads/main'; Assert-NativeSuccess 'read main'
  if (($main -split '\s+')[0] -cne $Sha) { throw 'GitHub main is not the tested SHA' }
  $live = Invoke-RestMethod -Uri "$PublicUrl/release.json" -TimeoutSec 20 -MaximumRedirection 0
  if ($live.sha -cne $Sha -or $live.version -cne $Tag.Substring(1) -or $live.sourceTag -cne $DevTag) { throw 'Live PROD is not the tested release' }
  Invoke-ReleaseGate $Tag $Sha fallback-tag
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Remote "refs/tags/${Tag}:refs/tags/$Tag"; Assert-NativeSuccess 'push tag only'
  $peeled = git ls-remote --exit-code $Remote "refs/tags/$Tag^{}"; Assert-NativeSuccess 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the tested SHA' }
  Write-Host "STABLE_TAG: $Tag @ $Sha"
}
