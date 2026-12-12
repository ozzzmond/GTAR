if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $BaselineSha = '<full reviewed current origin/dev SHA>'
  if ($BaselineSha -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the approved exact DEV SHA' }
  $origin = git remote get-url origin; Run 'read origin'
  if ($origin -notin @('https://github.com/ozzzmond/GTAR', 'https://github.com/ozzzmond/GTAR.git', 'git@github.com:ozzzmond/GTAR.git')) {
    throw 'Unexpected GTAR origin'
  }
  $state = git status --porcelain --untracked-files=all; Run 'inspect checkout'
  if ($state) { throw 'Preserve local files and edits before synchronization' }
  git worktree list --porcelain; Run 'inspect worktrees'
  git status --short --ignored; Run 'show ignored local-only files'
  git stash list; Run 'inventory stashes'
  git fetch --no-tags --no-prune --no-prune-tags origin '+refs/heads/dev:refs/remotes/origin/dev'; Run 'refresh remote-tracking dev'
  $remote = git rev-parse --verify 'refs/remotes/origin/dev^{commit}'; Run 'read origin/dev'
  if ($remote -cne $BaselineSha) { throw 'DEV advanced or the approved SHA differs' }
  $dev = git rev-parse --verify 'refs/heads/dev^{commit}'; Run 'read local dev'
  git merge-base --is-ancestor $dev $remote; Run 'ensure dev can fast-forward without losing commits'
  if ((Read-Host 'Reviewed worktrees, stashes, local-only files and exact dev target? Type YES') -cne 'YES') { throw 'Stopped by owner' }
  git switch --no-overwrite-ignore dev; Run 'switch to dev'
  git merge --ff-only --no-overwrite-ignore $BaselineSha; Run 'fast-forward to reviewed dev SHA'
  $head = git rev-parse HEAD; Run 'read HEAD'
  if ($head -cne $BaselineSha) { throw 'Unexpected dev HEAD. Stop and reconcile.' }
  Write-Host "GTAR dev @ $head. Run npm ci in web before the next build."
}
