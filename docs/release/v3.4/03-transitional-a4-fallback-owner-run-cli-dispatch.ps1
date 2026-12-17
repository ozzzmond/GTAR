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
  $Mode = 'false'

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
  $tagRef = "refs/tags/$Tag"
  $tagObject = $byRef[$tagRef]
  $devCommit = $byRef["refs/tags/$Tag^{}"]
  if ($byRef['refs/heads/main'] -cne $ControllerSha -or $byRef['refs/heads/dev'] -cne $Sha -or
      $tagObject -cnotmatch '^[0-9a-f]{40}$' -or $devCommit -cne $Sha -or $byRef.ContainsKey("refs/tags/v$ProdVersion")) {
    throw 'Controller, DEV checkpoint or prospective PROD tag state changed. Review before dispatch.'
  }
  $DryRunId = '<verified dry-run ID>'
  if ($DryRunId -cnotmatch '^[1-9][0-9]*$') { throw 'Enter the verified Step A3 run ID' }
  $receipt = gh run view $DryRunId --repo $Repo --json databaseId,conclusion,event,headBranch,headSha,workflowName,createdAt,jobs
  Assert-NativeSuccess 'read verified dry run'
  $dry = $receipt | ConvertFrom-Json
  if ([string]$dry.databaseId -cne $DryRunId -or $dry.conclusion -cne 'success' -or $dry.event -cne 'workflow_dispatch' -or
      $dry.headBranch -cne 'main' -or $dry.headSha -cne $ControllerSha -or
      $dry.workflowName -cne 'GTAR Web PWA PROD Promotion') { throw 'Dry-run controller, workflow or outcome differs' }
  if (((Get-Date).ToUniversalTime() - ([datetime]$dry.createdAt).ToUniversalTime()).TotalHours -gt 24) { throw 'Dry run is older than 24 hours. Run a fresh dry run.' }
  # A real run skips nothing. A dry run must show validate, promote and verify skipped.
  foreach ($name in @('validate', 'promote', 'verify')) {
    $job = @($dry.jobs | Where-Object { $_.name -like "*$name*" })
    if (-not $job -or @($job | Where-Object { $_.conclusion -cne 'skipped' })) { throw "Run $DryRunId is not a dry run ($name was not skipped)" }
  }

  # headSha identifies the controller. The successful plan job emits the
  # candidate SHA and scoped Git ref snapshot as one timestamped JSON line.
  $jobs = @($dry.jobs | Where-Object { $_.name -ceq 'plan' })
  if ($jobs.Count -ne 1 -or $jobs[0].conclusion -cne 'success' -or
      [string]$jobs[0].databaseId -cnotmatch '^[1-9][0-9]*$') {
    throw "Expected one successful dry-run plan job in run $DryRunId."
  }
  $log = gh api "repos/$Repo/actions/jobs/$($jobs[0].databaseId)/logs"
  Assert-NativeSuccess 'read dry-run plan job log'
  $records = @(foreach ($line in $log) {
    if ($line -cmatch '^\S+Z\s+(\{"ready":.*\})\s*$') { $Matches[1] }
  })
  if ($records.Count -ne 1) { throw "Missing or ambiguous dry-run plan in run $DryRunId. Run A3 again." }
  try {
    $plan = $records[0] | ConvertFrom-Json
    $planned = $plan.refs | ConvertFrom-Json
  } catch { throw "Invalid dry-run plan in run $DryRunId. Run A3 again." }
  if ($plan.ready -isnot [bool] -or -not $plan.ready -or $plan.sha -cne $Sha -or
      $plan.main_sha -cne $ControllerSha -or $plan.prod_tag -cne "v$ProdVersion" -or
      $planned.'refs/heads/main' -cne $ControllerSha -or $planned.'refs/heads/dev' -cne $Sha -or
      $planned.PSObject.Properties.Name -cnotcontains $tagRef -or $planned.$tagRef -cne $tagObject) {
    throw "Dry-run plan $DryRunId does not match $Tag at $Sha and the reviewed controller. Run A3 again."
  }

  $actor = gh api user --jq '.login'; Assert-NativeSuccess 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must dispatch Phase A' }

  # CI and readiness may take time. Check both the annotated object and its
  # peeled commit before the gate and immediately before dispatch.
  function Assert-PromotionRefs {
    $fresh = @(git ls-remote "https://github.com/$Repo.git" 'refs/heads/main' 'refs/heads/dev' "refs/tags/v$ProdVersion" $tagRef "refs/tags/$Tag^{}")
    Assert-NativeSuccess 'recheck canonical release refs'
    $freshRef = @{}
    foreach ($line in $fresh) { $object, $ref = $line -split '\s+'; $freshRef[$ref] = $object }
    if ($freshRef['refs/heads/main'] -cne $ControllerSha -or $freshRef['refs/heads/dev'] -cne $Sha -or
        $freshRef[$tagRef] -cne $tagObject -or $freshRef["refs/tags/$Tag^{}"] -cne $Sha -or
        $freshRef.ContainsKey("refs/tags/v$ProdVersion")) { throw 'Refs changed after review. Nothing was dispatched.' }
  }
  Assert-PromotionRefs
  Invoke-ReleaseGate $Tag $Sha promote
  Assert-PromotionRefs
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
  $started = gh run view $dispatch.workflow_run_id --repo $Repo --json headSha
  Assert-NativeSuccess 'read dispatched run controller'
  $started = $started | ConvertFrom-Json
  if ($started.headSha -cne $ControllerSha) {
    throw "Run $($dispatch.workflow_run_id) controller is $($started.headSha), not the reviewed $ControllerSha. Cancel it in GitHub Actions and reconcile."
  }
  [pscustomobject]@{
    Workflow = 'release.yml'
    Controller = 'main'
    ExpectedControllerSha = $ControllerSha
    RunControllerSha = $started.headSha
    ProdVersion = $ProdVersion
    ProdTagState = 'EXPECTED_ABSENT'
    RunId = $dispatch.workflow_run_id
    Url = $dispatch.html_url
    DevTag = $Tag
    ExpectedSha = $Sha
    DryRun = $Mode
    VerifiedDryRunId = $DryRunId
    DispatchActor = $actor
  } | Format-List
  Write-Host "Inspect with: gh run view $($dispatch.workflow_run_id) --repo $Repo"
  Write-Host "Record owner dispatch and verify the exact run, checks and PROD identity: $Tag / $Sha / $ProdVersion."
}
