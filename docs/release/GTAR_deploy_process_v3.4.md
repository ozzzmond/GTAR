# GTAR Deployment Process V3.4

Only an owner instruction starts a deployment. Development and tooling changes
use draft PRs to dev with owner QA and merge control. A and B run on GitHub
hosted runners without E14. Each trigger authorizes the entire named phase.
No interactive confirmation, migration receipt or separate merge or tag decision
is part of the normal path. Infrastructure changes, D1 writes, Worker changes,
rollback and maintenance remain separate operations.

## Installation and access

Install the reviewed controller on canonical main before dispatch. Keep main
in dev ancestry and reconcile any controller-only installation against the
[release identity contract](../../RELEASE_WORKFLOW_README.md). Confirm GitHub
Actions, squash merges, Pages Git integrations and branch/tag rules permit
the intended operations without bypass. Restrict all three environments to
main. Use separate credentials and avoid required human reviewers for these
automated environments. Never grant release credentials to PR jobs.

| Location | Required access |
| --- | --- |
| GTAR repository | `CF_ACCOUNT_ID`, `CF_PAGES_READ_TOKEN` with Pages, D1 and Workers Scripts read in the GTAR account. `WORKER_PINS` as described below. |
| `gtar-deployment` | `RELEASE_TOKEN` for ozzzmond scoped to GTAR with contents, pull requests, issues and actions write. It must trigger PR and push CI and dispatch workflows. The tag helper uses its own workflow token with contents and actions write. |
| `gtar-production` | Existing environment secret `PROD_PUSH_TOKEN` for the exact GTAR main fast-forward, including workflows permission where required. |
| `gtar1-publication` | `ISSUE_TOKEN` scoped to GTAR issues write and contents read. Separate `GTAR1_PUSH_TOKEN` scoped to GTAR1 contents write and Actions read. No administrative or protection bypass rights. Set `GTAR1_CF_ACCOUNT_ID`, `GTAR1_CF_PAGES_READ_TOKEN` and `GTAR1_WORKER_PINS` for the separate GTAR1 account. Same read scopes as GTAR. |

Worker pins are JSON maps. Set `tree` to the tested `git rev-parse <sha>:web/workers`
tree and each production script name to its deployed version ID. Use
`gtar-band-sync-prod`, `gtar-cloud-backup-prod`, `gtar-stage-cast2-prod`
and their `gtar1-` counterparts in the respective maps. Establish pins from
tested deployments, including frontend protocol and imported dependencies.
Review compatibility whenever dependencies change. The gate checks the
source tree, active version with 100% traffic, tracked variables, Durable
Objects, R2 and Pages bindings. Missing evidence or drift blocks release.
Pins alone cannot establish end-to-end behavior. Retain exact run links for
feature parity including Band Sync, Cloud Backup and Stage Cast 2. Demo must
remain isolated from production services. Never log credentials.

## Standalone infrastructure preflight

After owner review, install the workflow, preflight script and matching
release_checks.cjs together on canonical main through a separately authorized
bootstrap. A dev merge alone cannot activate it. Preserve the live identity,
avoid building an untagged controller commit and reconcile main into dev with
a merge commit. Keep the environment policies above. Confirm all three exist
and are restricted to main before running. Do not remove restrictions to
obtain a result.

The owner can then run the following from an authenticated shell.

```sh
gh workflow run infrastructure-preflight.yml --repo ozzzmond/GTAR --ref main
```

No inputs, release issue, candidate or new tag are needed. The workflow
checks environment visibility before selecting existing environments and
uses deployment-free jobs with the same secret boundaries. Check the Actions
summaries for all three jobs. A missing environment, denied inventory read
or blocked job leaves its infrastructure unverified. PASS covers only the
listed observation. FAIL indicates a rejected or unsuccessful check and
fails the job. UNVERIFIED means a prerequisite was unavailable or a write
would be required. Skipped or missing results never count as evidence.

GitHub checks cover authenticated ref reads, owner identity for RELEASE_TOKEN,
selected issue, PR and Actions reads, active workflows, controller loading,
runtime contracts, main ancestry in dev and GTAR1 demo ancestry in main.
Use the trusted GTAR main checkout as the reference for both accounts'
migration inventories, schemas and Worker pins. GTAR1 database IDs come
from its own pinned main configuration. D1 requests contain only the two
fixed SELECTs used by the release gates. Automatic builds disabled will
fail that check while independent database and Worker probes continue.

