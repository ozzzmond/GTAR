& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $true
  if (-not $PSCommandPath) { throw 'Run the complete numbered .ps1 file. Do not paste commands.' }
  . (Join-Path $PSScriptRoot 'fallback.ps1')
  if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
  Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop

  $BaselineSha = '<full reviewed current origin/dev SHA>'
  if ($BaselineSha -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the approved exact DEV SHA' }
  $origin = git remote get-url origin; Assert-NativeSuccess 'read origin'
  if ($origin -notin @('https://github.com/ozzzmond/GTAR', 'https://github.com/ozzzmond/GTAR.git', 'git@github.com:ozzzmond/GTAR.git')) {
    throw 'Unexpected GTAR origin'
  }
  $state = git status --porcelain --untracked-files=all; Assert-NativeSuccess 'inspect checkout'
  if ($state) { throw 'Preserve local files and edits before synchronization' }
  git worktree list --porcelain; Assert-NativeSuccess 'inspect worktrees'
  git status --short --ignored; Assert-NativeSuccess 'show ignored local-only files'
  git stash list; Assert-NativeSuccess 'inventory stashes'
  git fetch --no-tags --no-prune --no-prune-tags origin '+refs/heads/dev:refs/remotes/origin/dev'; Assert-NativeSuccess 'refresh remote-tracking dev'
  $remote = git rev-parse --verify 'refs/remotes/origin/dev^{commit}'; Assert-NativeSuccess 'read origin/dev'
  if ($remote -cne $BaselineSha) { throw 'DEV advanced or the approved SHA differs' }
  $dev = git rev-parse --verify 'refs/heads/dev^{commit}'; Assert-NativeSuccess 'read local dev'
  git merge-base --is-ancestor $dev $remote; Assert-NativeSuccess 'ensure dev can fast-forward without losing commits'
  git switch --no-overwrite-ignore dev; Assert-NativeSuccess 'switch to dev'
  git merge --ff-only --no-overwrite-ignore $BaselineSha; Assert-NativeSuccess 'fast-forward to reviewed dev SHA'
  $head = git rev-parse HEAD; Assert-NativeSuccess 'read HEAD'
  if ($head -cne $BaselineSha) { throw 'Unexpected dev HEAD. Stop and reconcile.' }
  Write-Host "GTAR dev @ $head. Run npm ci in web before the next build."
}
