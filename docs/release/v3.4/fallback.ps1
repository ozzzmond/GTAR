# Dot-source only from a numbered script. Keep the edited copies outside the checkout.
function Assert-NativeSuccess($Label) {
  if ($LASTEXITCODE -ne 0) { throw "FAILED: $Label (exit $LASTEXITCODE). Stop and reconcile before retrying." }
}

function Invoke-ReleaseGate {
  $source = $env:GTAR_REPO_PATH
  if (-not $source -or -not [IO.Path]::IsPathRooted($source)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
  $relative = '.github/deployment.cjs'
  $controller = Join-Path $source $relative
  if (-not (Test-Path -LiteralPath $controller -PathType Leaf)) {
    throw "Missing controller at $controller. Sync a clean GTAR dev checkout first."
  }
  $root = git -C $source rev-parse --show-toplevel
  Assert-NativeSuccess 'read GTAR root'
  if ([IO.Path]::GetFullPath($root) -ne [IO.Path]::GetFullPath($source)) { throw 'Use the GTAR checkout root' }
  $origin = git -C $source remote get-url origin
  Assert-NativeSuccess 'read GTAR origin'
  $canonical = 'https://github.com/ozzzmond/GTAR.git'
  if ($origin -cnotin @($canonical, 'https://github.com/ozzzmond/GTAR', 'git@github.com:ozzzmond/GTAR.git')) {
    throw 'Unexpected GTAR controller origin'
  }
  $dev = git -C $source ls-remote --exit-code $canonical 'refs/heads/dev'
  Assert-NativeSuccess 'read canonical dev'
  $head = git -C $source rev-parse --verify 'HEAD^{commit}'
  Assert-NativeSuccess 'read local GTAR HEAD'
  if ($head -cnotmatch '^[a-f0-9]{40}$' -or $head -cne ($dev -split '\s+')[0]) {
    throw "Stale GTAR controller checkout at $head. Sync to canonical dev and rerun the whole file."
  }
  $changes = git -C $source status --porcelain --untracked-files=all
  Assert-NativeSuccess 'inspect GTAR controller checkout'
  $expected = git -C $source rev-parse --verify "${head}:$relative"
  Assert-NativeSuccess 'read tracked controller blob'
  $actual = git -C $source hash-object "--path=$relative" -- $relative
  Assert-NativeSuccess 'hash local controller'
  if ($changes -or $expected -cnotmatch '^[a-f0-9]{40}$' -or $actual -cne $expected) {
    throw 'Dirty GTAR checkout or modified controller. Preserve edits and use a clean canonical dev checkout.'
  }
  # Publication checks must retain the caller's GTAR1 working directory.
  $evidence = @(node $controller gate @args)
  Assert-NativeSuccess 'deployment controller gate'
  $required = "GATE_OK $($args[2]) $($args[0]) $($args[1])"
  if ($evidence.Count -ne 1 -or $evidence[0] -cne $required) {
    throw "Missing or conflicting gate evidence. Check the installed controller and reconcile before retrying."
  }
  Write-Host $required
}
