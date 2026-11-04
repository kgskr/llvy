## Why

Codex Security scan `ed4196b0-0a96-410c-a233-aa894da68f5f` reported three issues in the initial MVP: forwarded-header login throttle bypass, unbound Blob cleanup, and excessive replay-derived database work. This change records the current implementation of those controls and the subsequent shared-budget and abandoned-upload cleanup additions.

## What Changes

- Enforce login attempts per Vercel-normalized client IP with shared Postgres fixed-window counters; reject production login when trusted identity is unavailable.
- Bind Blob token issuance and `/api/process` fetch/cleanup to Postgres upload reservations with an unguessable id and nonce.
- Apply the shared reservation policy consolidated in `blob-processing-ownership`. The account-limit increase from the current ten to thirty is owned by `add-web-multi-replay-upload`; this change does not independently set a conflicting ceiling.
- Reconcile expired uploads through a daily authenticated maintenance route, preserving every Blob referenced by a stored game.
- Bound each maintenance Blob list/delete wait to five seconds and stop admitting further cleanup rows after a fifty-second monotonic batch budget, retaining partial progress and retryable claims without promising a database execution deadline.
- Bound participant count, input JSON size/depth, retained diagnostic fields, and ingestion work before transactions.
- Reject replay PUUID, Riot game name and tag line exceeding 512 UTF-8 bytes each before database writes, preserving the existing web/desktop invalid-replay failure and audit paths.
- Bound normalized game version and champion text to 256 UTF-8 bytes and original filenames to 1,024 UTF-8 bytes before storage, independently of diagnostic JSON limits.
- Cover identity selection, atomic budgets, binding replay, safe deletion, parser limits, and cleanup recovery with regressions.

## Capabilities

### New Capabilities

- `access-control-hardening`: verified-client identity, shared login throttling, and missing-identity rejection.
- `blob-processing-ownership`: pending upload binding, reservation budgets, consumed-binding protection, and expired-upload reconciliation.
- `replay-ingestion-resource-limits`: parser, transaction, and diagnostic storage budgets.

### Modified Capabilities

Implemented requirements are consolidated in `openspec/specs`. Later Discord authentication replaced shared-password login and session-scoped upload allowances. The already-consolidated shared-budget requirement is excluded from this change's active `ADDED` delta without deleting the main requirement. This change remains active because tasks 6.9 and 6.10 still require production verification and its remaining deltas need a pre-archive reconciliation.

## Impact

- **Code**: login actions, `login-throttle.ts`, `trusted-client-ip.ts`, `request-budget.ts`, upload/token/process/maintenance routes, pending-upload store, expired-upload cleanup, parser, ingestion, auth, schema, and tests. The process-local `rate-limit.ts` is removed.
- **Data**: Postgres `pending_uploads`, `request_budgets`, and the cleanup claim timestamp.
- **API**: `/api/uploads` returns the binding and access mode; token/process requests present it. The maintenance endpoint uses `CRON_SECRET` instead of a session cookie.
- **Operations**: deploy the matching Drizzle migrations, environment variables, and daily Cron configuration. Current local code is not evidence that these later changes are deployed.
- **Validation**: local PostgreSQL-compatible integration tests and mocked Blob operations cover the controls. Earlier live upload/cleanup evidence is available in Git history; current Cron and shared-budget production behavior still needs separate verification.
