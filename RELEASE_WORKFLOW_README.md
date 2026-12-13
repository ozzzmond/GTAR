# GTAR GitHub preview contract

GitHub tags are the version source of truth. Canonical DEV tags are
`v1.0.<positive-base>-dev.<nonnegative-iteration>`
(historical scheme) and `v1.1.<nonnegative-base>-dev.<nonnegative-iteration>`
(R2 scheme; base zero is valid).
Iteration zero is a NON_PROMOTABLE baseline stamp with no computed PROD tag.
It normally has no Git tag; stray dev.0 tags are ignored by promotion selection.
Positive iterations remain potentially promotable under all existing gates.
Neither numeric component may contain leading zeroes. Only numeric DEV tags are accepted. Production tags are rejected by preview validation.

Pushes of `v1.0.*-dev.*` and `v1.1.*-dev.*` tags trigger preview validation. Manual dispatch requires
an explicit canonical tag. The workflow checks out `refs/tags/<requested tag>`
with complete history, then runs the standalone Node helper before install,
tests, lint, and build:

```sh
node .github/release_metadata.cjs --tag "$REQUESTED_TAG"
```

The helper requires the exact tag to exist, its peeled commit to equal HEAD,
and `web/package.json` version to equal the tag without its leading `v`. Only after all checks pass does it print and append to `GITHUB_ENV`:
`RELEASE_TAG`, `RELEASE_TITLE` (`GTAR <tag>`), `IS_PRERELEASE=true`, and
`IS_PROMOTABLE` (`false` for dev.0 and the pinned legacy metadata exception). The artifact name is exactly `RELEASE_TAG`.

This flow creates build artifacts only. It does not tag, push branches, deploy,
or promote to production. No stage environment is included. The separate production planner below is fail-closed. Existing application versions and historical GitHub tags are unchanged.


PR CI runs the fast shards, controller tests, lint, sync lint and build.
See [AGENTS.md](AGENTS.md) for the implementation handoff.

## V3.4 deployment controller

Use [the canonical runbook](docs/release/GTAR_deploy_process_v3.4.md) for
configuration, execution, recovery and fallback scripts. Install the reviewed
controller and workflows together on main before using them. This is a separate
release infrastructure change. A development PR alone cannot activate dispatch.

The owner dispatches `gtar1-release.yml` on main once per phase. It serializes
both phases. A resumes or creates a release issue, prepares two metadata-only
PRs around promotion, runs `release-tag.yml` and `web-preview.yml`, dispatches
`release.yml` for plan and promotion, verifies PROD, then posts A6. B binds
a successful A to current PROD, creates the stable tag, derives the exporter's
`phase-b-release` declaration from the authorized issue, validates a sanitized
snapshot in isolation and recreates that tree for atomic GTAR1 publication.
CI and independent Pages checks must pass before closure.

The promotion job retains `environment: gtar-production`. Keep all release
environments restricted to main and preserve required technical checks.

External configuration prerequisites

- **Environment secret** `PROD_PUSH_TOKEN` (in `gtar-production`): dedicated
  GitHub credential restricted to this repository with Contents write and
  workflow-file update permission as required to push the tested checkpoint
  containing workflows. Retain `gtar-production` with deployment branch policy
  restricted to `main` only; owner disables **Required reviewers** on
  `gtar-production` after compatible workflow rollout so Phase A requires no
  separate reviewer approval. Do not place `PROD_PUSH_TOKEN` in repository
  secrets. Configure main protections to permit this authorized fast-forward;
  rejected pushes fail closed. Use a credential whose push is received by the
  existing Pages Git integration.
- `APPROVAL_READ_TOKEN` is no longer required by Phase A `release.yml`.
- `CF_PAGES_READ_TOKEN`: Cloudflare token scoped to the account with **Cloudflare
  Pages Read**, **D1 Read** and **Workers Scripts Read**. Queries are read-only.
- Repository variable `CF_ACCOUNT_ID`: actual 32-character account ID containing
  project `gtar-web`.

### Automatic PROD D1 migration readiness

Plan (including dry run) and the fresh pre-push recheck inspect PROD D1
before any main/tag transaction. The trusted controller reads regular canonical
`web/migrations/*.sql` blobs from the exact selected checkpoint SHA, never the
working tree. It requires the checkpoint's PROD binding to match the reviewed
controller configuration and the Pages project's production `DB` binding.
Unsupported configuration/layout, missing inventory or inconsistent PROD/DEV
bindings fail closed; no checkpoint scripts or migration SQL are executed.