This snapshot cannot prove token write scopes, future branch or tag rule
decisions, dispatch, publication, app behavior, live release identity or
compatibility with a future candidate. It changes no settings and does
not replace phase gates. Never run gtar1-release.yml as a preflight.

## Phase A · Deploy DEV to PROD

Run once on the owner's instruction from authenticated GitHub or the cloud CLI.

```sh
gh workflow run gtar1-release.yml --repo ozzzmond/GTAR --ref main -f phase=A
```

- **A0** Check open issues in GTAR. Resume the sole matching owner-created
  V3.4 issue or create one pinned to main, dev and the calculated version.
  The exact title is `[Release V3.4][Phase A] X.Y.Z` with the numeric PROD
  version alone. A suffix such as `(fresh plan)` fails validation. Leave the
  issue body unchanged. Put evidence and corrections in comments.
  Conflicts and unrecognized legacy releases require reconciliation.
  Keep the issue open on failure.
- **A1** Start at tagless `1.1.B-dev.0`. Generate the six metadata changes
  for `1.1.B-dev.1` and a deployment-only draft PR. Check the exact parent
  and tree, validation and CodeQL. Mark ready and squash only a clean PR
  with the pinned head and unchanged base. Wait for push CI.
- **A2** Record the tag intent, dispatch the annotated DEV tag helper and
  verify the peeled remote tag. Require a successful matching preview run.
- **A3** Dispatch the promotion dry run and record its URL. Verify D1,
  schema, Workers and the current issue before promotion.
- **A4** Promote the exact checkpoint through the existing validation,
  fresh gates and non-force main fast-forward. Require the Pages production
  deployment and public and immutable release.json to identify the same SHA,
  source tag and version `1.2.P` where P = B + 1. Leave PROD untagged.
- **A5** Use the same PR and CI gates for tagless `1.1.P-dev.0`. Preserve
  intervening changes by stopping if the expected parent has moved.
- **A6** Post the mandatory summary before successful closure. Include Manila
  date, status, version, full SHA, deployment ID and URLs, source tag, run
  and CI links, smoke and parity evidence, baseline SHA and both PRs,
  `FIELD_QA: PENDING`, exceptions and next action. On interruption keep the
  issue open, link the failed run and reconcile before resuming. Independent
  field QA precedes the owner's stability declaration.

## Phase B · Stable na

```sh
gh workflow run gtar1-release.yml --repo ozzzmond/GTAR --ref main -f phase=B
```

- **B0–B1** Any open Phase A blocks creation. Require a closed, completed
  V3.4 Phase A with a successful A6 matching live PROD and main. The linked
  GTAR Phase B issue records stability and release authorization together.
  Pin both GTAR1 heads and require the new tags to be absent.
- **B2** Recheck live identity and create the annotated stable `v1.2.P` on
  main. Reuse only a matching recorded attempt. Never replace tags.
- **B3** Run the stable checkout's sanitized exporter. Derive GTAR1 database
  IDs from its own baseline. Preserve GTAR1 governance, CI, docs and tests.
  Reject deletions, ignored files, excluded paths and metadata drift.
  Validate lint, tests and both Pages builds without write credentials.
  Recreate the tree in a fresh publication job and compare its Git tree ID.
- **B4** Verify cumulative migrations from the previous exported source,
  GTAR1 preview and production databases, Workers, source, issue and refs.
  Require demo to fast-forward. Push main, demo and annotated `v1.0.P`
  together with server-advertised old-ref checks. Read all three back.
- **B5** Confirm GTAR1 push CI and verify Production and Demo independently.
  Production release.json must identify the original GTAR source SHA,
  stable tag and mapped version. Demo has no release.json. Verify its
  Cloudflare branch alias, deployment commit and served HTML against the
  immutable deployment. Post evidence and close only after all checks pass.

## Recovery and non-mutating checks

### Phase A issue and checkpoint recovery

- A0 creates at most once per run. It checks the returned issue against the
  calculated plan and reconciles a direct read by number with the full open
  inventory. Only missing list visibility or a direct HTTP 404 permits another
  read. Six attempts use delays of 0, 1, 2, 4, 8 and 15 seconds. A different
  number, owner, state, title, phase, plan or competing release stops the run.
  Later write guards require the same evidence from both reads.
