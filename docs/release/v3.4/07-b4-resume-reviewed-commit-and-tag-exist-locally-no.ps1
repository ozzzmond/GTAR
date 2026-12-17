& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $true
  if (-not $PSCommandPath) { throw 'Run the complete numbered .ps1 file. Do not paste commands.' }
  . (Join-Path $PSScriptRoot 'fallback.ps1')
  if (-not $env:GTAR1_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR1_REPO_PATH)) { throw 'Configure the absolute GTAR1_REPO_PATH first' }
  Set-Location -LiteralPath $env:GTAR1_REPO_PATH -ErrorAction Stop

  $TargetRemote = 'https://github.com/ozzzmond/GTAR1.git'
  $G1Tag        = 'v1.0.X'
  $Release      = '<recorded release commit SHA>'
  $Tree         = '<recorded reviewed tree SHA>'
  $ExpectedMain = '<recorded parent = approved GTAR1 main SHA>'
  $ExpectedDemo = '<approved GTAR1 demo SHA>'
  foreach ($value in @($Release, $Tree, $ExpectedMain, $ExpectedDemo)) { if ($value -cnotmatch '^[0-9a-f]{40}$') { throw 'Fill in the recorded identities' } }
  if ($G1Tag -cnotmatch '^v1\.0\.(0|[1-9][0-9]*)$') { throw 'Invalid GTAR1 tag' }

  $actor = gh api user --jq '.login'; Assert-NativeSuccess 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must execute Phase B' }
  $head = git rev-parse HEAD; Assert-NativeSuccess 'read HEAD'
  $actualTree = git rev-parse 'HEAD^{tree}'; Assert-NativeSuccess 'read committed tree'
  $parent = git rev-parse 'HEAD^'; Assert-NativeSuccess 'read release parent'
  if ($head -cne $Release -or $actualTree -cne $Tree -or $parent -cne $ExpectedMain) { throw 'Local commit differs from the recorded release' }
  $tagCommit = git rev-parse --verify "refs/tags/$G1Tag^{commit}"; Assert-NativeSuccess 'read local tag'
  $tagType = git cat-file -t "refs/tags/$G1Tag"; Assert-NativeSuccess 'read local tag type'
  if ($tagCommit -cne $Release -or $tagType -cne 'tag') { throw 'Local tag is not the annotated tag on the release commit' }
  git diff --quiet; Assert-NativeSuccess 'verify unchanged tracked working tree'
  $lines = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag"); Assert-NativeSuccess 'read target refs'
  $refs = @{}
  foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
  if ($refs['refs/heads/main'] -cne $ExpectedMain -or $refs['refs/heads/demo'] -cne $ExpectedDemo -or $refs.ContainsKey("refs/tags/$G1Tag")) {
    throw 'Remote refs are not at the approved baseline with the tag absent. Record PARTIAL and reconcile; do not push.'
  }
  $source = Get-Content -Raw web/gtar1-release.json | ConvertFrom-Json
  Invoke-ReleaseGate $source.sourceTag $source.sourceSha publish $ExpectedMain $ExpectedDemo
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --atomic $TargetRemote "${Release}:refs/heads/main" "${Release}:refs/heads/demo" "refs/tags/$G1Tag"; Assert-NativeSuccess 'atomic push'
  $after = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag^{}"); Assert-NativeSuccess 'read back'
  $pub = @{}
  foreach ($line in $after) { $object, $ref = $line -split '\s+'; $pub[$ref] = $object }
  if ($pub['refs/heads/main'] -cne $Release -or $pub['refs/heads/demo'] -cne $Release -or $pub["refs/tags/$G1Tag^{}"] -cne $Release) { throw 'Published GTAR1 refs are unverified' }
  Write-Host "DONE: $G1Tag published and read back."
}
