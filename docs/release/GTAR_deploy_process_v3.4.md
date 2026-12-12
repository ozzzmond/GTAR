# GTAR Deployment Process V3.4

This edition supersedes V3.3, V3.2 and earlier deployment runbooks, including the standalone GTAR1 export procedure. The V3.2 source identifies `claude/GTAR_deploy_process.md` as the canonical runbook path. This revision is a standalone handoff. Check the repository's current documentation before adopting it at that path.


## V3.4 changes (supersedes the approval model of V3.3.1)

Draft for owner review (GTAR #779). The current release keeps V3.3.1 until the owner adopts V3.4.

V3.4 has no approval gates in Phase A or Phase B. Removed: the owner-authored `PHASE_B_GO` issue comment and its parser, every typed `YES` prompt in the scripts (A2 tag, A4 dispatch, B0 stable tag and resume, B3 D1/entry/build parity, B4 publication and resume), and the D1 receipt URL input. Wherever the text below mentions owner approval, a `YES` answer, an owner GO or a D1 receipt, read it as superseded by this section.

Kept as fail-closed technical checks: exact expected SHA and tag absence with re-reads immediately before every write, green CI and validation, dry run younger than 24 hours with matching plan, live `release.json` identity, GTAR1 baseline SHAs, ancestry, sanitized export checks, build and parity checks, atomic push with read-back, and the GitHub CLI actor check.

D1 gate is now automatic: no migration file change in the cumulative source range passes. Any migration file in range stops the script; handle D1 as a separate task and rerun.

Trade-off: the `PHASE_B_GO` comment and the typed `YES` were the only recorded owner approval for PROD and GTAR1 publication. V3.4 keeps who and what in the audit trail (workflow run, tag, issue summary comment) but not an explicit approval. Running a script or dispatching a workflow is now the approval. Phase C prompts are unchanged.


| Phase | Outcome | Execution and owner gate |
| --- | --- | --- |
| A · A0–A6 | Exact DEV checkpoint deployed to GTAR PROD as an untagged public release candidate (RC). Next tagless DEV baseline merged. | Browser/cloud target. Owner controls QA, Ready for Review, merge, tagging, PROD dispatch and closure. |
| Field QA | Owner tests the exact PROD deployment for as long as needed. | Independent owner decision. Rejected RCs stay untagged. |
| B · B0–B5 | Owner-approved stable GTAR PROD identity tagged and published to GTAR1 Production and Demo. | Browser/cloud target. Owner starts Phase B after field QA, triggers the stable tag and authorizes final publication. |
| C · C0–C5 | Remote branch maintenance and optional local synchronization and cleanup. | Independent and optional. Remote work can proceed without a local workstation. |

GitHub is authoritative for committed code, refs, checks and issues. Cloudflare is authoritative for active deployments and settings. Verify the account and project. GTAR and GTAR1 use separate Cloudflare accounts. GTAR DEV feeds GTAR PROD and the sanitized GTAR1 export in one direction.

The owner makes final QA, Ready for Review, merge, tagging, deployment, cleanup and closure decisions. The coordinator records identities, evidence and handoffs. Coding agents read root and applicable nested `AGENTS.md` in each repository before working and open draft PRs only. The current team uses ChatGPT for primary coordination, Claude for implementation and optionally OpenCode with a pay-as-you-go model for backup. Any equivalent coding agent can serve these roles. No provider, paid plan or operating system is required. AGY/Manager is on hiatus and its existing configuration can stay.

Run one release operation at a time for the affected refs and deployments. A fresh session needs this runbook, the phase issue and linked receipts, the approved exact identities, and access to GitHub and Cloudflare evidence. Use full lowercase 40-character SHAs for decisions and exact deployment IDs, with URLs and timestamps. Keep credentials and private evidence out of issues, transcripts and public exports. A stopped script or uncertain response requires read-back before retry. Owner credentials remain in an owner-controlled session. Agent proxies have returned HTTP 403 on protected writes.

## Rollout status checked on 2026-12-11 (Asia/Manila)

| Component | Evidence and operating rule |
| --- | --- |
| Cloud DEV and stable PROD tagging | Issue #759 was open. PR #760 merged to `dev` at `f39a7d9f1263c9503908f0eb73177a0c089cc612`. The workflow file now exists on both `main` and `dev`. This establishes rollout to `main`. Runtime evidence for cloud dry runs, protected tag writes, read-back and tag-triggered DEV preview dispatch still needs confirmation. The checked release receipts use owner-run fallback tagging. Keep the fallback until the corresponding cloud path is validated. The workflow has no actor filter and cannot verify a Cloudflare deployment ID. A proposed `github.actor` gate or environment approval for the stable path is tracked separately and is not part of this runbook revision. [Issue #759](https://github.com/ozzzmond/GTAR/issues/759) · [PR #760](https://github.com/ozzzmond/GTAR/pull/760) · [Workflow on main](https://github.com/ozzzmond/GTAR/blob/main/.github/workflows/release-tag.yml) |
| Cloud GTAR PROD promotion | `release.yml` is present on `main`. Phase A #758 records dry-run readiness and successful PROD 1.2.17 promotion at `d53a8bf94744f9c97bad5336b7ea5d81c8577127`, initially untagged. Revalidate the current controller, settings and candidate per run. [Phase A #758](https://github.com/ozzzmond/GTAR/issues/758) · [Dry-run receipt](https://github.com/ozzzmond/GTAR/issues/758#issuecomment-7613371546) · [Promotion receipt](https://github.com/ozzzmond/GTAR/issues/758#issuecomment-7613723707) |
| Stable publication and authorization | V3.4: no owner comment or typed approval. The exporter on `main` may still require its release authorization declaration for snapshot writes; the script supplies it. Technical gates only. |

For a first cloud tag validation, the owner starts with `dry_run=true` on an eligible untagged checkpoint or approved PROD identity. A successful dry run covers the read checks only. Verify the write, peeled tag and, for DEV, same-SHA preview separately on a real approved release. Use existing run evidence if available. A historical tag collision is a stop, not a test target.

## Issue tracking

Use one Phase A issue per candidate in `ozzzmond/GTAR`. Open a Phase B issue only at B0, after field QA and the owner's explicit GO. Use `ozzzmond/GTAR` or `ozzzmond/GTAR1` as the owner directs. Add reciprocal links when Phase B exists and reuse the matching issue on retries. Read back every created issue and reconcile uncertain creation before another attempt. Record exact version, source DEV tag, full SHAs, deployment ID and URLs, evidence, owner decisions and timestamps. Complete and close Phase A independently of the stability decision. Read-only checks can be performed on demand. They confer no release authorization.

## Transitional script setup

The complete PowerShell blocks are fallback procedures for an owner-controlled shell with Git, and with authenticated `gh` or the source-required Node/npm toolchain where used. Set `GTAR_REPO_PATH` to the absolute local GTAR checkout path before invoking a block that uses it. For B3/B4 also configure `GTAR1_REPO_PATH` as a dedicated clean disposable GTAR1 clone, `GTAR_RELEASE_WORK_PATH` as a fresh scratch directory path, and `GTAR_RELEASE_ROOT` as their containing workspace, as described in that procedure. Use the correct shell/platform and translate or review commands before any writes on another platform. On Windows PowerShell 5.1, avoid native `2>$null` with `$ErrorActionPreference = 'Stop'`, use `${Var}` before punctuation as needed and pass JSON to `gh api --input -`. Verify every native exit code. Every push in these scripts uses `gh auth git-credential` as the only credential helper, so the pusher is the verified GitHub CLI actor. The B3/B4 script is Windows-only (backslash paths); translate and review it before use on another platform. These scripts remain available independently of Phase C.

## V3.2 step references

| V3.2 | V3.3 |
| --- | --- |
| A0–A5 | A0–A5 |
| A6 workspace sync | Optional C3 |
| A7 summary | A6 |
| B0 stability and tagging | B0 approval and B2 tagging |
| B1 preflight | B1 before tagging |
| B2 export and publish | B3 preparation and B4 publication |
| B3 verification | B5 |
| Branch hygiene | Optional C0–C5 |

## Versions and identities

| Stage | Version | Git and deployment identity |
| --- | --- | --- |
| DEV baseline | `1.1.B-dev.0` | Exact GitHub `dev` SHA and committed package version. Tagless and ineligible for promotion. |
| DEV checkpoint | `1.1.B-dev.N`, `N >= 1` | Clean numeric `v1.1.B-dev.N` on the owner-approved exact DEV SHA. Lettered tags are ineligible. |
| PROD candidate | `1.2.(B+N)` | Exact deployed PROD SHA, build/runtime version and Cloudflare deployment ID. The version changes in Phase A. Its matching PROD tag stays absent. |
| Stable PROD | Same `1.2.(B+N)` | Matching `v1.2.(B+N)` on the exact tested PROD SHA. No version bump, file edits, commits, extra suffix, or release deployment in this tag-only operation. |
| GTAR1 Production and Demo | `1.0.(B+N)` | Both branches and `v1.0.(B+N)` identify the same destination commit. `web/gtar1-release.json` records the source tag and SHA. |

Example. DEV `1.1.11-dev.1` produces PROD `1.2.12` and the next DEV baseline `1.1.12-dev.0`. If that candidate is rejected, it stays untagged. The fix goes through DEV and a new Phase A, for example `1.1.12-dev.1` → PROD `1.2.13` → DEV `1.1.13-dev.0`. GTAR1 and Demo stay at `1.0.11` until `1.2.13` is approved, tagged `v1.2.13` and separately promoted as `1.0.13`. Skips are valid. Compare the next PROD version with the latest consumed candidate as well as stable history. Never recycle a candidate version already published on `main` or deployed. Preserve historical tags. Routine feature PRs may merge without a version bump. Never force-push release branches or overwrite, move or delete release tags.

In the formula `B+N`, `B` is the DEV baseline patch and `N` is the numeric checkpoint suffix. `P` denotes the resulting PROD/GTAR1 patch (`P = B+N`) in `1.2.P`, `1.0.P` and the templates. Legacy script variable names such as `$N` in the B3/B4 block hold `P`.

## Feature Behavior Parity

Verify that each owner-approved stable feature is available and behaves as approved in every environment where it is intended to ship. Preserve intentional security, infrastructure, branding and Demo restrictions, including expected disabled behavior. DEV or Preview acceptance supplies evidence for the inventory. Production entitlement requires an explicit owner disposition.

Carry one inventory from Phase A into Phase B by reference and append destination evidence there. Include Cloud Backup and its Worker as an inventory item. Record each feature or gate, owner approval or exception rationale, expected behavior for GTAR DEV/Preview, GTAR PROD, GTAR1 Production and Demo, and the check used to verify it. Tie each result to the exact applicable SHA, tag, build or deployment identity and environment. Record expected and observed results, who verified them, and evidence links. An approved exception is verified by checking that the intended restriction still works. Unknown gates, unexpected behavior and missing mandatory evidence are blockers at the applicable gate.

### Related GitHub issues

- Release Feature Parity. [GTAR #672](https://github.com/ozzzmond/GTAR/issues/672)
- Release-cycle reference. [GTAR #670](https://github.com/ozzzmond/GTAR/issues/670)
- GTAR PROD Band Sync Worker readiness. [GTAR #669](https://github.com/ozzzmond/GTAR/issues/669)
- GTAR1 infrastructure and existing Band Sync Worker readiness. [GTAR1 #10](https://github.com/ozzzmond/GTAR1/issues/10)

## One-time V3.0 bootstrap record

| Item | Completed evidence |
| --- | --- |
| DEV release infrastructure | [PR #695](https://github.com/ozzzmond/GTAR/pull/695) merged to `dev` at `d892def5a35cbc3cde7aaed710949c994a1f704a`. |
| Main controller bootstrap | [PR #697](https://github.com/ozzzmond/GTAR/pull/697) merged to `main` at `c56cd6cafd6524dbdfa1409dedf7a41c14390efc`. |
| Main → DEV ancestry | [`5b50045`](https://github.com/ozzzmond/GTAR/commit/5b500459e9e463f8ab213390e838ec7eaba1eb11) merged `origin/main` into `dev` and was pushed. The owner's terminal record confirms the push and ancestry check. |
| Live PROD at bootstrap | Owner screenshot of `release.json` verified version `1.2.12`, `sourceTag` `v1.1.11-dev.1`, SHA `978dc1e3cc4b0b3c2fcb12743911faa324749be4`. Treat this as historical deployment evidence. |
| GitHub environment | Owner rollout record confirms Required reviewers disabled and saved, `gtar-production` restricted to `main`, and the environment-scoped `PROD_PUSH_TOKEN` retained. |
| Later DEV checks | [`0bc7afc` for #694](https://github.com/ozzzmond/GTAR/commit/0bc7afc55734b58ca234812303244e1b56203953) followed the ancestry merge. Push checks were green when rechecked on December 3, 2026 (Asia/Manila). [Validation #1353](https://github.com/ozzzmond/GTAR/actions/runs/47010294969) and [CodeQL #1088](https://github.com/ozzzmond/GTAR/actions/runs/47010294951). |

The bootstrap was a one-time operation. Later recurring promotion evidence is listed in the rollout status. Use a per-candidate issue for every release. [Bootstrap infrastructure #693](https://github.com/ozzzmond/GTAR/issues/693)

## Phase A prerequisites and verified interfaces

The authenticated owner dispatches [`release.yml`](https://github.com/ozzzmond/GTAR/blob/c56cd6cafd6524dbdfa1409dedf7a41c14390efc/.github/workflows/release.yml) on `main` with `dev_tag`, `expected_sha` and `dry_run` (default true). Confirm `gtar-production` still allows only `main` and stores the environment-scoped `PROD_PUSH_TOKEN`. The promote job uses that environment and token. There is no separate required-reviewer pause or `APPROVAL_READ_TOKEN` dependency. Owner-only dispatch is enforced operationally through authenticated GitHub access and the owner check in the transitional dispatch scripts. The workflow itself does not filter dispatch by username. [GitHub dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

| Gate | Verified behavior and operator evidence |
| --- | --- |
| Admission and plan | [`prod_controller.cjs`](https://github.com/ozzzmond/GTAR/blob/c56cd6cafd6524dbdfa1409dedf7a41c14390efc/.github/prod_controller.cjs) checks the canonical repo and reviewed controller on `main`, exact current `dev` tip and latest eligible numeric DEV tag, checkpoint metadata and ancestry. It checks stable history, any newer untagged candidate represented by a valid checkpoint on current `main`, and prospective stable-tag collision. Separately record the actual active deployment and previously consumed candidate versions. |
| Outputs | Read `ready`, `sha`, `main_sha`, `prod_tag`, `next_dev_tag`, `refs`, `protection` and `d1` from the plan. The prospective `prod_tag` supplies the numeric version after removing `v`. Convert `next_dev_tag` to the advisory tagless baseline version the same way. The prospective tag entry in `refs` must be null. The `protection` fingerprint covers the Cloudflare Pages project, source, build configuration and PROD D1 binding. Verify GitHub environment settings separately. |
| Phase A D1 | The plan and fresh pre-push check use the configured GTAR `CF_ACCOUNT_ID` and existing `CF_PAGES_READ_TOKEN` with Pages Read and D1 Read. They check the candidate migration inventory, production binding and Wrangler ledger. Pending or unverifiable migrations are a HOLD. Record the exact files and scope, obtain separate owner authorization for any remediation, then rerun readiness. The workflow applies no migrations. |
| Validate and promote | A real run executes `npm ci`, `npm run test:all`, `npm run lint:sync` and `npm run build` on the exact candidate. The trusted controller rechecks scoped refs, Cloudflare/D1 state and the pinned plan before one guarded, non-force `main` fast-forward. No PROD tag is created. After an uncertain result, reread refs before any retry. |
| Pages and result | [`release_identity.cjs`](https://github.com/ozzzmond/GTAR/blob/c56cd6cafd6524dbdfa1409dedf7a41c14390efc/.github/release_identity.cjs) derives PROD version on `main` from the exact canonical DEV checkpoint. If a later rebuild sees a stable tag, that tag must resolve to the same SHA. The controller proves fresh canonical Cloudflare GitHub-push deployment, immutable `release.json`, exact `main` and tag absence. Success is `VERIFIED_PROD`. Check the exact DEV source tag and canonical public URL in operator verification. Owner smoke is separate. |

For the first candidate, record both bootstrap identities, confirm the prior deployment still serves, and verify the candidate descends from the reviewed controller. Any unexplained ref/deployment mismatch blocks Phase A. Use the protected workflow and existing Cloudflare Git integration. A provisional PROD tag or manual update of `main` is outside Phase A.

## One-time GTAR PROD public access transition

Before the first public RC, inventory the actual Access applications and policy scopes for the GTAR PROD canonical URL, aliases and custom domains, including path-specific rules, service tokens and shared policies. Inspect PROD functions, admin and account routes, integrations, Worker endpoints, Pages bindings and automation for dependencies on Access identity, headers, cookies or perimeter-only protection. Verify app authentication/authorization, session and data isolation, privileged routes, write controls, rate limiting and abuse protection, CORS, secrets and protected infrastructure. Record the expected unauthenticated and authorized behavior for each relevant route. Resolve any unsafe exposure or dependency before owner authorization.

Obtain and record a separate owner authorization for the exact GTAR PROD Access scope and timing, the previous policy, the approved change and restoration plan. Before public exposure, identify the deployment currently serving traffic and confirm that it is approved for that exposure. If needed, stage and verify the candidate behind Access using authorized read-only evidence, then complete the transition and public smoke on the same candidate. Coordinate this with the controller verification so an expected Access redirect never becomes a false PASS. Owner changes only the GTAR PROD Access gate. Preserve the DEV gate, other Access applications, app-level controls and Worker security settings. A shared policy must be isolated safely before any change. GTAR1 and Demo are outside this transition.

Verify anonymous PROD loading and release identity with no Access credentials, denied or restricted behavior at protected endpoints, approved authenticated behavior and that DEV still requires Access. Record host/path, deployment ID, non-secret outcomes and owner sign-off. On a failed check, halt and reconcile exposure. The owner can authorize restoration of the recorded PROD Access policy as a separate recovery action. On later RCs, reuse the transition record and check current public behavior and relevant drift.

# Phase A. DEV → GTAR PROD untagged RC

## Step A0. Open or resume the Phase A release issue (AI coordinator)

1. Read GitHub `dev` and its committed metadata at the exact SHA, the latest applicable numeric DEV tag, GTAR `main`, and the latest stable PROD tag separately. Identify the actual active PROD deployment by SHA/version/ID. If it differs from `main`, reconcile before planning, including the documented controller rollout case above. Record the last consumed candidate version from release history. GTAR1's current release can be recorded for context. Phase A does not depend on GTAR1 destination readiness.
2. Record the exact candidate DEV head, comparison range, included PRs or commits, scope and verification gaps. Compute DEV checkpoint, PROD runtime version and next DEV baseline. Check DEV tag and prospective PROD tag collisions. Record the reviewed controller SHA. Record the final merged DEV SHA in Step A1.
3. Inventory approved stable behavior, build/runtime gates, bindings, experimental features and intentional differences. Capture Phase A expectations and known destination requirements. Check actual settings for the environment being authorized. Leave destination settings that have no evidence open for Phase B.
4. Search for an existing issue for the same candidate and reconcile uncertain creation before retrying. Create or reuse exactly one verified Phase A issue for this candidate. Read it back and record its number and URL before Step A1. If verification fails, stop.

- [ ] A1. DEV bump draft PR and owner merge
- [ ] A2. DEV tag and preview validation
- [ ] A3. Owner dry run and technical gates
- [ ] A4. Owner dispatch, deployment verification and owner smoke
- [ ] A5. Next DEV baseline draft PR and owner merge
- [ ] A6. Summary, handoff and owner closure

Stability approval and stable tagging occur in Phase B after field QA.

### DRAFT PR links for Steps A1 and A5

Use the Phase A issue number for `NNN` in both branches. Include its full URL as a plain reference in each draft PR and add both PR URLs to the issue. Omit auto-closing keywords and auto-closing PR-to-issue links. The owner controls Ready for Review and squash and merge. The Phase A issue closes after the Step A6 summary and the owner's order.

## Step A1. DEV version bump (coding agent, draft PR)

- Read the latest GitHub DEV release tags and current DEV metadata by exact SHA. Recompute the DEV checkpoint, PROD runtime version and next DEV baseline against Step A0. Compare with applied and consumed PROD identities without relying on the last stable PROD tag as the current baseline. Start from the tagless `1.1.B-dev.0` baseline from A5. Reconcile any missing baseline first.
- Bump `1.1.B-dev.0` → `1.1.B-dev.1` sa `web/package.json`, `web/package-lock.json` (2 lugar), `web/src/types/gtar.ts`, `web/functions/lib/authCore.ts` (comment), `web/tests/devVersionAndReleaseIdentity.test.cjs` at `web/tests/previewBuildIdentity.test.cjs`. Preserve `r2VersionBootstrap.test.cjs` sample parser fixtures.
- Run `devVersionAndReleaseIdentity`, `previewBuildIdentity`, `r2VersionBootstrap` (needs Git tags), lint and lint:sync. Open a DRAFT PR to `dev` from `chore/issue-NNN-dev-bump`.
- Before owner QA and merge authorization, build the exact PR candidate in production mode using the intended GTAR PROD build settings. Exercise each approved stable feature in the built app and verify that the effective build and runtime gates leave it available as approved. Check the intended restrictions as well. Record the candidate SHA, relevant non-secret settings and observed results in the release issue. A missing feature, unapproved difference or missing evidence blocks the bump PR from advancing.
- The owner performs QA and, with green CI, moves the PR to Ready for Review and squash-merges it. Record the final 40-character SHA on GitHub `dev` after the merge. That SHA goes into Step A2.

## Step A2. Cloud DEV tag

Use the owner-approved full merged DEV SHA from A1. Only the authenticated owner runs this workflow or the fallback. Confirm it remains the exact current canonical `dev` tip with green required checks and the matching version in `web/package.json`. Check that the prospective DEV tag is absent. In GitHub Actions, the owner selects **GTAR Release Tag** (`release-tag.yml`) on `main` with `tag` and `expected_sha`. Review `dry_run=true`, then dispatch the same identity with `dry_run=false` only after the dry run and required checks. Review the live workflow at the run's controller SHA. The workflow uses `GITHUB_TOKEN` with contents/actions write, creates a single non-force annotated tag with read-back and explicitly starts `web-preview.yml` on `main` for that tag. The workflow checks the dispatch ref, branch tip and package version. Owner-only dispatch remains an operational requirement.

Record actor, run URL and controller SHA, tag object/peeled commit and the successful DEV preview run on that exact checkpoint. If the tag push succeeded and preview dispatch failed, reconcile the tag and recover only the matching preview through the supported workflow with the owner's authorization. If the result of a write is uncertain, read back the ref and preview runs before retry. A collision or mismatched ref blocks. Use the transitional script below if the cloud route is unavailable or has yet to be validated. DEV checkpoint tags are outside the tag ruleset and can move, so always compare the peeled tag with the approved SHA. If the fallback is interrupted after the local tag is created, do not rerun it. Read the remote tag. If it is absent, verify the local tag peels to the approved SHA, recheck `dev`, then push that same tag with the credential helper shown in the script and read it back.

### Transitional A2 fallback · owner-run DEV tag

Fill in `$Tag` and `$Sha` from the issue. Use Git and GitHub CLI credentials that both belong to the owner.

```powershell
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
  git -C $Repo tag -a $Tag $Sha -m $Tag; Run 'tag'
  git -C $Repo -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Canonical "refs/tags/$Tag"; Run 'push tag'
  $peeled = git -C $Repo ls-remote --exit-code $Canonical "refs/tags/$Tag^{}"; Run 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the approved DEV SHA' }
  Write-Host "DONE: $Tag @ $Sha read back. Hintayin ang preview validation, ibigay ang run URL sa coordinator kapag green."
}
```



## Step A3. Cloud PROD dry run

In Actions, the authenticated owner selects **GTAR Web PWA PROD Promotion** (`release.yml`) on `main` and enters `dev_tag`, `expected_sha` and `dry_run=true`. Read the pinned controller SHA and exact candidate separately. Compare current `main`, `dev`, DEV tag, prospective PROD tag absence and mapped PROD version to the release issue. Record the run URL and inspect the plan and report as described below.

### Transitional A3 fallback · owner-run CLI dispatch

Use the approved controller SHA, annotated DEV tag and full candidate SHA. The fallback calls the same cloud workflow from a configured shell.

```powershell
if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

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
  Run 'read canonical release refs'
  $byRef = @{}
  foreach ($line in $refs) { $object, $ref = $line -split '\s+'; $byRef[$ref] = $object }
  $devCommit = $byRef["refs/tags/$Tag^{}"]
  if (-not $devCommit) { $devCommit = $byRef["refs/tags/$Tag"] }
  if ($byRef['refs/heads/main'] -cne $ControllerSha -or $byRef['refs/heads/dev'] -cne $Sha -or
      $devCommit -cne $Sha -or $byRef.ContainsKey("refs/tags/v$ProdVersion")) {
    throw 'Controller, DEV checkpoint or prospective PROD tag state changed. Review before dispatch.'
  }

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must dispatch Phase A' }

  $body = @{
    ref = 'main'
    inputs = @{ dev_tag = $Tag; expected_sha = $Sha; dry_run = $Mode }
  } | ConvertTo-Json -Depth 3 -Compress
  $response = $body | gh api --method POST "repos/$Repo/actions/workflows/release.yml/dispatches" `
    -H 'X-GitHub-Api-Version: 2026-03-10' --input -
  Run 'dispatch release.yml'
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
```

Record the run ID/URL, workflow, controller SHA, DEV tag/SHA, PROD version and mode. The Actions run head SHA identifies the controller, while the plan identifies the candidate. Require successful plan and report with `DRY_RUN_READY`. Check `ready=true`, exact candidate `sha`, approved `main_sha`, expected `prod_tag` and `next_dev_tag`, scoped refs with the prospective tag entry null, the Cloudflare fingerprint and cleared `d1` evidence. Confirm `validate`, `promote` and `verify` were skipped. Reconcile an uncertain response before any further dispatch. Require fresh dry-run evidence if the controller, plan, candidate or relevant settings change.

**Feature parity gate before PROD authorization.** Before the owner dispatches Step A4, confirm the Step A1 production-build evidence applies to the final DEV tag and full SHA from this dry run. Rebuild and repeat affected checks on that exact tagged candidate if prior evidence covers a different SHA or configuration. Review the complete inventory, verified exceptions and runtime dependencies against intended PROD settings. Where Band Sync is in scope, use read-only evidence from the actual GTAR PROD Worker to verify the active version, mode, origin, service and Durable Object bindings, and protocol compatibility with the exact candidate. If a Worker update is required, record the owner-approved readiness and rollback plan. Resolve any compatibility gap that would expose an incompatible frontend before authorizing the Pages promotion. Keep Worker changes subject to separate owner approval. [GTAR #669](https://github.com/ozzzmond/GTAR/issues/669)

The existing dry run supplies release-plan evidence. Collect and review parity evidence separately in the release issue. Missing parity evidence, unexpected differences or unresolved runtime blockers withhold PROD authorization.

## Step A4. Owner-triggered PROD deployment and verification (untagged RC)

The owner reviews the A3 receipt and parity evidence, rechecks current refs and selects **GTAR Web PWA PROD Promotion** on `main`. Dispatch the exact same controller and verified input identity with `dry_run=false`. The owner's authenticated dispatch authorizes the protected promotion. A real run may advance `main` automatically after its validation and readiness gates pass. Record the dry-run and real-run URLs separately.

### Transitional A4 fallback · owner-run CLI dispatch

After Step A3, the owner reviews the dry-run plan and parity evidence, then manually dispatches the real run with the same controller SHA, DEV tag/SHA and PROD version. Record these and the dry-run ID in the issue. The owner's authenticated dispatch is the release decision. Inspect the dry-run logs for `DRY_RUN_READY` before using the script.

```powershell
if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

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
  Run 'read canonical release refs'
  $byRef = @{}
  foreach ($line in $refs) { $object, $ref = $line -split '\s+'; $byRef[$ref] = $object }
  $devCommit = $byRef["refs/tags/$Tag^{}"]
  if (-not $devCommit) { $devCommit = $byRef["refs/tags/$Tag"] }
  if ($byRef['refs/heads/main'] -cne $ControllerSha -or $byRef['refs/heads/dev'] -cne $Sha -or
      $devCommit -cne $Sha -or $byRef.ContainsKey("refs/tags/v$ProdVersion")) {
    throw 'Controller, DEV checkpoint or prospective PROD tag state changed. Review before dispatch.'
  }
  $DryRunId = '<verified dry-run ID>'
  if ($DryRunId -cnotmatch '^[1-9][0-9]*$') { throw 'Enter the verified Step A3 run ID' }
  $receipt = gh run view $DryRunId --repo $Repo --json conclusion,event,headBranch,headSha,workflowName,createdAt,jobs
  Run 'read verified dry run'
  $dry = $receipt | ConvertFrom-Json
  if ($dry.conclusion -cne 'success' -or $dry.event -cne 'workflow_dispatch' -or
      $dry.headBranch -cne 'main' -or $dry.headSha -cne $ControllerSha -or
      $dry.workflowName -cne 'GTAR Web PWA PROD Promotion') { throw 'Dry-run controller, workflow or outcome differs' }
  if (((Get-Date).ToUniversalTime() - ([datetime]$dry.createdAt).ToUniversalTime()).TotalHours -gt 24) { throw 'Dry run is older than 24 hours. Run a fresh dry run.' }
  # A real run skips nothing. A dry run must show validate, promote and verify skipped.
  foreach ($name in @('validate', 'promote', 'verify')) {
    $job = @($dry.jobs | Where-Object { $_.name -like "*$name*" })
    if (-not $job -or @($job | Where-Object { $_.conclusion -cne 'skipped' })) { throw "Run $DryRunId is not a dry run ($name was not skipped)" }
  }

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must dispatch Phase A' }

  # Recheck immediately before the write. The prompt above can leave refs stale.
  $fresh = @(git ls-remote "https://github.com/$Repo.git" 'refs/heads/main' 'refs/heads/dev' "refs/tags/v$ProdVersion")
  Run 'recheck canonical release refs'
  $freshRef = @{}
  foreach ($line in $fresh) { $object, $ref = $line -split '\s+'; $freshRef[$ref] = $object }
  if ($freshRef['refs/heads/main'] -cne $ControllerSha -or $freshRef['refs/heads/dev'] -cne $Sha -or
      $freshRef.ContainsKey("refs/tags/v$ProdVersion")) { throw 'Refs changed after review. Nothing was dispatched.' }

  $body = @{
    ref = 'main'
    inputs = @{ dev_tag = $Tag; expected_sha = $Sha; dry_run = $Mode }
  } | ConvertTo-Json -Depth 3 -Compress
  $response = $body | gh api --method POST "repos/$Repo/actions/workflows/release.yml/dispatches" `
    -H 'X-GitHub-Api-Version: 2026-03-10' --input -
  Run 'dispatch release.yml'
  $dispatch = $response | ConvertFrom-Json
  if (-not $dispatch.workflow_run_id -or -not $dispatch.html_url) {
    throw 'No exact run ID returned. Reconcile in GitHub Actions before any further dispatch.'
  }
  $started = gh run view $dispatch.workflow_run_id --repo $Repo --json headSha | ConvertFrom-Json
  Run 'read dispatched run controller'
  if ($started.headSha -cne $ControllerSha) {
    Write-Warning "Run $($dispatch.workflow_run_id) controller is $($started.headSha), not the reviewed $ControllerSha. Cancel it in GitHub Actions and reconcile."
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
```

Record the real-run ID/URL and dispatch inputs. On that run, confirm `release.yml`, `main`, the pinned controller SHA, real-run mode and green validation for the exact DEV identity. Compare the real plan with the dry-run receipt, including baseline `main`, prospective version, tag absence and D1/parity evidence. The workflow proceeds to `promote` automatically when validation and technical gates pass. Record the authenticated actor and terminal report.

| Evidence | Required result |
| --- | --- |
| Release execution | Plan, validation, promote, verification and report succeed. `VERIFIED_PROD` identifies the exact PROD SHA and `1.2.P`. GitHub `main` matches that SHA and the matching PROD tag is absent. |
| Post-deployment CI | Required checks for the exact `main` SHA are green. Record their own URLs. |
| Cloudflare and runtime | Correct GTAR account/project, active successful production deployment for `main` and the exact SHA. Record deployment ID, immutable URL and canonical public URL. `/release.json` confirms full SHA, version and source DEV tag. Verify the public alias serves the tested release. |
| Owner smoke and parity | Open PROD without Access credentials after the authorized transition. Check About version/environment, production startup and each approved stable feature, applicable end-to-end Worker behavior and intended restrictions. Record outcomes, environment and deployment ID. |

### Interrupted deploy or failed smoke

- **No mutation confirmed.** If `main` and the active deployment remain at the prior identity, record `NOT_PROMOTED` or `BLOCKED_NOT_PROMOTED` as reported. Reconcile any queued deployment and confirm tag absence. Keep DEV on its current checkpoint for a safe retry after fresh evidence and owner dispatch. If abandoning it, record the decision and plan a new numeric checkpoint/version under the version rules. Do not stamp a successful next baseline on a failed attempt.
- **Ref moved, deployment unverified, mismatched or smoke failed.** Preserve any `PROD_PROMOTED_BUT_UNVERIFIED` or `AMBIGUOUS_REFS_MANUAL_REVIEW` result. Record `PARTIAL` or `BLOCKED`, including GitHub `main`, current and attempted Cloudflare deployment IDs, live runtime identity, check outcomes and symptoms. Treat the attempted version as consumed once `main` advanced to it or it was deployed. Stop tagging and Phase B. The owner decides whether to verify the same deployment, restore a known-good deployment under existing controls, or fix in DEV and repeat Phase A. Check Pages and Worker/D1 compatibility before any recovery. Any restoration requires separate owner authorization. Preserve the failed receipt and reconcile `main` versus the live deployment before authorizing a new candidate.
- **Recovery baseline.** Once the owner confirms actual ref/deployment state and the next safe patch, Step A5 may proceed as recovery for a consumed version. Derive it from the exact reconciled published/deployed SHA and version records and reserve all consumed versions, including a newer failed candidate when PROD was restored to an older version. Record the baseline separately from deployment and smoke. Record the recovery state at A6 after the recovery baseline merges. The deployment or smoke result stays failed until separately verified.

## Step A5. Next DEV baseline PR (coding agent, DRAFT PR)

- Use the verified Step A4 exact deployed PROD SHA and `1.2.P`. Cross-check the Actions advisory `next_dev_tag` (remove the leading `v`), the DEV checkpoint mapping, GitHub `main` and the Cloudflare/runtime receipt. On a reconciled failure use the owner-approved consumed-version record following Step A4 recovery. This step never needs a PROD tag.
- Update `1.1.B-dev.N` → `1.1.(B+N)-dev.0` in the same metadata paths from Step A1, preserving the parser fixtures. Example `1.1.11-dev.1` → `1.1.12-dev.0` after PROD `1.2.12`. The baseline is tagless and ineligible for promotion.
- Use the same tests and lint as Step A1. Open a draft PR to `dev` from `chore/issue-NNN-dev-baseline`. Link it to the Phase A issue. If DEV has advanced, reconcile against the actual DEV head before updating version metadata. Preserve intervening changes.
- Owner QA, green CI, Ready for Review and squash and merge. Record the merged baseline version and exact GitHub `dev` SHA for Step A6.

## Step A6. Phase A summary, handoff and closure

Post one comment on the Phase A issue. Link to evidence already posted instead of repeating it. Use `COMPLETE` only when Steps A0–A5 and their evidence are done; otherwise `PARTIAL` or `BLOCKED` with a named next action. Field QA stays `PENDING` here.

```markdown
PHASE_A_SUMMARY (DATE_ASIA_MANILA: )
STATUS: COMPLETE/PARTIAL/BLOCKED
PROD: 1.2.P | <full SHA> | <deployment ID> | <public URL> | source v1.1.B-dev.N
RUN_AND_CI: <release run URL> | <main CI URLs>
SMOKE_AND_PARITY: <link>
NEXT_DEV_BASELINE: 1.1.P-dev.0 | <SHA> | <PR links>
FIELD_QA: PENDING
EXCEPTIONS_AND_BLOCKERS:
NEXT_ACTION:
```

Hand off the exact PROD identity and evidence for independent field QA. Include the immutable deployment URL, source DEV tag and open risks. Record owner smoke outcomes for DEV and PROD with version, environment and exact identity. The owner closes the Phase A issue after a `COMPLETE` summary and closure instruction. B0 can occur later.

# Phase B. Stable GTAR PROD → GTAR1 Production and Demo

## Step B0. Phase B start and issue

After field QA, the owner tells the coordinator to proceed with the exact GTAR PROD release. The owner GO and verified creation of the linked Phase B issue recording that approved identity constitute stability approval. Record who approved it and when, version and prospective stable tag, exact PROD SHA, source DEV tag, tested Cloudflare deployment ID, immutable and canonical URLs, linked Phase A receipt, field-QA evidence, and proposed GTAR1 tag. Reuse the same issue on retry. If the deployed identity or deployment ID changed before tagging, stop and obtain fresh test evidence and owner approval for the active identity before proceeding.

For rejection, record the exact release identity, reasons and DEV follow-up on the Phase A record or a linked follow-up. Leave the PROD tag absent and GTAR1/Demo as they are. Fix in DEV and start a new Phase A with a new eligible version. Any urgent recovery needs separate owner authorization.

V3.4 has no standalone `STABLE` comment and no B0 prompt. Starting the B2 script is the stable-tag action; it fails closed on the technical checks (main equals tested SHA, live `release.json` identity, tag absent) and reads the tag back.

## Step B1. Read-only preflight

- Source: match the owner-approved version, full SHA, exact source DEV tag and Cloudflare deployment ID against the Phase A receipt, GitHub `main` and canonical public `/release.json`. Both the live release and the active Cloudflare deployment must be the tested identity to mint a new stable tag. Expect the stable tag to be absent on first run. A matching existing annotated tag is acceptable only for documented continuation with owner verification. Conflicts or an unexplained existing tag block.
- Destination: read GTAR1 `main`, `demo`, latest release tag and `web/gtar1-release.json`. Record expected heads and prior source. Check candidate tag absence, increasing patch and that Demo can fast-forward from the reviewed baseline. For an uncertain publication resume, reconcile all refs and deployments first.
- Check open incidents, security/parity blockers and config drift since Phase A. Reuse existing evidence. Full cumulative D1, Worker and snapshot/build checks run in B3. No writes are authorized by this receipt.

```text
PHASE_B_PREFLIGHT
SOURCE: v1.2.P | <PROD SHA> | <DEV tag> | <deployment ID> | STABLE_TAG: ABSENT/VERIFIED/CONFLICT
TARGET: main <SHA> | demo <SHA> | current v1.0.M | proposed v1.0.P
NEW_BLOCKERS:
READY: YES/NO/UNVERIFIED
NEXT_ACTION:
```

## Step B2. Owner-triggered stable PROD tagging

The authenticated owner dispatches **GTAR Release Tag** on `main` with `tag=v1.2.N`, `expected_sha` set to the tested full PROD SHA, and `dry_run=true`. Check the exact B0/B1 identity again and rerun with `dry_run=false` only after owner review. The workflow compares `main` and live `release.json` SHA/version and checks source-tag mapping. The operator also checks the exact source DEV tag and live deployment ID from B0. The result is one annotated stable PROD tag on the tested SHA, with no source commit, metadata edit or redeploy. Record the owner, run and tag read-back. On an uncertain result, read the remote peeled ref. On a conflict, stop. Never move or delete a release tag.

### Transitional B2 fallback · owner-run stable tag

Use when the cloud tag path is unavailable or unverified. Before running, the owner checks the exact deployment ID against B0 and verifies GH CLI and Git push credentials are owner-controlled. The script rechecks authenticated GH CLI actor, `main` and live `/release.json`. If the script stops after the local tag exists, do not rerun it. Use the B2 resume procedure after the script.

```powershell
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
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Remote "refs/tags/${Tag}:refs/tags/$Tag"; Run 'push tag only'
  $peeled = git ls-remote --exit-code $Remote "refs/tags/$Tag^{}"; Run 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the tested SHA' }
  Write-Host "STABLE_TAG: $Tag @ $Sha"
}
```

### B2 resume · local tag exists, remote tag absent

Run only after reading back both states. The remote tag must be absent, the local tag must peel to the tested SHA, and the B0/B1 identity must still hold. This block never creates or moves a tag.

```powershell
if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $Remote    = 'https://github.com/ozzzmond/GTAR.git'
  $Tag       = 'v1.2.X'
  $Sha       = '<full tested PROD SHA>'
  $DevTag    = 'v1.1.X-dev.N'
  $PublicUrl = '<canonical public PROD https origin from the B0 issue>'
  if ($Tag -cnotmatch '^v1\.2\.(0|[1-9][0-9]*)$' -or $Sha -cnotmatch '^[a-f0-9]{40}$' -or $PublicUrl -cnotmatch '^https://[^/\s<>]+$') { throw 'Fill in the exact tag, SHA and origin' }

  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must tag stable PROD' }
  $localSha = git rev-parse --verify "refs/tags/$Tag^{commit}"; Run 'read local tag'
  if ($localSha -cne $Sha) { throw 'Local tag does not peel to the tested SHA' }
  $objType = git cat-file -t "refs/tags/$Tag"; Run 'read local tag type'
  if ($objType -cne 'tag') { throw 'Local tag is not annotated' }
  $remoteTag = git ls-remote $Remote "refs/tags/$Tag"; Run 'check remote tag'
  if ($remoteTag) { throw 'Remote tag exists. Read it back instead of pushing.' }
  $main = git ls-remote --exit-code $Remote 'refs/heads/main'; Run 'read main'
  if (($main -split '\s+')[0] -cne $Sha) { throw 'GitHub main is not the tested SHA' }
  $live = Invoke-RestMethod -Uri "$PublicUrl/release.json" -TimeoutSec 20 -MaximumRedirection 0
  if ($live.sha -cne $Sha -or $live.version -cne $Tag.Substring(1) -or $live.sourceTag -cne $DevTag) { throw 'Live PROD is not the tested release' }
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push $Remote "refs/tags/${Tag}:refs/tags/$Tag"; Run 'push tag only'
  $peeled = git ls-remote --exit-code $Remote "refs/tags/$Tag^{}"; Run 'read back tag'
  if (($peeled -split '\s+')[0] -cne $Sha) { throw 'Remote tag does not peel to the tested SHA' }
  Write-Host "STABLE_TAG: $Tag @ $Sha"
}
```

## Step B3. Cloud GTAR1 sanitized export, preparation and validation

Use a verified cloud implementation when one exists. No GTAR1 cloud workflow filename or dispatch contract is established by this runbook. The implementation needs the exact tagged source, distinct destination baseline SHAs, a clean isolated checkout, pinned exporter, a reviewed immutable snapshot/tree, test and compatibility receipts, and an authenticated owner-authorized mechanism for export and final publication. The B0 issue records stability. B3 readiness and B4 write authorization each require their own evidence. Bind cloud credentials and artifacts to the intended repositories and release, keep unpublished artifacts private, and test authorization, ref drift, partial failure and recovery before adopting the cloud path. Current transitional execution uses the combined local B3/B4 script below. The final prompt is the boundary between preparation and publication.

Use the B1 destination baseline and the B2 verified tag. Re-read source tag/SHA, relevant blockers and destination refs before preparation. If PROD advances after B2, use the tagged release and its approved deployment receipt. Export from the approved tag's exact detached checkout. Inspect the exporter at that tag, the target-owned paths and the current GTAR1 account/database IDs. Keep the scratch checkout, the disposable GTAR1 clone and the export evidence until publication is reconciled. Name the scratch directory per release, for example `_gtar1-work-v1.2.P`, and set `GTAR_RELEASE_WORK_PATH` to it, because the script refuses an existing scratch path. Phase C synchronization is independent.

The V3.2 review recorded GTAR1 1.0.12 from `v1.2.12` at `978dc1e3cc4b0b3c2fcb12743911faa324749be4` as historical evidence. Always read the current GTAR1 baseline and metadata. [GTAR1 release metadata](https://github.com/ozzzmond/GTAR1/blob/main/web/gtar1-release.json)

The verified [main exporter](https://github.com/ozzzmond/GTAR/blob/c56cd6cafd6524dbdfa1409dedf7a41c14390efc/web/scripts/gtar1-export.cjs) and [#694 DEV exporter](https://github.com/ozzzmond/GTAR/blob/0bc7afc55734b58ca234812303244e1b56203953/web/scripts/gtar1-export.cjs) support `--repo`, `--source-tag` and `--expected-sha`. Run the exporter from the approved stable tag's exact checkout and confirm its interface at that tag. Dry run checks the clean checkout, exact tag/SHA and sanitization plan. Snapshot write requires `--out`, full lowercase `--expected-sha`, both destination D1 IDs, and one authorization input.

- `--release-auth "ozzzmond:phase-b-release:v1.2.N:<sha>"`
- `--release-auth-file <path>` with the same declaration as file contents
- `GTAR_PHASE_B_RELEASE_AUTH` with the same declaration in the owner’s session

The exporter uses the file if supplied, then the inline argument, then the environment variable. The declaration binds the owner label, release scope, tag and SHA. It is plain text and does not authenticate the caller. The script below verifies the authenticated GitHub CLI actor and the owner-authored Phase B comment before constructing the declaration. The owner controls the session and GitHub credentials for export, tag and publication. The exporter writes a local sanitized snapshot only.

### Cumulative D1 gate

Verify the previous GTAR1 source from `web/gtar1-release.json` at approved GTAR1 `main`. The previous PROD source tag must still peel to that source SHA. Compare the full range of `web/migrations` from that SHA to the approved stable PROD SHA, including files carried across skipped releases. Review `A`, `M` and `D` paths with renames disabled, and confirm source ancestry. Review both live GTAR1 D1 ledgers and destination differences. An empty diff is sufficient for the range only. Unexpected pending migrations, missing ledger evidence, edited/deleted applied migrations or an incompatible schema require reconciliation before publication.

If migrations are required, stop for separate owner approval. In a reviewed GTAR1-specific checkout or prepared snapshot with the exact reviewed migration files and GTAR1-only bindings, use `GTAR1web` authenticated to the GTAR1 Cloudflare account `8d9e57696be510ae60658bbea6c0d7e5`. Verify account, database name/ID, pending list and compatibility with the currently live frontend and Worker. Record the change and recovery plan. From the verified `web` directory, run `npx wrangler d1 migrations list gtar1-db-dev --remote` and `npx wrangler d1 migrations list gtar1-db-prod --remote`. The owner runs `npx wrangler d1 migrations apply gtar1-db-dev --remote`, verifies dev, and then runs `npx wrangler d1 migrations apply gtar1-db-prod --remote` and verifies prod. Check each command's exit code and read both ledgers back. If dev or prod is partial or fails, stop and reconcile actual schema and ledger state before any retry or frontend publication. These steps target GTAR1 databases only.

Record a D1 receipt even when no changes are needed. Bind it to previous source SHA, new source SHA, target GTAR1 `main`, exact migration diff, dev/prod database identities and ledger/check outcomes. Fill in the verified receipt URL below. If the source, baseline, migration files or destination ledger changes, repeat the affected check before publication. Record private evidence in its approved location and post only sanitized results in public tracking.

**GTAR1-owned files.** Keep the existing root README and licenses. Restore the listed paths from the approved `origin/main` and add verified new GTAR1-owned paths to the fallback list if needed. Review the final staged snapshot for private code, data, credentials, tooling directories and unapproved additions/deletions. Preserve the exporter’s restricted content and Demo seed rules. Preserve `AGENTS.md`. Review the generated `web/src/main.tsx` and `web/vite.config.ts` against the destination baseline before staging. These files contain exporter transformations. Restoring the previous Vite file wholesale can discard the new StageCast2 Production gate and Demo restrictions from #694. If the export would discard destination-owned behavior, stop and reconcile both sets of changes with the owner, then repeat staged-tree checks and both builds. Confirm actual GitHub refs if a protected-ref bypass notice appears.

### Sanitization, build and feature parity gates

- Compare the sanitized export and final staged snapshot against the stable GTAR PROD tag and full SHA from the owner decision and Phase A receipt. Review feature files, shared code, Pages configuration and the files restored from GTAR1, especially `web/vite.config.ts` and `web/src/main.tsx`. Check their effective flags, build definitions and entry behavior. Confirm approved stable features survive the export and preserved overlays, and that security, infrastructure, branding and Demo restrictions still apply. Record the exact release-sync gap if an override suppresses approved behavior. Resolve it through the approved GTAR release sync before publication.
- Check the production-mode builds of the exact staged snapshot for both `main` and `demo`, with each target's intended settings. Exercise the resulting builds and record behavior for each against the inventory. Check each artifact before a subsequent build overwrites it, or reproduce the two builds separately from the same staged snapshot without modifying it. Verify the staged snapshot still matches the one reviewed before pushing.
- Verify the existing GTAR1 Band Sync Worker in the GTAR1 Cloudflare account with read-only evidence before publication. Confirm the account, Pages project, Worker identity, active version and traffic, runtime mode and approved origin, intended Pages service binding for Production and its intended Demo disposition, Durable Object bindings and migration state. Compare the live Worker protocol to the frontend and canonical Worker source, config and imports from the exact same approved GTAR PROD tag and SHA. Include an applicable protocol check such as acceptance of `activeLineIds` and older messages without that field. Record the evidence, including any difference between tracked config and live settings. [GTAR1 #10](https://github.com/ozzzmond/GTAR1/issues/10)
- Verify the Cloud Backup Worker for each destination with read-only evidence: GTAR PROD `gtar-cloud-backup-prod`, GTAR1 `gtar1-cloud-backup-prod` (GTAR DEV and previews share `gtar-cloud-backup-dev`). Confirm account, Worker name and active version, private R2 bucket binding, approved origin and CORS, and that the frontend's Cloud Backup calls match the Worker. Demo has no Cloud Backup setup and its toggle is a placeholder, so confirm it makes no `/cloudbackup-api` request. Add the Cloud Backup Worker to the parity inventory.
- An incompatible or unverifiable Worker blocks the GTAR1 push. If a change is required to the existing Worker, use the canonical checkout at the same GTAR PROD tag/SHA, obtain separate owner approval, verify the account and settings with a dry run, and verify live compatibility after the approved change before exposing the frontend. Record the previous known-good Pages deployment and Worker version. Preserve binding, namespace, migration, route and exposure settings. If both were changed and the old Worker cannot serve the new frontend, restore the compatible Pages frontend before reverting the Worker, with owner approval. [GTAR1 #10](https://github.com/ozzzmond/GTAR1/issues/10)

### Known workarounds

| Workaround | Current handling | Removal condition |
| --- | --- | --- |
| GTAR1_WINDOWS_RUNNER_TEST_SKIP | `runner.test.cjs` skipped in local GTAR1 Windows validation. Root cause unverified for GTAR1. Issue #627 reviewed GTAR DEV. Require GTAR1 Linux CI coverage. | Verify PASS on GTAR1 Windows with Node 24 before removing the skip. |
| GTAR1 .claude/ exclusion | Keep manual exclusion while #628 is pending in the specific tagged GTAR PROD exporter being used. | When that exporter is verified to omit .claude/, set `$ExporterExcludesClaude = $true` to use the read-only assertion path. |

## Step B4. Owner-approved atomic GTAR1 publication

Present the reviewed staged tree, exact source tag/SHA, current destination baseline SHAs, proposed GTAR1 tag, D1 and Worker receipts and Production/Demo build/parity evidence to the owner. Revalidate the source and expected destination heads and target tag absence at the write boundary. The owner authorizes publication by answering the final prompt in an owner-controlled session, binding the authorization to those inputs. Drift invalidates the affected checks and authorization. Build the destination commit from the reviewed tree with approved GTAR1 `main` as parent. Verify `demo` can fast-forward to the same commit. Create an annotated GTAR1 tag on that commit. Use one non-force atomic transaction for `main`, `demo` and the tag, then read all three refs back. Preserve branch protections and fail closed on a denied transaction. An owner-approved protected-ref path is required. A notification about owner bypass warrants checking the actual refs.

### Transitional B3/B4 fallback · owner-run sanitized export and atomic publication

Use a dedicated disposable GTAR1 clone with no local-only working files and a fresh scratch directory, both direct children of the configured `GTAR_RELEASE_ROOT`. Set `GTAR_REPO_PATH` to the configured clean GTAR repository path outside those disposable directories. Verify the paths and GTAR1 D1 IDs before use. The script replaces the contents of the disposable GTAR1 checkout in preparation for the owner-reviewed release and retains the scratch directory for recovery. Do not use an everyday working clone as the destination.

V3.4: this fallback needs no `PHASE_B_GO` comment, comment ID or D1 receipt. The script binds the stable source tag, exact source SHA, current GTAR1 `main` and `demo` SHAs and target tag, stops on any migration file in the cumulative range, and publishes atomically with read-back. A prompt-free run is the conforming variant.

```powershell
if (-not $env:GTAR_REPO_PATH -or -not [IO.Path]::IsPathRooted($env:GTAR_REPO_PATH)) { throw 'Configure the absolute GTAR_REPO_PATH first' }
Set-Location -LiteralPath $env:GTAR_REPO_PATH -ErrorAction Stop
& {
  $ErrorActionPreference = 'Stop'
  $PSNativeCommandUseErrorActionPreference = $false
  function Run($label) { if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" } }

  $SrcTag             = 'v1.2.X'
  $ExpectedProdSha    = '<full 40-char verified PROD SHA>'
  $ExporterExcludesClaude = $false
  $ExpectedMain = '<approved current GTAR1 main SHA>'
  $ExpectedDemo = '<approved current GTAR1 demo SHA>'
  $PhaseBIssueRepo = 'ozzzmond/GTAR1' # Set to ozzzmond/GTAR if tracked there.
  $PhaseBIssue = '<Phase B issue number>'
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
  if ($PhaseBIssueRepo -notin @('ozzzmond/GTAR', 'ozzzmond/GTAR1') -or
      $PhaseBIssue -notmatch '^[1-9][0-9]*$') { throw 'Fill in the Phase B issue' }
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
    $origin = git -C $pair.Path remote get-url origin; Run 'verify fetch origin'
    $repo = "ozzzmond/$($pair.Name)"
    if ($origin -notin @("https://github.com/$repo", "https://github.com/$repo.git", "git@github.com:$repo.git")) {
      throw "Unexpected origin: $($pair.Path)"
    }
  }
  $actor = gh api user --jq '.login'; Run 'read GitHub CLI actor'
  if ($actor -cne 'ozzzmond') { throw 'The owner must execute Phase B' }

  $releaseAuth = 'ozzzmond:phase-b-release:{0}:{1}' -f $SrcTag, $ExpectedProdSha

  function Get-RemoteCommit($remote, $tag) {
    $lines = @(git ls-remote $remote "refs/tags/$tag" "refs/tags/$tag^{}")
    Run "read tag $tag"
    $refs = @{}
    foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
    if (-not $refs.ContainsKey("refs/tags/$tag")) { throw "Tag is absent: $tag" }
    if ($refs.ContainsKey("refs/tags/$tag^{}")) { return $refs["refs/tags/$tag^{}"] }
    return $refs["refs/tags/$tag"]
  }

  function Assert-ReleaseRefs {
    if ((Get-RemoteCommit $SourceRemote $SrcTag) -cne $ExpectedProdSha) { throw 'Stable source tag changed or differs' }
    $lines = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag")
    Run 'read target refs'
    $refs = @{}
    foreach ($line in $lines) { $object, $ref = $line -split '\s+'; $refs[$ref] = $object }
    if ($refs['refs/heads/main'] -cne $ExpectedMain -or $refs['refs/heads/demo'] -cne $ExpectedDemo -or
        $refs.ContainsKey("refs/tags/$G1Tag")) { throw 'Target refs changed or the GTAR1 tag exists' }
  }
  Assert-ReleaseRefs
  git -C $GtarRepo fetch origin --tags; Run 'fetch GTAR'
  $sha = git -C $GtarRepo rev-parse --verify "refs/tags/$SrcTag^{commit}"; Run 'resolve local stable PROD tag'
  if ($sha -cne $ExpectedProdSha) {
    throw "Verified PROD SHA mismatch for $SrcTag"
  }

  git -C $G1Repo fetch origin --tags; Run 'fetch GTAR1'
  $localTag = git -C $G1Repo tag -l $G1Tag; Run 'look up local GTAR1 tag'
  $remoteTag = git -C $G1Repo ls-remote origin "refs/tags/$G1Tag"; Run 'look up remote GTAR1 tag'
  if ($localTag -or $remoteTag) { throw "GTAR1 tag already exists: $G1Tag" }
  $targetTop = git -C $G1Repo rev-parse --show-toplevel; Run 'read GTAR1 checkout root'
  if ([IO.Path]::GetFullPath($targetTop) -ne $G1Repo) { throw 'GTAR1 destination must be the checkout root' }
  if (-not (Test-Path -LiteralPath (Join-Path $G1Repo '.git') -PathType Container)) { throw 'Use a standalone disposable clone' }
  $dirty = git -C $G1Repo status --porcelain --untracked-files=all --ignored; Run 'GTAR1 status including ignored files'
  if ($dirty) { throw 'Use a clean disposable GTAR1 clone without tracked edits, untracked or ignored files' }
  git -C $G1Repo checkout main; Run 'checkout main'
  git -C $G1Repo merge --ff-only origin/main; Run 'fast-forward local main'
  $main = git -C $G1Repo rev-parse HEAD; Run 'read GTAR1 main'
  $remoteMain = git -C $G1Repo rev-parse origin/main; Run 'read GTAR1 origin/main'
  if ($main -cne $remoteMain -or $main -cne $ExpectedMain) { throw 'Local GTAR1 main does not match the approved remote main' }

  $rel  = Get-Content -LiteralPath "$G1Repo\web\gtar1-release.json" -Raw | ConvertFrom-Json
  $prev = $rel.sourceTag
  if ($prev -cnotmatch '^v1\.2\.(0|[1-9][0-9]*)$') { throw 'Invalid previous PROD source tag in GTAR1 release metadata' }
  $prevPatch = [long](($prev -split '\.')[2])
  if ([long]$N -le $prevPatch) { throw "Target $G1Tag must be newer than current GTAR1 patch $prevPatch" }
  $latest = @(git -C $G1Repo tag -l 'v1.0.*'); Run 'list GTAR1 release tags'
  foreach ($tag in $latest) {
    if ($tag -cmatch '^v1\.0\.(0|[1-9][0-9]*)$' -and [long]$Matches[1] -ge [long]$N) {
      throw "Target $G1Tag must be newer than $tag"
    }
  }
  $demo = git -C $G1Repo ls-remote --exit-code origin 'refs/heads/demo'; Run 'read remote demo'
  $demoSha = ($demo -split '\s+')[0]
  if ($demoSha -cne $ExpectedDemo) { throw 'GTAR1 demo differs from the approved baseline' }
  git -C $G1Repo merge-base --is-ancestor $demoSha $main; Run 'demo must fast-forward from GTAR1 main'
  $prevSha = $rel.sourceSha
  if ($prevSha -cnotmatch '^[0-9a-f]{40}$' -or (Get-RemoteCommit $SourceRemote $prev) -cne $prevSha) {
    throw 'Previous GTAR1 source SHA and PROD tag do not agree'
  }
  git -C $GtarRepo merge-base --is-ancestor $prevSha $sha; Run 'verify previous source ancestry'
  $mig = @(git -C $GtarRepo diff --no-renames --name-status $prevSha $sha -- web/migrations); Run 'cumulative migration diff'
  Write-Host "D1 check | $prev @ $prevSha -> $SrcTag @ $sha | target baseline $main"
  if ($mig) { $mig | Out-Host; throw 'Migration files in the source range. V3.4 stops: run the D1 plan as a separate task, then retry.' }
  Write-Host 'D1 gate PASS: no migration file changes in the source range'

  if (Test-Path -LiteralPath $Work) { throw 'Scratch path now exists. Preserve it and select a fresh path.' }
  New-Item -ItemType Directory -Path $Work | Out-Null
  git -C $GtarRepo worktree add --detach "$Work\src" $sha; Run 'worktree'
  $exportHead = git -C "$Work\src" rev-parse HEAD; Run 'verify worktree HEAD'
  if ($exportHead -ne $ExpectedProdSha) { throw 'Export worktree does not match verified PROD' }
  Write-Host "Source $SrcTag @ $sha"

  node "$Work\src\web\scripts\gtar1-export.cjs" --repo "$Work\src" --source-tag $SrcTag --expected-sha $ExpectedProdSha
  Run 'export dry run'
  node "$Work\src\web\scripts\gtar1-export.cjs" --repo "$Work\src" --source-tag $SrcTag `
    --expected-sha $ExpectedProdSha --release-auth $releaseAuth --out "$Work\snap" --d1-prod-id $ProdId --d1-dev-id $DevId
  Run 'write authorized snapshot'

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
  git -C $G1Repo checkout origin/main -- AGENTS.md CLAUDE.md CONTRIBUTING.md SECURITY.md .github/ISSUE_TEMPLATE .github/pull_request_template.md .github/workflows/ci.yml web/README.md web/tests/README.md web/tests/tiers.json web/tests/chordPro.test.cjs web/tests/jsonBackup.test.cjs web/tests/library.test.cjs web/tests/runner.test.cjs web/tests/helpers/load-typescript.cjs web/scripts/run-tests.cjs; Run 'restore GTAR1-owned files'
  git -C $G1Repo diff $ExpectedMain -- web/src/main.tsx web/vite.config.ts
  Run 'review exported entry and Vite changes against GTAR1 main'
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
  git -C $G1Repo add -A; Run 'git add'
  $ignoredAfterAdd = @(git -C $G1Repo status --porcelain --ignored | Where-Object { $_ -match '^!!' }); Run 'ignored files after staging'
  if ($ignoredAfterAdd) { $ignoredAfterAdd; throw 'Exported files are ignored by .gitignore and would be built but not committed. Reconcile with the owner.' }
  $reviewedTree = git -C $G1Repo write-tree; Run 'record staged snapshot tree'
  Write-Host "Snapshot tree for build and parity evidence: $reviewedTree"
  git -C $G1Repo diff --cached --stat | Select-Object -Last 8; Run 'snapshot stat'
  $changes = @(git -C $G1Repo diff --cached --no-renames --name-status); Run 'snapshot changes'
  $del = @($changes | Where-Object { $_ -match '^D\s' })
  if ($del) { $del; throw 'May deleted file. Stop and review; restore GTAR1-owned files.' }
  Write-Host '--- BAGONG file (A) na papasok sa public repo, suriin:'
  $changes | Where-Object { $_ -match '^A\s' }

  $previousPagesBranch = $env:CF_PAGES_BRANCH
  Push-Location -LiteralPath "$G1Repo\web"
  try {
    npm ci; Run 'npm ci'
    npm run lint; Run 'lint'
    $onWindows = $env:OS -eq 'Windows_NT'
    $files = Get-ChildItem tests -Filter *.test.cjs | Where-Object { -not $onWindows -or $_.Name -ne 'runner.test.cjs' } | ForEach-Object { 'tests/' + $_.Name }
    if (-not $files) { throw 'No local test files found' }
    Write-Host ('Local tests: ' + ($files -join ', '))
    if ($onWindows) { Write-Host 'SKIPPED: runner.test.cjs (local Windows; Linux CI coverage required)' }
    node --test @files; Run 'local GTAR1 tests'
    $env:CF_PAGES_BRANCH = 'main'
    npm run build; Run 'build main'
    $env:CF_PAGES_BRANCH = 'demo'
    npm run build; Run 'build demo'
  } finally {
    $env:CF_PAGES_BRANCH = $previousPagesBranch
    Pop-Location
  }

  Write-Host "D1 gate PASS | snapshot $reviewedTree"
  Assert-ReleaseRefs
  $head = git -C $G1Repo rev-parse HEAD; Run 'verify target HEAD before commit'
  $branch = git -C $G1Repo symbolic-ref --short HEAD; Run 'verify target branch before commit'
  $tree = git -C $G1Repo write-tree; Run 'verify staged tree before commit'
  git -C $G1Repo diff --quiet; Run 'verify unchanged tracked working tree'
  $newLocalTag = git -C $G1Repo tag -l $G1Tag; Run 'verify local tag remains absent'
  if ($head -cne $main -or $branch -cne 'main' -or $tree -cne $reviewedTree -or $newLocalTag) {
    throw 'Branch, staged snapshot or tag changed after review'
  }
  $msg = "GTAR1 $G1Tag = GTAR PROD $SrcTag @ $sha"
  git -C $G1Repo commit -m $msg; Run 'commit snapshot'
  $release = git -C $G1Repo rev-parse HEAD; Run 'read release commit'
  Write-Host "RECORD IN THE PHASE B ISSUE BEFORE PUSH: release commit $release | tree $reviewedTree | parent $main | tag $G1Tag"
  Write-Host "Disposable clone: $G1Repo (keep it until publication is reconciled)"
  $actualTree = git -C $G1Repo rev-parse 'HEAD^{tree}'; Run 'verify committed snapshot tree'
  $parent = git -C $G1Repo rev-parse 'HEAD^'; Run 'verify release parent'
  if ($actualTree -cne $reviewedTree -or $parent -cne $main) { throw 'Commit differs from approved snapshot or parent' }
  git -C $G1Repo tag -a $G1Tag $release -m $msg; Run 'tag the exact GTAR1 commit'
  Assert-ReleaseRefs
  git -C $G1Repo -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --atomic $TargetRemote "${release}:refs/heads/main" "${release}:refs/heads/demo" "refs/tags/$G1Tag"
  Run 'atomic push of GTAR1 main, demo and tag'
  $published = @(git -C $G1Repo ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo')
  Run 'read back GTAR1 branches'
  $publishedRefs = @{}
  foreach ($line in $published) { $object, $ref = $line -split '\s+'; $publishedRefs[$ref] = $object }
  if ($publishedRefs['refs/heads/main'] -cne $release -or $publishedRefs['refs/heads/demo'] -cne $release -or
      (Get-RemoteCommit $TargetRemote $G1Tag) -cne $release) { throw 'Published GTAR1 refs are unverified' }

  Write-Host "DONE: $G1Tag published and read back."
  git -C $GtarRepo worktree remove -- "$Work\src"; Run 'remove export worktree (publication already complete if this fails)'
  Write-Host "Worktree removed. Continue to B5 after both Cloudflare Pages builds."
}
```

The atomic push exposes both branches and the tag together. If GitHub refuses the transaction, stop and investigate. If the outcome is uncertain, read all three refs and the local release commit/tag. If all match, resume at destination verification. If none moved, revalidate current approvals and safeguards, then the owner may retry the same reviewed commit/tag atomically with the B4 resume procedure below. Do not rerun the main script. Its clean-clone and fresh-scratch guards reject the existing clone, and deleting the clone discards the reviewed commit. If any subset differs, record `PARTIAL`, stop and reconcile refs, active Pages deployments, Worker and any D1 work with the owner before retrying. Preserve local evidence and never force-update branches or overwrite tags. A failed atomic transaction does not undo approved D1 or Worker changes. Treat those changes as deployed state and verify compatibility with current frontends.


### B4 resume · reviewed commit and tag exist locally, no remote ref moved

Use the identities recorded in the Phase B issue before the push (`release commit`, `tree`, `parent`, `tag`). This block creates no commit or tag and refuses any partial remote state.

```powershell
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
  git -c push.followTags=false -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --atomic $TargetRemote "${Release}:refs/heads/main" "${Release}:refs/heads/demo" "refs/tags/$G1Tag"; Run 'atomic push'
  $after = @(git ls-remote $TargetRemote 'refs/heads/main' 'refs/heads/demo' "refs/tags/$G1Tag^{}"); Run 'read back'
  $pub = @{}
  foreach ($line in $after) { $object, $ref = $line -split '\s+'; $pub[$ref] = $object }
  if ($pub['refs/heads/main'] -cne $Release -or $pub['refs/heads/demo'] -cne $Release -or $pub["refs/tags/$G1Tag^{}"] -cne $Release) { throw 'Published GTAR1 refs are unverified' }
  Write-Host "DONE: $G1Tag published and read back."
}
```

Publication to `main` and `demo` trigger automatic Pages deployments. V3.4 has no final prompt: the script publishes once every export, build, parity, Worker and D1 check passes, and stops before pushing if any check fails.

## Step B5. GTAR1 verification, owner QA and closure

- GitHub: `main`, `demo` and the peeled `v1.0.N` tag identify the same full GTAR1 commit SHA. The release metadata links it to the approved source GTAR PROD tag/SHA. Confirm required lint-build/CI checks and Linux runner coverage.
- Cloudflare Pages: verify successful deployments for the exact GTAR1 commit on both Production and Demo. Record deployment IDs/URLs.
- Owner QA: open [GTAR1 Production](https://gtar1.pages.dev), confirm About version `1.0.N` and environment Production. Open [GTAR1 Demo](https://demo.gtar1.pages.dev), confirm About version `1.0.N`, environment Demo and Preview Identity DEMO with the matching short GTAR1 SHA. Verify the seeded demo has four originals, two public-domain songs and two setlists.
- Owner functional parity QA: exercise the approved stable behavior and intentional restrictions on both deployments. Record outcomes against each deployment ID and GTAR1 commit. Phase B is incomplete if any mandatory result is missing or fails.

Post one summary comment on the Phase B issue, linking evidence already posted:

```markdown
PHASE_B_SUMMARY (DATE_ASIA_MANILA: )
STATUS: COMPLETE/PARTIAL/BLOCKED
SOURCE: v1.2.N | <SHA> | Phase A issue <link> | Phase B issue <link>
GTAR1: v1.0.N | <commit SHA> | main/demo before <SHAs>
D1_AND_WORKER: <receipt links>
CI_AND_DEPLOYMENTS: <CI links> | Production <ID> | Demo <ID>
OWNER_QA: Production <link> | Demo <link>
EXCEPTIONS_AND_BLOCKERS:
NEXT_ACTION:
```

Use `COMPLETE` only after both destinations pass. If refs were published but CI, a deployment or smoke failed or is pending, record `PARTIAL` or `BLOCKED` with the affected destination and active deployment, reconcile before retry or owner-approved recovery, and never move the published tag. Link any DEV corrections and follow the normal release path for changed source. The owner closes the Phase B issue after the summary; keep it open, or link a successor, for pending recovery.

# Phase C. Optional repository and workspace maintenance

## Step C0. Owner initiation

The owner initiates maintenance and specifies allowed repositories, remote or local scope and any timing constraints. A and B can close without Phase C. Avoid concurrent maintenance on refs or worktrees used by a release or open PR.

## Step C1. Remote inventory

Read current GitHub branches, tips, default/protected refs and open PR bases and heads in GTAR and GTAR1. Review leftover branches periodically and inspect the repositories' automatic head-branch deletion settings. Protect GTAR `main`/`dev`, GTAR1 `main`/`demo`, every protected or default branch, branches used by open PRs, pending release/recovery refs and historical tags. Determine whether each candidate's needed work is in its intended base, permitting reviewed squash-merges with equivalent landed changes. A missing PR, stale date or “gone” upstream is insufficient proof. Record the exact repo/ref/SHA, landing evidence and reason for each proposed deletion.

## Step C2. Approved obsolete remote branch deletion

The owner approves the exact inventory entries and executes or expressly authorizes their deletion. Re-read each tip and PR status just before deletion. If the tip changed, work remains unmerged, a PR now uses the branch, or the evidence is ambiguous, skip it. Verify each deletion by remote read-back. Leave tags and protected branches alone. This step uses GitHub remotely and can proceed while the local workstation is unavailable.

## Step C3. Safe local workspace synchronization

Check the configured checkout, canonical fetch origin, branch, worktrees, tracked and untracked files, ignored local-only files where relevant, and stashes. Preserve unmerged/unpushed commits and stashes. Fetch without pruning tags. Prefer a fast-forward from the local branch to its reviewed remote SHA. If it has diverged, preserve the checkout and reconcile with the owner. A destructive recovery reset is a separate owner-approved repair after confirming repo and exact target SHA, accounting for worktrees and stashes, and making recoverable backups of local-only commits and files. Prefer an additional clean clone when the original clone needs repair. Never delete the original clone until recovery is verified.

### Transitional C3 fallback · fast-forward GTAR DEV

Use a verified exact `origin/dev` SHA, such as the A5 baseline if it is still current. The script stops before switching or moving a branch if its checks fail. It skips workspace pruning, which is evaluated in C4.

```powershell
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
```

## Step C4. Local branch and worktree cleanup

Inspect `git worktree list --porcelain`, local branches and upstreams, `git status` in each relevant worktree, and `git stash list`. Compare candidate tips with their intended current landing bases using ancestry or verified equivalent squash content. Check for unsaved files, ignored local-only data, unique commits and dependencies from other worktrees. Keep worktrees or branches with unresolved findings and preserve all stashes, tags and protected branches. After owner approval, use normal clean worktree removal and safe local branch deletion (`git branch -d`). Review `git worktree prune --dry-run` before pruning stale metadata. No forced deletion of a checked-out branch or worktree. Refresh remote-tracking branches with normal pruning only when in scope, with tag pruning disabled and no tag-deletion refspec.

## Step C5. Summary

Record exact remote refs and old tips removed, local branches/worktrees cleaned, synchronized exact refs and SHAs, retained items, skipped portions and unresolved work. Report remote and local results independently so an offline workstation leaves only local steps pending.

## Revision verification

V3.3.1 applies the read-only review findings to V3.3 (docs and script text only). The added and edited PowerShell has not been parsed or executed. Parse all blocks in Windows PowerShell 5.1 before adopting, and do a dry read-through of each resume block. Status of the cloud paths is unchanged from V3.3.


V3.3 was prepared against the complete 764-line V3.2 source (SHA-256 `e9e2596125b8c68bc3c0a870263e265bd1dee0ece1020855725e669b30bdf1fd`). The six fallback blocks derive from the source A2, A3, A4, A6, B0 and B2 blocks. The old A6 hard reset becomes C3 fast-forward synchronization. The stable tag fallback uses B0 approval and adds an authenticated actor check. The GTAR1 fallback uses configured disposable paths and fresh scratch space, adds a pre-staging sanitization check reminder, retains authenticated comment validation and atomic write/read-back, and keeps the Windows runner skip confined to Windows. The V3.2 scripts were historically syntax-parsed in Windows PowerShell 5.1. All six V3.3 blocks passed syntax parsing in Windows PowerShell 5.1 and PowerShell 7.7. Live execution of the edited blocks remains unverified.
