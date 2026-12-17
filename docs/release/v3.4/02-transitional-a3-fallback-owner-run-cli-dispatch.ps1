& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $true
  if (-not $PSCommandPath) { throw 'Run the complete numbered .ps1 file. Do not paste commands.' }
  . (Join-Path $PSScriptRoot 'fallback.ps1')
  if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
  Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop

  $Repo = 'ozzzmond/GTAR'
  $Tag = 'v1.1.X-dev.1'
  $Sha = '<full 40-char dev SHA>'
  $Mode = 'true'

  $ControllerSha = '<full reviewed current main controller SHA>'
  $ProdVersion = '1.2.X'
  if ($Tag -cnotmatch '^v1\.1\.(0|[1-9][0-9]*)-dev\.([1-9][0-9]*)$') { throw 'Invalid DEV release tag' }
  $patch = [long]$Matches[1] + [long]$Matches[2]
  if ($ProdVersion -cne "1.2.$patch" -or $ControllerSha -cnotmatch '^[0-9a-f]{40}$') {
    throw 'Use the approved exact current controller SHA and mapped PROD runtime version'
  }
  if ($Sha -cnotmatch '^[0-9a-f]{40}$') { throw 'Use the approved full lowercase DEV SHA' }
  $refs = @(git ls-remote "https://github.com/$Repo.git" 'refs/heads/main' 'refs/heads/dev' "refs/tags/v$ProdVersion" "refs/tags/$Tag" "refs/tags/$Tag^{}")
  Assert-NativeSuccess 'read canonical release refs'
  $byRef = @{}
  foreach ($line in $refs) { $object, $ref = $line -split '\s+'; $byRef[$ref] = $object }
  $devCommit = $byRef["refs/tags/$Tag^{}"]
  if ($byRef['refs/heads/main'] -cne $ControllerSha -or $byRef['refs/heads/dev'] -cne $Sha -or
      $devCommit -cne $Sha -or $byRef.ContainsKey("refs/tags/v$ProdVersion")) {
    throw 'Controller, DEV checkpoint or prospective PROD tag state changed. Review before dispatch.'
  }

  $actor = gh api user --jq '.login'; Assert-NativeSuccess 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must dispatch Phase A' }

  Invoke-ReleaseGate $Tag $Sha dispatch
  $body = @{
    ref = 'main'
    inputs = @{ dev_tag = $Tag; expected_sha = $Sha; dry_run = $Mode }
  } | ConvertTo-Json -Depth 3 -Compress
  $response = $body | gh api --method POST "repos/$Repo/actions/workflows/release.yml/dispatches" `
    -H 'X-GitHub-Api-Version: 2026-03-10' --input -
  Assert-NativeSuccess 'dispatch release.yml'
  $dispatch = $response | ConvertFrom-Json
  if (-not $dispatch.workflow_run_id -or -not $dispatch.html_url) {
    throw 'No exact run ID returned. Reconcile in GitHub Actions before any further dispatch.'
  }
  [pscustomobject]@{
    Workflow = 'release.yml'
    Controller = 'main'
    ExpectedControllerSha = $ControllerSha
    ProdVersion = $ProdVersion
    ProdTagState = 'EXPECTED_ABSENT'
    RunId = $dispatch.workflow_run_id
    Url = $dispatch.html_url
    DevTag = $Tag
    ExpectedSha = $Sha
    DryRun = $Mode
  } | Format-List
  Write-Host "Inspect with: gh run view $($dispatch.workflow_run_id) --repo $Repo"
}