- After a timeout, ambiguous creation response or interruption, inspect the
  original run, direct issue and open inventory. Wait until both views agree.
  Do not create a replacement or re-dispatch while visibility is uncertain.
  On re-entry an empty Phase A inventory also triggers a check of the newest
  100 issues and PRs across all states. An open release there must reconcile
  before proceeding. A retry of the same workflow run cannot create a new
  issue. A fresh dispatch cannot detect an issue missing from both views.
- Preserve the original JSON pins for main, dev, baseline, checkpoint and PROD
  version. Phase A resume and child gates require GitHub GraphQL read access
  to the issue's `lastEditedAt`. Edited or unverifiable bodies block adoption.
  Only a separately reconciled new release can use different pins. Never
  rewrite a plan to fit a newer dev tip or reuse a consumed version.
- Before re-dispatching on current main, resolve the blocker and confirm all
  parent and child runs have stopped, including queued `release.yml` runs.
  Use the existing issue. Do not race a manual fallback against automation.
  Before A1 the pinned dev must still be the tagless `1.1.B-dev.0` base.
  Recover the issue-specific `chore/issue-N-dev-bump` PR and its exact
  single-parent squash, tree and push CI. A2 through A4 require that squash
  at dev and the original main. PR list and detail reads use REST
  `2022-11-28` for `merge_commit_sha`. Missing or conflicting evidence blocks
  progress. Never infer the squash from the branch tip.
- Before tag, fallback tag, dry-run dispatch or promotion, the controller
  reconstructs the six metadata replacements from the pinned dev commit.
  It hashes the resulting Git tree in memory and requires the squash tree
  and sole parent to match. Use a full checkout with the pinned history.
  A missing object, extra file change or mode difference blocks the gate.
- If main already equals the verified squash, skip tagging and promotion.
  Recheck the peeled checkpoint, live PROD and main CI. Resume the baseline
  PR from that squash or verify its completed merge before A6 and closure.

### Phase B recovery

Re-dispatch the same phase on current main after resolving the blocker
and confirming earlier runs have stopped. If both
GTAR1 heads and the peeled tag match the reconstructed tree and parent,
resume verification without republishing. A partial Git transaction, wrong
parent or conflicting tag requires reconciliation. Atomic Git updates do
not guarantee atomic Pages deployments. Record each failed destination.
Preserve every published tag and consumed version.

Migration additions can pass after separate remediation. The controller
compares the ordered Wrangler ledger and sqlite_schema against in-memory
SQLite replay. It rejects missing, edited or deleted applied migrations,
unknown ledger entries and mismatched schema. It never applies remote SQL
changes. Recheck both databases after a partial migration. Never infer
readiness from Git diff or printed output alone.

For offline validation run `node --test tests/deployment.test.cjs tests/deploymentFallback.test.cjs web/tests/gtar1Export.test.cjs web/tests/prodPromotionWorkflow.test.cjs web/tests/releaseFeatureParity672.test.cjs`.
The individual release and tag helpers support dry runs. **The phase workflow
is live.** Local tests cannot verify hosted permissions or live deployments.

## Non-interactive PowerShell fallback

Use the [numbered release scripts](v3.4/) only inside the same authorized
open phase. Install Git, authenticated gh, Node 22.13+ or 24 and PowerShell
(recommended 7.4+). Set absolute `GTAR_REPO_PATH` to a clean canonical GTAR
checkout. Sync to the current remote dev SHA first using a clean clone or
the approved fast-forward procedure in C3. Preserve local work. Fetching
objects alone leaves stale files in place. Confirm the reviewed controller
is installed separately on main before use.

Copy the numbered file **and** [fallback.ps1](v3.4/fallback.ps1) from the
same reviewed revision into a directory outside the checkout. Fill in the
identity placeholders only in the copy. Supply the same scoped Cloudflare
variables. Run the whole file as one non-interactive process, for example

```powershell
pwsh -NoProfile -NonInteractive -File ./01-transitional-a2-fallback-owner-run-dev-tag.ps1
```

