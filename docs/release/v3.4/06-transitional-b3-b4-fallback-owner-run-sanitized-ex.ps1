& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $true
  if (-not $PSCommandPath) { throw 'Run the complete numbered .ps1 file. Do not paste commands.' }
  . (Join-Path $PSScriptRoot 'fallback.ps1')
  if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
  Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop

  $SrcTag             = 'v1.2.X'
  $ExpectedProdSha    = '<full 40-char verified PROD SHA>'
  $ExporterExcludesClaude = $false
  $ExpectedMain = '<approved current GTAR1 main SHA>'
  $ExpectedDemo = '<approved current GTAR1 demo SHA>'
  $SourceRemote = 'https://github.com/ozzzmond/GTAR.git'
  $TargetRemote = 'https://github.com/ozzzmond/GTAR1.git'
  $GtarRepo = $env:GTAR_REPO_PATH
  $G1Repo   = $env:GTAR1_REPO_PATH
  $Work     = $env:GTAR_RELEASE_WORK_PATH
  $Root     = $env:GTAR_RELEASE_ROOT

  if ($SrcTag -cnotmatch '^v1\.2\.(0|[1-9][0-9]*)$') { throw 'Invalid GTAR PROD tag' }
  if ($ExpectedProdSha -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the verified full lowercase PROD SHA' }
  foreach ($value in @($ExpectedMain, $ExpectedDemo)) {
    if ($value -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the approved exact target SHAs' }
  }
  $N      = ($SrcTag -split '\.')[2]
  $G1Tag  = "v1.0.$N"
  $ProdId = '9ff3bb06-9960-498b-aece-75bc0c400188'
  $DevId  = '50518af6-f7f7-4e6d-b618-b6ec8ff04367'


  # Refuse aliases and reparse points in configured paths or their existing ancestors.
  foreach ($p in @($Root, $GtarRepo, $G1Repo, $Work)) {
    if (-not $p -or -not [IO.Path]::IsPathRooted($p) -or [IO.Path]::GetFullPath($p) -ne $p) {
      throw 'Configure normalized absolute paths without trailing separators'
    }
    for ($parent = $p; $parent; $parent = [IO.Path]::GetDirectoryName($parent)) {
      if (Test-Path -LiteralPath $parent) {
        $item = Get-Item -LiteralPath $parent -Force
        if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
          throw "Unexpected export path: $parent"
        }
      }
    }
  }
  if ([IO.Path]::GetDirectoryName($Work) -ne $Root -or [IO.Path]::GetDirectoryName($G1Repo) -ne $Root -or
      $Work -eq $G1Repo -or (Test-Path -LiteralPath $Work)) {
    throw 'Use a new scratch directory and a separate disposable GTAR1 clone directly under the release root'
  }
  $separator = [IO.Path]::DirectorySeparatorChar
  if ($GtarRepo -eq $G1Repo -or $GtarRepo.StartsWith("$G1Repo$separator", [StringComparison]::OrdinalIgnoreCase) -or
      $G1Repo.StartsWith("$GtarRepo$separator", [StringComparison]::OrdinalIgnoreCase) -or
      $Work.StartsWith("$GtarRepo$separator", [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep the source repository separate from the destination clone and scratch directory'
  }

  foreach ($pair in @(@{ Path = $GtarRepo; Name = 'GTAR' }, @{ Path = $G1Repo; Name = 'GTAR1' })) {
    $origin = git -C $pair.Path remote get-url origin; Assert-NativeSuccess 'verify fetch origin'
    $repo = "ozzzmond/$($pair.Name)"
    if ($origin -notin @("https://github.com/$repo", "https://github.com/$repo.git", "git@github.com:$repo.git")) {
      throw "Unexpected origin: $($pair.Path)"
    }
  }
  $actor = gh api user --jq '.login'; Assert-NativeSuccess 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must execute Phase B' }

  $releaseAuth = 'ozzzmond:phase-b-release:{0}:{1}' -f $SrcTag, $ExpectedProdSha

  function Get-RemoteCommit($remote, $tag) {
    $lines = @(git ls-remote $remote "refs/tags/$tag" "refs/tags/$tag^{}")
    Assert-NativeSuccess "read tag $tag"
    $refs = @{}
    foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
    if (-not $refs.ContainsKey("refs/tags/$tag")) { throw "Tag is absent: $tag" }
    if ($refs.ContainsKey("refs/tags/$tag^{}")) { return $refs["refs/tags/$tag^{}"] }
    return $refs["refs/tags/$tag"]
  }

  function Assert-ReleaseRefs {
    if ((Get-RemoteCommit $SourceRemote $SrcTag) -cne $ExpectedProdSha) { throw 'Stable source tag changed or differs' }
    $lines = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag")
    Assert-NativeSuccess 'read target refs'
    $refs = @{}
    foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
    if ($refs['refs/heads/main'] -cne $ExpectedMain -or $refs['refs/heads/demo'] -cne $ExpectedDemo -or
        $refs.ContainsKey("refs/tags/$G1Tag")) { throw 'Target refs changed or the GTAR1 tag exists' }
  }
  Assert-ReleaseRefs
  git -C $GtarRepo fetch origin --tags; Assert-NativeSuccess 'fetch GTAR'
  $sha = git -C $GtarRepo rev-parse --verify "refs/tags/$SrcTag^{commit}"; Assert-NativeSuccess 'resolve local stable PROD tag'
  if ($sha -cne $ExpectedProdSha) {
    throw "Verified PROD SHA mismatch for $SrcTag"
  }

  git -C $G1Repo fetch origin --tags; Assert-NativeSuccess 'fetch GTAR1'
  $localTag = git -C $G1Repo tag -l $G1Tag; Assert-NativeSuccess 'look up local GTAR1 tag'
  $remoteTag = git -C $G1Repo ls-remote origin "refs/tags/$G1Tag"; Assert-NativeSuccess 'look up remote GTAR1 tag'
  if ($localTag -or $remoteTag) { throw "GTAR1 tag already exists: $G1Tag" }
  $targetTop = git -C $G1Repo rev-parse --show-toplevel; Assert-NativeSuccess 'read GTAR1 checkout root'
  if ([IO.Path]::GetFullPath($targetTop) -ne $G1Repo) { throw 'GTAR1 destination must be the checkout root' }
  if (-not (Test-Path -LiteralPath (Join-Path $G1Repo '.git') -PathType Container)) { throw 'Use a standalone disposable clone' }
  $dirty = git -C $G1Repo status --porcelain --untracked-files=all --ignored; Assert-NativeSuccess 'GTAR1 status including ignored files'
  if ($dirty) { throw 'Use a clean disposable GTAR1 clone without tracked edits, untracked or ignored files' }
  git -C $G1Repo checkout main; Assert-NativeSuccess 'checkout main'
  git -C $G1Repo merge --ff-only origin/main; Assert-NativeSuccess 'fast-forward local main'
  $main = git -C $G1Repo rev-parse HEAD; Assert-NativeSuccess 'read GTAR1 main'
  $remoteMain = git -C $G1Repo rev-parse origin/main; Assert-NativeSuccess 'read GTAR1 origin/main'
  if ($main -cne $remoteMain -or $main -cne $ExpectedMain) { throw 'Local GTAR1 main does not match the approved remote main' }

  $rel  = Get-Content -LiteralPath "$G1Repo\web\gtar1-release.json" -Raw | ConvertFrom-Json
  $prev = $rel.sourceTag
  if ($prev -cnotmatch '^v1\.2\.(0|[1-9][0-9]*)$') { throw 'Invalid previous PROD source tag in GTAR1 release metadata' }
  $prevPatch = [long](($prev -split '\.')[2])
  if ([long]$N -le $prevPatch) { throw "Target $G1Tag must be newer than current GTAR1 patch $prevPatch" }
  $latest = @(git -C $G1Repo tag -l 'v1.0.*'); Assert-NativeSuccess 'list GTAR1 release tags'
  foreach ($tag in $latest) {
    if ($tag -cmatch '^v1\.0\.(0|[1-9][0-9]*)$' -and [long]$Matches[1] -ge [long]$N) {
      throw "Target $G1Tag must be newer than $tag"
    }
  }
  $demo = git -C $G1Repo ls-remote --exit-code origin 'refs/heads/demo'; Assert-NativeSuccess 'read remote demo'
  $demoSha = ($demo -split '\s+')[0]
  if ($demoSha -cne $ExpectedDemo) { throw 'GTAR1 demo differs from the approved baseline' }
  git -C $G1Repo merge-base --is-ancestor $demoSha $main; Assert-NativeSuccess 'demo must fast-forward from GTAR1 main'
  $prevSha = $rel.sourceSha
  if ($prevSha -cnotmatch '^[0-9a-f]{40}$' -or (Get-RemoteCommit $SourceRemote $prev) -cne $prevSha) {
    throw 'Previous GTAR1 source SHA and PROD tag do not agree'
  }
  git -C $GtarRepo merge-base --is-ancestor $prevSha $sha; Assert-NativeSuccess 'verify previous source ancestry'
  git -C $G1Repo rev-parse --verify HEAD; Assert-NativeSuccess 'verify destination checkout'
  Push-Location -LiteralPath $G1Repo
  try {
    Invoke-ReleaseGate $SrcTag $sha publish $ExpectedMain $ExpectedDemo
  } finally { Pop-Location }
  if (Test-Path -LiteralPath $Work) { throw 'Scratch path now exists. Preserve it and select a fresh path.' }
  New-Item -ItemType Directory -Path $Work | Out-Null
  git -C $GtarRepo worktree add --detach "$Work\src" $sha; Assert-NativeSuccess 'worktree'
  $exportHead = git -C "$Work\src" rev-parse HEAD; Assert-NativeSuccess 'verify worktree HEAD'
  if ($exportHead -ne $ExpectedProdSha) { throw 'Export worktree does not match verified PROD' }
  Write-Host "Source $SrcTag @ $sha"

  node "$Work\src\web\scripts\gtar1-export.cjs" --repo "$Work\src" --source-tag $SrcTag --expected-sha $ExpectedProdSha
  Assert-NativeSuccess 'export dry run'
  node "$Work\src\web\scripts\gtar1-export.cjs" --repo "$Work\src" --source-tag $SrcTag `
    --expected-sha $ExpectedProdSha --release-auth $releaseAuth --out "$Work\snap" --d1-prod-id $ProdId --d1-dev-id $DevId
  Assert-NativeSuccess 'write authorized snapshot'

  $entries = @(Get-ChildItem -LiteralPath $G1Repo -Force | Where-Object {
    $_.Name -notin @('.git','README.md','LICENSE','LICENSE.md')
  })
  foreach ($entry in $entries) {
    if ([IO.Path]::GetDirectoryName($entry.FullName) -ne $G1Repo) { throw "Unexpected export entry: $($entry.FullName)" }
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected reparse point: $($entry.FullName)" }
  }
  $reparse = Get-ChildItem -LiteralPath $G1Repo -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1
  if ($reparse) { throw "Unexpected reparse point within destination: $($reparse.FullName)" }
  foreach ($entry in $entries) { Remove-Item -LiteralPath $entry.FullName -Recurse -Force }
  Get-ChildItem -LiteralPath "$Work\snap" -Force | ForEach-Object {
    if ($_.Name -notin @('.git','README.md','LICENSE','LICENSE.md')) {
      Copy-Item -LiteralPath $_.FullName -Destination $G1Repo -Recurse -Force
    }
  }
  git -C $G1Repo checkout origin/main -- AGENTS.md CLAUDE.md CONTRIBUTING.md SECURITY.md .github/ISSUE_TEMPLATE .github/pull_request_template.md .github/workflows/ci.yml web/README.md web/tests/README.md web/tests/tiers.json web/tests/chordPro.test.cjs web/tests/jsonBackup.test.cjs web/tests/library.test.cjs web/tests/runner.test.cjs web/tests/helpers/load-typescript.cjs web/scripts/run-tests.cjs; Assert-NativeSuccess 'restore GTAR1-owned files'
  git -C $G1Repo diff $ExpectedMain -- web/src/main.tsx web/vite.config.ts
  Assert-NativeSuccess 'review exported entry and Vite changes against GTAR1 main'
  if (Test-Path -LiteralPath "$G1Repo\.claude") {
    if ($ExporterExcludesClaude) { throw 'Tagged exporter unexpectedly included .claude/' }
    Remove-Item -LiteralPath "$G1Repo\.claude" -Recurse -Force
    Write-Host 'Inalis ang .claude/ sa snapshot'
  }
  if (Test-Path -LiteralPath "$G1Repo\.claude") { throw '.claude/ must be absent from the snapshot' }
  $exportRelease = Get-Content -LiteralPath "$G1Repo\web\gtar1-release.json" -Raw | ConvertFrom-Json
  if ($exportRelease.sourceTag -cne $SrcTag -or $exportRelease.sourceSha -cne $sha -or $exportRelease.version -cne "1.0.$N") {
    throw 'Sanitized snapshot metadata does not match the approved source and target'
  }
  git -C $G1Repo add -A; Assert-NativeSuccess 'git add'
  $status = git -C $G1Repo status --porcelain --ignored; Assert-NativeSuccess 'ignored files after staging'
  $ignoredAfterAdd = @($status | Where-Object { $_ -match '^!!' })
  if ($ignoredAfterAdd) { $ignoredAfterAdd; throw 'Exported files are ignored by .gitignore and would be built but not committed. Reconcile with the owner.' }
  $reviewedTree = git -C $G1Repo write-tree; Assert-NativeSuccess 'record staged snapshot tree'
  Write-Host "Snapshot tree for build and parity evidence: $reviewedTree"
  $stat = git -C $G1Repo diff --cached --stat; Assert-NativeSuccess 'snapshot stat'
  $stat | Select-Object -Last 8
  $changes = @(git -C $G1Repo diff --cached --no-renames --name-status); Assert-NativeSuccess 'snapshot changes'
  $del = @($changes | Where-Object { $_ -match '^D\s' })
  if ($del) { $del; throw 'May deleted file. Stop and review; restore GTAR1-owned files.' }
  Write-Host '--- BAGONG file (A) na papasok sa public repo, suriin:'
  $changes | Where-Object { $_ -match '^A\s' }

  $previousPagesBranch = $env:CF_PAGES_BRANCH
  Push-Location -LiteralPath "$G1Repo\web"
  try {
    npm ci; Assert-NativeSuccess 'npm ci'
    npm run lint; Assert-NativeSuccess 'lint'
    $onWindows = $env:OS -eq 'Windows_NT'
    $files = Get-ChildItem tests -Filter *.test.cjs | Where-Object { -not $onWindows -or $_.Name -ne 'runner.test.cjs' } | ForEach-Object { 'tests/' + $_.Name }
    if (-not $files) { throw 'No local test files found' }
    Write-Host ('Local tests: ' + ($files -join ', '))
    if ($onWindows) { Write-Host 'SKIPPED: runner.test.cjs (local Windows; Linux CI coverage required)' }
    node --test @files; Assert-NativeSuccess 'local GTAR1 tests'
    $env:CF_PAGES_BRANCH = 'main'
    npm run build; Assert-NativeSuccess 'build main'
    $env:CF_PAGES_BRANCH = 'demo'
    npm run build; Assert-NativeSuccess 'build demo'
  } finally {
    $env:CF_PAGES_BRANCH = $previousPagesBranch
    Pop-Location
  }

  Write-Host "D1 gate PASS | snapshot $reviewedTree"
  Assert-ReleaseRefs
  $head = git -C $G1Repo rev-parse HEAD; Assert-NativeSuccess 'verify target HEAD before commit'
  $branch = git -C $G1Repo symbolic-ref --short HEAD; Assert-NativeSuccess 'verify target branch before commit'
  $tree = git -C $G1Repo write-tree; Assert-NativeSuccess 'verify staged tree before commit'
  git -C $G1Repo diff --quiet; Assert-NativeSuccess 'verify unchanged tracked working tree'
  $newLocalTag = git -C $G1Repo tag -l $G1Tag; Assert-NativeSuccess 'verify local tag remains absent'
  if ($head -cne $main -or $branch -cne 'main' -or $tree -cne $reviewedTree -or $newLocalTag) {
    throw 'Branch, staged snapshot or tag changed after review'
  }
  $msg = "GTAR1 $G1Tag = GTAR PROD $SrcTag @ $sha"
  git -C $G1Repo commit -m $msg; Assert-NativeSuccess 'commit snapshot'
  $release = git -C $G1Repo rev-parse HEAD; Assert-NativeSuccess 'read release commit'
  Write-Host "RECORD IN THE PHASE B ISSUE BEFORE PUSH: release commit $release | tree $reviewedTree | parent $main | tag $G1Tag"
  Write-Host "Disposable clone: $G1Repo (keep it until publication is reconciled)"
  $actualTree = git -C $G1Repo rev-parse 'HEAD^{tree}'; Assert-NativeSuccess 'verify committed snapshot tree'
  $parent = git -C $G1Repo rev-parse 'HEAD^'; Assert-NativeSuccess 'verify release parent'
  if ($actualTree -cne $reviewedTree -or $parent -cne $main) { throw 'Commit differs from approved snapshot or parent' }
  git -C $G1Repo tag -a $G1Tag $release -m $msg; Assert-NativeSuccess 'tag the exact GTAR1 commit'
  Assert-ReleaseRefs
  Push-Location -LiteralPath $G1Repo
  try {
    Invoke-ReleaseGate $SrcTag $sha publish $ExpectedMain $ExpectedDemo
  } finally { Pop-Location }
  git -C $G1Repo -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --atomic $TargetRemote "${release}:refs/heads/main" "${release}:refs/heads/demo" "refs/tags/$G1Tag"
  Assert-NativeSuccess 'atomic push of GTAR1 main, demo and tag'
  $published = @(git -C $G1Repo ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo')
  Assert-NativeSuccess 'read back GTAR1 branches'
  $publishedRefs = @{}
  foreach ($line in $published) { $object, $ref = $line -split '\s+'; $publishedRefs[$ref] = $object }
  if ($publishedRefs['refs/heads/main'] -cne $release -or $publishedRefs['refs/heads/demo'] -cne $release -or
      (Get-RemoteCommit $TargetRemote $G1Tag) -cne $release) { throw 'Published GTAR1 refs are unverified' }

  Write-Host "DONE: $G1Tag published and read back."
  git -C $GtarRepo worktree remove -- "$Work\src"; Assert-NativeSuccess 'remove export worktree (publication already complete if this fails)'
  Write-Host "Worktree removed. Continue to B5 after both Cloudflare Pages builds."
}
