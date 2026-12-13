if (-not $env:GTAR1_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR1_REPO_PATH)) { throw 'Configure the absolute GTAR1_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR1_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $TargetRemote = 'https://github.com/ozzzmond/GTAR1.git'
  $G1Tag        = 'v1.0.X'
  $Release      = '<recorded release commit SHA>'
  $Tree         = '<recorded reviewed tree SHA>'
  $ExpectedMain = '<recorded parent = approved GTAR1 main SHA>'
  $ExpectedDemo = '<approved GTAR1 demo SHA>'
  foreach ($value in @($Release, $Tree, $ExpectedMain, $ExpectedDemo)) { if ($value -cnotmatch '^[0-9a-f]{40}$') { throw 'Fill in the recorded identities' } }
  if ($G1Tag -cnotmatch '^v1\.0\.(0|[1-9][0-9]*)$') { throw 'Invalid GTAR1 tag' }

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must execute Phase B' }
  $head = git rev-parse HEAD; Run 'read HEAD'
  if ($head -cne $Release -or (git rev-parse 'HEAD^{tree}') -cne $Tree -or (git rev-parse 'HEAD^') -cne $ExpectedMain) { throw 'Local commit differs from the recorded release' }
  $tagCommit = git rev-parse --verify "refs/tags/$G1Tag^{commit}"; Run 'read local tag'
  if ($tagCommit -cne $Release -or (git cat-file -t "refs/tags/$G1Tag") -cne 'tag') { throw 'Local tag is not the annotated tag on the release commit' }
  git diff --quiet; Run 'verify unchanged tracked working tree'
  $lines = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag"); Run 'read target refs'
  $refs = @{}
  foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
  if ($refs['refs/heads/main'] -cne $ExpectedMain -or $refs['refs/heads/demo'] -cne $ExpectedDemo -or $refs.ContainsKey("refs/tags/$G1Tag")) {
    throw 'Remote refs are not at the approved baseline with the tag absent. Record PARTIAL and reconcile; do not push.'
  }
  $source = Get-Content -Raw web/gtar1-release.json | ConvertFrom-Json
  node "$env:GTAR_REPO_PATH/.github/deployment.cjs" gate $source.sourceTag $source.sourceSha publish $ExpectedMain $ExpectedDemo; Run 'fresh Phase B technical gates'
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --atomic $TargetRemote "${Release}:refs/heads/main" "${Release}:refs/heads/demo" "refs/tags/$G1Tag"; Run 'atomic push'
  $after = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag^{}"); Run 'read back'
  $pub = @{}
  foreach ($line in $after) { $object, $ref = $line -split '\s+'; $pub[$ref] = $object }
  if ($pub['refs/heads/main'] -cne $Release -or $pub['refs/heads/demo'] -cne $Release -or $pub["refs/tags/$G1Tag^{}"] -cne $Release) { throw 'Published GTAR1 refs are unverified' }
  Write-Host "DONE: $G1Tag published and read back."
}