Applied migration names come from Wrangler's authoritative `d1_migrations`
ledger. The controller sends only a fixed `SELECT id, name ... ORDER BY id` to
the [D1 query API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/).
It does not use Wrangler's migration-list initialization, which can create the
ledger table. See the [D1 migration contract](https://developers.cloudflare.com/d1/reference/migrations/).
The existing `CF_PAGES_READ_TOKEN` must already permit **D1 Read** in the configured
account as well as Pages Read. Pages Read alone cannot establish readiness.
No new credential, permission change or rotation is performed by the controller.
If existing credentials cannot safely read this state, readiness remains HOLD;
an operator must separately resolve the access prerequisite before rerunning.

Missing migrations report their canonical filenames. Failed/denied lookup,
missing ledger, malformed results, duplicate/unknown applied names or IDs,
unverifiable no-write metadata, and binding mismatch block promotion. Lookup
failure reports required filenames as unverified, not as proven pending.
Raw API errors, credentials and database/account identifiers are never emitted.
Fully current PROD D1 allows all existing independent release gates to continue.

This is detection only: no automatic PROD migration, ledger creation, SQL repair,
schema/data mutation, or remediation. Humans review the pending filenames,
perform any separately authorized remediation, and rerun the complete readiness
check. The ledger records names, not SQL checksums; applied-file content/schema
equivalence is not claimed. D1 state can change after the final read; concurrency
does not lock external database writers.


The V3.4 outer controller and promotion gate also compare live schema with
locally replayed migrations and verify Worker pins. See the runbook for the
additional read permissions and the GTAR1 account boundary.

### Race and transaction contract

The DEV branch ruleset `gtar-release-freeze-dev` and DEV tag ruleset
`gtar-release-freeze-dev-tags` are intentionally retired and are not required.
The controller does not read, require, recreate, emulate or manage them. No
replacement permanent DEV branch/tag freeze or bypass actor is introduced.
Ordinary DEV merges remain under owner control.

Concurrency serializes deployment runs. Other writers may still move refs.
The promotion hook checks the advertised main SHA before the atomic fast-forward.
The pre-push job fetches branches and canonical release tags. Inert and
unrelated tags are ignored during fetch. Only numeric new-scheme
DEV tags may be refreshed after movement; PROD, baseline and other tags fetch
non-forced. It recomputes every gate and compares only `refs/heads/main`,
`refs/heads/dev`, the selected DEV tag, computed PROD tag and baseline PROD tag
against the validated plan, plus the protection/project fingerprint. It rereads
these scoped refs immediately before push. Drift in any scoped ref blocks;
`refs/pull/*` and unrelated tags are outside the snapshot.
A pre-push hook verifies the server-advertised expected old main SHA;
receive-pack compares old refs atomically. The single `git push --atomic`
fast-forwards main to the tested SHA without creating a PROD tag. Unsupported
atomic push or non-fast-forward history is a blocker. No force flags, source
commit, merge or rebase occurs.

Every push outcome is followed by read-only ref inspection, even after transport
failure. `main` at checkpoint with absent PROD tag means
`PROD_PROMOTED_BUT_UNVERIFIED` and continues to verification; unchanged main plus
absent tag means `NOT_PROMOTED`; partial, unexpected PROD tag, conflicting or
unreadable refs mean `AMBIGUOUS_REFS_MANUAL_REVIEW`.
No blind retry occurs. An unknown state is recorded before push for interrupted
runners. Never rerun a mutation to recover an ambiguous result: inspect refs and run outputs first.


Published tags are immutable. Resolve unexpected movement before retrying.

### Runtime identity without source rewrite

Package version and GTAR_DEV_VERSION remain tested DEV source stamps. Pages main
requires its full CF_PAGES_COMMIT_SHA to equal HEAD, one exact clean DEV tag,
and consistent committed metadata. A matching PROD tag on that exact commit is
optional (present for historical tagged releases and Phase B stable
releases, absent for untagged Phase A release candidates); any colliding or
local-only PROD tag fails closed.
The helper fetches tags from the authority URL in
[`.github/release_repository.cjs`](.github/release_repository.cjs) and
checks selected tag objects against canonical remote refs. Checkout origin may
be a Cloudflare mirror; it is neither consulted nor changed. Fetch can refresh only numeric R2 DEV tags; PROD and other tags remain
non-forced. Missing authority/network/history, mismatched or local-only
tags, wrong SHA, debug production builds, and abandoned identity reuse fail closed.
No provider URL allowlist or fallback to guessed/package PROD version exists.

GitHub release validation sets GTAR_VALIDATE_SHA to the planned exact source SHA
and checks canonical DEV identity before PROD tag creation. It emits no PROD
release.json or PROD version override. Ordinary PR validation and Pages DEV or
feature previews use the application source stamps and never claim PROD identity.
Production rejects validation-mode overrides. Vite passes build mode explicitly
so --mode debug cannot evade the production guard.

Only the production path injects the tag-derived PROD version and emits
release.json with version/sourceTag/full SHA. Pages must permit read access to
canonical GitHub tags. Post-push verification checks the actual deployment identity.

### Production verification and external integration prerequisites

A historical GitHub check observed on DEV.10 was emitted by app
`cloudflare-workers-and-pages`, project `gtar-web`, deployment
`214ccb9b-aa78-456c-b3ab-4af9f70b4312`, full SHA
`bad302b79a91e422bcb485a3f2b5f4020ec21417`. Its summary labels preview URLs and has
**no explicit production marker**. Generic check success is never PROD proof.

The stronger implemented signal is the authenticated Cloudflare Pages read API.
Preflight and pre-push require project `gtar-web`, GitHub source matching
the owner/name in `.github/release_repository.cjs`, production branch `main`, and production Git builds enabled.
Verification polls the current canonical deployment (up to 40 reads, 15 seconds
apart), then reads that deployment by ID. Required fields: matching project ID
and name; explicit `environment=production`; GitHub source; `github:push` trigger;
branch main; exact full SHA; clean commit; deployment not skipped; successful
final deploy stage; and creation time strictly after the recorded push-start
boundary. The deployment must still be canonical. This also binds new production
proof to a new main push, because preflight forbids main already at the checkpoint.
It checks immutable Pages deployment `release.json` against the computed version,
source tag and full SHA and rechecks `main` at the exact SHA with the candidate
PROD tag still absent. Only then is `VERIFIED_PROD` emitted. Any missing API field/credential, stale/preview/manual deployment,
untrusted project/source, failed build, or runtime mismatch fails closed.

Environment protection, read/push secret provisioning, Pages production-branch
settings and API payload availability require separate operator verification.
Repository tests do not prove live configuration. Configure the above settings
and run the reviewed controller's dry run; a failed gate is not permission to
bypass it. Cloudflare remains the deployment producer; this read API verifier
adds no second deployment mechanism.

Promotion followed by insufficient/failed verification reports
`PROD_PROMOTED_BUT_UNVERIFIED` and fails the workflow. Preserve actual refs and
investigate deployment/identity evidence. Never auto-rollback main or tags.

### Repository identity and owner-only controller installation (#466)

`.github/release_repository.cjs` defines GitHub owner, repository name, numeric
repository ID and tag-authority URL once. The identity helper and Cloudflare
project/deployment checks consume this contract. Cloudflare still compares
owner/name independently because that is its Git source payload. Actions must
provide `GITHUB_REPOSITORY_ID` equal to the contract ID; missing or different IDs
fail closed. Environment variables cannot override canonical tag authority.
The runtime contract includes the repository file alongside both helper files.
Manual preview dispatch overlays all three files and Vite from the dispatch SHA.


Install the approved controller and workflows through a separate owner-authorized
main change. Preserve main's web tree, bindings, historical tags and migrations.
Account for the production build trigger and verify existing live identity
after installation. Reconcile main into dev with ancestry preserved before A1.

## R2 version scheme and owner-only controller bootstrap (#439)


Historical v1.0 DEV mappings remain v1.1.(base + iteration), except v1.0.145-dev.3, which maps to v1.2.0. New
v1.1.B-dev.N maps to v1.2.(B + N), next baseline v1.1.(B + N)-dev.0. B may be zero;
N must be positive to compute PROD; N=0 has no PROD mapping. For example v1.1.0-dev.1 gives v1.2.1 and next
v1.1.1-dev.0. Arithmetic must be safe integers without leading zeroes.
DEV ordering compares scheme minor, base and iteration; PROD ordering compares minor then patch. Thus v1.2.0
exceeds historical v1.1.145 despite its smaller patch. The R2 mapping remains
permanent for runtime identity and baseline reconciliation, not a reusable
permission to promote another old-scheme checkpoint.
