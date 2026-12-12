if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $Tag  = 'v1.1.X-dev.1'
  $Sha  = '<full 40-char dev SHA>'
  $Repo = $env:GTAR_REPO_PATH

  if ($Tag -cnotmatch '^v1\.1\.(0|[1-9][0-9]*)-dev\.[1-9][0-9]*$') { throw 'Use a clean numeric DEV release tag (dev.1 or higher)' }
  if ($Sha -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the approved full lowercase DEV SHA' }
  $Want = $Tag.Substring(1)

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must tag DEV' }
  $Canonical = 'https://github.com/ozzzmond/GTAR.git'
  git -C $Repo fetch --tags $Canonical 'refs/heads/dev'; Run 'fetch exact canonical DEV'
  $tip = git -C $Repo rev-parse --verify 'FETCH_HEAD^{commit}'; Run 'read fetched DEV'
  if ($tip -ne $Sha) { throw "dev tip is $tip, expected $Sha. Stop, may bagong merge." }
  $local = git -C $Repo tag -l $Tag; Run 'local tag lookup'
  if ($local) { throw "Tag $Tag already exists locally" }
  $remote = git -C $Repo ls-remote --tags $Canonical "refs/tags/$Tag"; Run 'ls-remote'
  if ($remote) { throw "Tag $Tag already exists on origin" }
  $package = git -C $Repo show ('{0}:web/package.json' -f $Sha); Run 'read package version'
  $ver = ($package | ConvertFrom-Json).version
  if ($ver -ne $Want) { throw "package.json at $Sha is $ver, expected $Want" }

  Write-Host "OK: $Tag -> $Sha (package.json $ver)"
  $freshTip = git -C $Repo ls-remote --exit-code $Canonical 'refs/heads/dev'; Run 'recheck remote dev'
  if (($freshTip -split '\s+')[0] -cne $Sha) { throw 'Canonical dev changed after review' }
  node .github/deployment.cjs gate $Tag $Sha fallback-tag; Run 'validate active release issue and live refs'
  git -C $Repo tag -a $Tag $Sha -m $Tag; Run 'tag'
  git -C $Repo -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Canonical "refs/tags/$Tag"; Run 'push tag'
  $peeled = git -C $Repo ls-remote --exit-code $Canonical "refs/tags/$Tag^{}"; Run 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the approved DEV SHA' }
  Write-Host "DONE: $Tag @ $Sha read back. Hintayin ang preview validation, ibigay ang run URL sa coordinator kapag green."
}
