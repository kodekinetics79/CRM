# Grants Pack v1 (multi-tenant SaaS runtime)

Status as of 2026-12-11: implemented on branch `fix/audit-wave-1`, verified only by unit tests on scripted fake database pools, one full-suite run and one read-through SQL review. **Migration 23 and every grants SQL statement have never run on a real PostgreSQL.** Do not enable the pack for a tenant holding real grant data until the checks in "Before first use" pass.

The design contract is `docs/superpowers/plans/2026-12-11-grants-pack-v1.md`. Where this document and the plan differ, the code is the source of truth. The legacy single-tenant SQLite grants code (`server/grantOperations.js`, `src/features/Grant*.jsx`) is untouched and unrelated.

## What it is

Mounted at `/api/grants` by the web process (`server/production/app.js`). The module key is `grants` and it depends on `core` only. A disabled pack exposes no navigation and every route answers 403 `MODULE_UNAVAILABLE`. A suspended or retiring pack allows reads and refuses writes.

| Area | Behaviour |
|---|---|
| Grant applications | Funder (must be an existing **Organization** party), per-grant currency, requested amount, deadline, stage pipeline: prospect, preparing, submitted, awarded, declined, closed. The database trigger enforces the transition graph; the service enforces roles and reasons. |
| Awards | Recorded on the move to awarded (amount, decision date, optional award period). Amendments need a reason and cannot go below the total of active gift links. |
| Milestones | Application, report and agreement kinds with an owner (active owner/admin/staff only), due date, optional reminder. Completion needs evidence: a registered document of the matching category in final or submitted status, a completion date not before the evidence date, a reference and an explicit confirmation. Completed milestones are frozen; reopening needs a reason. |
| Evidence documents | A register, not file storage. Either an active `object_metadata` revision (hash comes from the catalog) or an external location with a staff-supplied SHA-256 (`integrity_basis='staff_supplied'`, weaker than the legacy byte re-hash). Admin-visibility documents and milestones stay hidden from non-admins. Archive instead of delete. |
| Gift links | Optional soft link from a grant to a Fundraising gift by id (no foreign key, no writes to fundraising tables). Reconciliation is computed live and flags drift (gift missing, not posted, amount, party, currency or type changed). |
| History | Append-only `grant_events`. No DELETE privilege exists on any grants table. |
| Reports | `grants` and `grant_milestones` datasets in the CRM report engine. A role filter hides admin-only milestones from non-admins in execute, export and dashboard. |
| Reminder job | `grants.milestone_reminder` creates a CRM task on the funder party when a milestone with `reminder_days_before` is due. Suppressed when the pack is not enabled for jobs, the milestone is no longer open or current, or the owner is no longer eligible. |
| Summary | `GET /api/grants/summary`: pipeline by currency and stage, decisions in the last 365 days, milestone counts, next ten milestones. Never sums across currencies. |

Routes (all under `/api/grants`): `GET|POST /`; `GET /summary`; `GET /milestones`; `GET|PATCH /milestones/:id`; `POST /milestones/:id/complete|reopen`; `POST /documents/:id/archive`; `POST /gift-links/:id/unlink`; `GET|PATCH /:grantId`; `POST /:grantId/stage|reopen|award|documents|milestones|gift-links`; `GET /:grantId/reconciliation`. Writes need a tenant session, CSRF token, recent authentication and the `grants` write capability. Reopen-type grant transitions and document archive are owner/admin only.

## Not in v1

Importing legacy SQLite grants data (needs its own reconciled conversion plan), file upload or download, government grant forms, funder portals or submissions, email or calendar reminders, budgets and expenditure tracking, co-funding, currency conversion, milestone templates, and any write into fundraising tables. A grant with no funder or a person funder cannot be entered.

## Before first use

1. On a disposable PostgreSQL 17 database run `npm run verify:postgres-foundation` and `npm run verify:postgres-boundaries`. The grants integration files are `tests/integration/production-grants-{schema,api,reporting}-postgres.test.js`; they have never run.
2. Back up, then run `npm run migrate:saas:production` from an operator environment. Check production data against the migration-19 duplicate-detection SQL first (see the runbook).
3. An owner or admin enables the pack with `POST /api/modules/grants/enable`.

## Known limits and open decisions

- Evidence integrity is weaker than legacy (no byte re-hash) until an upload/download pipeline exists.
- Linking a gift reads it through the Fundraising service and then inserts the link in a separate transaction, so a gift voided at the same instant can still be linked; reconciliation flags it afterwards.
- A grant's currency cannot change once it has any gift-link row (including unlinked ones).
- Reopening a milestone is allowed on a declined grant, which then cannot be edited or completed until the grant is reopened.
- The milestone completion lookup `completion_document_id` has no index; fine at small volume.
- Decisions taken by default and open to the product owner: close-out blocked by open milestones, opt-in reminders, role-filtered report engine, per-grant currency, organization-only funders.
