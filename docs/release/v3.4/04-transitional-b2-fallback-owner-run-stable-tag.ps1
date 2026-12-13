if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $Remote    = 'https://github.com/ozzzmond/GTAR.git'
  $Version   = '1.2.X'
  $Sha       = '<full tested PROD SHA>'
  $DevTag    = 'v1.1.X-dev.N'
  $PublicUrl = '<canonical public PROD https origin from the B0 issue>'
  if ($PublicUrl -cnotmatch '^https://[^/\s<>]+$') { throw 'Enter the canonical PROD origin recorded in the B0 issue' }
  $DeploymentId = '<tested Cloudflare deployment ID from B0>'
  if (-not $DeploymentId -or $DeploymentId.StartsWith('<')) { throw 'Enter the exact tested deployment ID from B0' }

  if ($Version -cnotmatch '^1\.2\.(0|[1-9][0-9]*)$' -or $Sha -cnotmatch '^[a-f0-9]{40}$' -or
      $DevTag -cnotmatch '^v1\.1\.(0|[1-9][0-9]*)-dev\.([1-9][0-9]*)$') { throw 'Invalid PROD or DEV identity' }
  if ($Version -cne ('1.2.' + ([long]$Matches[1] + [long]$Matches[2]))) { throw 'DEV tag maps to a different PROD version' }
  $Tag = "v$Version"

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must tag stable PROD' }
  $main = git ls-remote --exit-code $Remote 'refs/heads/main'; Run 'read main'
  if (($main -split '\s+')[0] -cne $Sha) { throw 'GitHub main is not the tested SHA' }
  $remoteTag = git ls-remote $Remote "refs/tags/$Tag"; Run 'check remote tag'
  $localTag = git tag -l $Tag; Run 'check local tag'
  if ($remoteTag -or $localTag) { throw "$Tag already exists. Reconcile; never overwrite." }
  $live = Invoke-RestMethod -Uri "$PublicUrl/release.json" -TimeoutSec 20 -MaximumRedirection 0
  if ($live.sha -cne $Sha -or $live.version -cne $Version -or $live.sourceTag -cne $DevTag) { throw 'Live PROD is not the tested release' }

  Write-Host "$Tag @ $Sha | live at $PublicUrl | source $DevTag | tested deployment $DeploymentId"
  git fetch --no-tags $Remote 'refs/heads/main'; Run 'fetch main'
  $tip = git rev-parse --verify 'FETCH_HEAD^{commit}'; Run 'read fetched main'
  if ($tip -cne $Sha) { throw 'Canonical main changed after review' }
  $live = Invoke-RestMethod -Uri "$PublicUrl/release.json" -TimeoutSec 20 -MaximumRedirection 0
  if ($live.sha -cne $Sha -or $live.version -cne $Version -or $live.sourceTag -cne $DevTag) { throw 'Live PROD changed after review' }
  git tag -a $Tag $Sha -m $Tag; Run 'create tag'
  node .github/deployment.cjs gate $Tag $Sha fallback-tag; Run 'validate active release issue and live refs'
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Remote "refs/tags/${Tag}:refs/tags/$Tag"; Run 'push tag only'
  $peeled = git ls-remote --exit-code $Remote "refs/tags/$Tag^{}"; Run 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the tested SHA' }
  Write-Host "STABLE_TAG: $Tag @ $Sha"
}