Never paste individual lines or continue from a failed line. Scripts 01–07
check the GTAR root, origin, clean state, current dev HEAD and tracked
controller content before invoking the absolute controller path. The gate
must exit successfully and return `GATE_OK` for the exact action, tag and
SHA. Stop on any native failure, missing evidence or changed ref. Inspect
the issue, local and remote tags, peeled SHA and Actions run IDs before
retrying. A failed read-back can follow a successful write. Never overwrite
a tag or blindly repeat a dispatch. The offline tests exercise simulated
commands with pwsh on Linux and skip those subprocess cases without pwsh.

For A4, give script 03 the exact A3 run ID from script 02. The run's
`headSha` identifies the controller. Script 03 also reads the successful
`plan` job log and requires a single ready record matching the controller,
candidate SHA, PROD version and exact DEV tag name and annotated object.
The remote tag must peel to that SHA. Missing, ambiguous or mismatched
evidence blocks dispatch. Check Actions log access and reconcile the refs
before running A3 again. Never substitute another run on the same main SHA.

Use 01 for A2, 02 for A3, 03 for A4,
04 for B2 or 05 for a local-only tag. For 06 use a disposable clean
`GTAR1_REPO_PATH` and nonexistent `GTAR_RELEASE_WORK_PATH` directly under
`GTAR_RELEASE_ROOT`. The script replaces that disposable checkout. Keep the
source outside it. Use 07 only for an unpublished recorded commit and tag.
The Windows runner test exception requires Linux CI coverage. Resume the
cloud verification and summary after fallback. Use 08 only for optional C3.

# Phase C. Optional repository and workspace maintenance

## Step C0. Owner initiation

The owner initiates maintenance and specifies allowed repositories, remote or local scope and any timing constraints. A and B can close without Phase C. Avoid concurrent maintenance on refs or worktrees used by a release or open PR.

## Step C1. Remote inventory

Read current GitHub branches, tips, default/protected refs and open PR bases and heads in GTAR and GTAR1. Review leftover branches periodically and inspect the repositories' automatic head-branch deletion settings. Protect GTAR `main`/`dev`, GTAR1 `main`/`demo`, every protected or default branch, branches used by open PRs, pending release/recovery refs and historical tags. Determine whether each candidate's needed work is in its intended base, permitting reviewed squash-merges with equivalent landed changes. A missing PR, stale date or “gone” upstream is insufficient proof. Record the exact repo/ref/SHA, landing evidence and reason for each proposed deletion.

## Step C2. Approved obsolete remote branch deletion

The owner approves the exact inventory entries and executes or expressly authorizes their deletion. Re-read each tip and PR status just before deletion. If the tip changed, work remains unmerged, a PR now uses the branch, or the evidence is ambiguous, skip it. Verify each deletion by remote read-back. Leave tags and protected branches alone. This step uses GitHub remotely and can proceed while the local workstation is unavailable.

## Step C3. Safe local workspace synchronization

Check the configured checkout, canonical fetch origin, branch, worktrees, tracked and untracked files, ignored local-only files where relevant, and stashes. Preserve unmerged/unpushed commits and stashes. Fetch without pruning tags. Prefer a fast-forward from the local branch to its reviewed remote SHA. If it has diverged, preserve the checkout and reconcile with the owner. A destructive recovery reset is a separate owner-approved repair after confirming repo and exact target SHA, accounting for worktrees and stashes, and making recoverable backups of local-only commits and files. Prefer an additional clean clone when the original clone needs repair. Never delete the original clone until recovery is verified.

## Step C4. Local branch and worktree cleanup

Inspect `git worktree list --porcelain`, local branches and upstreams, `git status` in each relevant worktree, and `git stash list`. Compare candidate tips with their intended current landing bases using ancestry or verified equivalent squash content. Check for unsaved files, ignored local-only data, unique commits and dependencies from other worktrees. Keep worktrees or branches with unresolved findings and preserve all stashes, tags and protected branches. After owner approval, use normal clean worktree removal and safe local branch deletion (`git branch -d`). Review `git worktree prune --dry-run` before pruning stale metadata. No forced deletion of a checked-out branch or worktree. Refresh remote-tracking branches with normal pruning only when in scope, with tag pruning disabled and no tag-deletion refspec.

## Step C5. Summary

Record exact remote refs and old tips removed, local branches/worktrees cleaned, synchronized exact refs and SHAs, retained items, skipped portions and unresolved work. Report remote and local results independently so an offline workstation leaves only local steps pending.
