# Fundraising Pack v1 (multi-tenant SaaS runtime)

Status as of 2026-12-11, read from the working tree on branch `fix/audit-wave-1` (the files named below are uncommitted):

- Implemented in code and covered by unit tests that use scripted fake database pools.
- **Never run against a real PostgreSQL.** The integration tests were written but have not been executed anywhere. See "Verification status".
- Not deployed, not accepted by any customer, not observed in production.

This pack belongs to the PostgreSQL SaaS runtime (`server/production/`). It is separate from the legacy SQLite nonprofit evaluator, which keeps its own gift, pledge and receipt features and is not touched by this pack. The pack does not read, write or migrate the legacy `gift_ledger` and `gift_allocations` tables.

The design contract is `docs/superpowers/plans/2026-12-11-fundraising-pack-v1.md`. Where this document and the plan differ, the code is the authority; the plan's header still says "plan, not built", which is out of date.

## What it does

Mounted at `/api/fundraising` by the web process (`server/production/app.js`). The module depends on `core` only (`CAPABILITY_CATALOG` in `server/production/moduleService.js` and migration 22).

| Area | Behaviour |
|---|---|
| Settings | One row per tenant: base currency (one currency per tenant, no conversion), fiscal-year start month (default 7), and whether gifts queue an acknowledgement task. Optimistic versioning. |
| Campaigns and designations | Create, list, update with `expectedVersion`. Designations can have a parent (cycle check in the service). |
| Gifts | Create with an `Idempotency-Key` header, correct, void, refund, acknowledge. Each gift has 1 to 100 allocations to distinct designations whose amounts sum exactly to the gift amount. Money is integer minor units (cents) throughout. Every state change writes an append-only event row. |
| Pledges | Create, list, get, update. The instalment schedule is derived at read time, not stored. A gift linked to a pledge must be from the same donor and cannot take total received past the pledge amount. |
| Receipts | Receipt profile approval, prepare, issue, void, reissue, list, get. Print and hand-signed confirmation only; numbers are per tenant, gapless, formatted prefix plus eight digits (for example `R-00000001`). |
| Giving summary | `GET /api/fundraising/summary` grouped by campaign, designation, fiscal year or month, and a donor summary at `/parties/:partyId/summary`. Only posted gifts count; fee payments are excluded unless `includeFees` is set. |
| Report datasets | `gifts` and `pledges` datasets in the CRM report engine (`server/production/crmReportingService.js`). A dataset is hidden when the fundraising module is not readable. |
| Acknowledgement job | When the setting is on, creating a gift enqueues a `fundraising.acknowledgement_task` job in the same transaction. The worker turns it into one CRM task for the person who recorded the gift. Nothing is sent to any provider: no email, SMS, PDF or payment call. |

Route list (all under `/api/fundraising`): `GET|PUT /settings`; `GET|POST /campaigns`, `PATCH /campaigns/:id`; `GET|POST /designations`, `PATCH /designations/:id`; `GET|POST /gifts`, `GET /gifts/:id`, `POST /gifts/:id/corrections|void|refund|acknowledgement`; `GET|POST /pledges`, `GET|PATCH /pledges/:id`; `GET /parties/:partyId/summary`; `GET /summary`; `GET|POST /receipt-profile`; `GET|POST /receipts`, `GET /receipts/:receiptId`, `POST /receipts/:receiptId/issue|void|reissue`.

## Roles

Every request needs a tenant session. Write routes also need a CSRF token, recent authentication, and the `fundraising` module enabled for writes (and `core` too, because the service re-checks both). A disabled pack refuses every route with `MODULE_UNAVAILABLE`; a suspended pack allows reads and refuses writes.

| Role | Can do |
|---|---|
| `viewer` | Read only. |
| `staff` | Everything except the owner/admin list: create and correct gifts, void, acknowledge, campaigns, designations, pledges, prepare, issue, void and reissue receipts. |
| `admin`, `owner` | Everything staff can, plus: save settings, approve the receipt profile, and refund a gift. |

CSV export of gifts or pledges is not a fundraising route. It goes through the CRM export (`/api/crm/exports`), which is owner/admin only.

## First-run setup for a tenant

Preconditions: the database is migrated to schema 22 (migration 22 is uncommitted today and no provider database is known to be at 22), the tenant exists (see "Provisioning an additional tenant" in the operations runbook), and the worker is running if acknowledgement tasks are wanted.

1. An owner or admin enables the pack: `POST /api/modules/fundraising/enable` with the current module `version` (0 when never enabled) and a `reason` of 3 to 500 characters. `core` must already be enabled.
2. An owner or admin saves settings: `PUT /api/fundraising/settings` with `baseCurrency`, `fiscalYearStartMonth`, `acknowledgementTaskEnabled` and `expectedVersion` (0 for the first save). Until settings exist, creating a campaign, gift or pledge is refused. The currency cannot be changed once any gift, campaign or pledge exists.
3. Create at least one designation (`POST /designations`). A gift needs at least one allocation.
4. Optionally create campaigns.
5. To issue receipts, an owner or admin approves the receipt profile: `POST /receipt-profile` with organization name, address, tax identifier, signature label, `approved: true` and `expectedProfileVersion` 0. Profiles are append-only; each approval is a new version.
6. Record gifts with `POST /gifts` and an `Idempotency-Key` header (1 to 200 printable characters). Replaying the same key with the same body returns the original gift; the same key with a different body is a conflict.

If acknowledgement tasks are on and the module is later suspended, queued jobs fail with `MODULE_SUSPENDED` and are retried or dead-lettered instead of being silently completed; check the dead-letter aggregate (runbook, incident actions).

## Rules summary

The full rule set is section 2 of the plan. The items marked (code) were checked against the source for this document; the rest are as written in the plan and are covered by unit tests I did not re-read.

- Gift states: `posted` to `voided` or `refunded`, both terminal, a reason required. Totals count only posted gifts.
- Allocation sum must equal the gift amount. The service refuses an unbalanced set before writing (code: `validateAllocations`), and the database enforces it again with a deferred constraint trigger. Because a deferred failure at COMMIT is reported by the pool as an ambiguous commit, the repository runs `SET CONSTRAINTS ALL IMMEDIATE` as the last statement of the gift transaction so the failure is an ordinary invalid-input error inside the transaction (code: `createGift`, migration 22 comment).
- Gift currency must equal the tenant base currency (code: `createGift`).
- Create is idempotent per tenant by key and request hash (code).
- Corrections apply to posted gifts only, need a reason, store before and after in the event, and are refused when the gift has an issued receipt (plan).
- A gift's acknowledgement is allowed once, not for voided, refunded or fee-payment gifts (code: `assertAcknowledgeable`).
- Receipts: the profile must be approved; prepare needs a posted, non-fee gift whose allocations reconcile; the snapshot and its SHA-256 are immutable; issue needs `printed` and `handSigned` both true, channel `print`, an issue date not in the future and on or after the gift date; the number is assigned at issue; one issued receipt per gift; void needs a reason; reissue only from a voided receipt (plan, with the issue-date and `print` rules checked in `fundraisingReceipts.js`).
- Receipts are staff-reviewed records only. The snapshot states `taxDeductibility: "Not determined"`; the pack does not decide deductibility or provide a legal tax receipt.
- Acknowledgement job: the task id equals the job id, so a retry finds its own task and reports `replayed: true` (code: `fundraisingJobs.js`). Suppressed, with no task, when the gift is missing, not posted, already acknowledged, or the recorder is no longer an active member.
- Tenant isolation: forced row-level security on all ten tables plus an explicit `tenant_id` predicate in every statement (code: `fundraisingRepository.js` header comment and migration 22).

## Annual employee receipts (migration 24)

One receipt per employee (party), calendar year and currency, covering that person's posted payroll gifts (`giftType` `employee_giving`, payment method `payroll`) dated inside the year. Code: `server/production/fundraisingAnnualReceipts.js`, routes in `fundraisingReceiptRoutes.js`, tables `fundraising_annual_receipts` and `fundraising_annual_receipt_gifts`.

- Lifecycle is the individual receipt lifecycle: prepare (frozen snapshot plus SHA-256, gift list stored in `fundraising_annual_receipt_gifts`), issue (print and hand-sign both confirmed, issue date nonfuture and on or after the last gift date), void, reissue. A prepared receipt may also be voided (it keeps a null number), which is how a stale draft is discarded.
- Numbers come from the same per-tenant counter and series as individual receipts (`R-00000001`), so the series stays gapless across both kinds.
- A gift can be in at most one prepared or issued receipt of either kind. The individual flow refuses a gift in a prepared or issued annual receipt, annual preview reports blockers (and prepare refuses) for gifts already in an individual or annual receipt, and gift correction, void and refund are refused while the gift is in an issued annual receipt (void the annual receipt first). The database backs this with an issue-time trigger (overlap and totals checks) and a partial unique index on issued receipts per party, year and currency.
- Limits: one currency per receipt, at most 10,000 gifts, snapshot at most 1 MB. The preparation digest sent on issue is the receipt's `snapshotSha256`; issue re-derives the gift set and refuses with a conflict if it changed.
- Routes under `/api/fundraising`, read for any fundraising reader and write for owner, admin and staff: `GET /annual-receipts/preview`, `GET /annual-receipts`, `GET /annual-receipts/:annualReceiptId`, `POST /annual-receipts`, `POST /annual-receipts/:annualReceiptId/issue`, `.../void`, `.../reissue`.
- Deviation from the plan: there is no Employee category rule; eligibility is the gift type and payment method above, because the gift model has no employee category.
- Verification status: unit tests cover the service, routes and migration text. `tests/integration/production-fundraising-annual-receipts-postgres.test.js` is wired into `verify:postgres-boundaries` but has never been run against a real PostgreSQL server, so the migration, its triggers and the upgrade from version 23 are unproven there.

## Deferred (not in v1)

Recurring gifts and recurring-gift processing, hosted checkout and any payment provider, peer-to-peer fundraising, soft credits, tributes, matching-gift tracking, partial refunds, gift import (including from the legacy evaluator), receipt email and PDF, multi-currency and exchange rates, and a dedicated fundraising CSV export. The user interface is outside this document; a test file for it exists (`tests/production-fundraising-ui.test.js`) but the UI was not examined here.

## Verification status

Honest summary: **nothing about this pack has been observed running against PostgreSQL.**

| Evidence | State |
|---|---|
| Unit tests on scripted fake pools | Written: `tests/production-fundraising-{rules,service,routes,receipts,receipt-routes,reporting,jobs,migration}.test.js`. They cannot show that real SQL, constraints, triggers or row-level security behave as intended. Their pass state was not re-run for this document. |
| Integration tests on a real PostgreSQL | Written, **never run**: `tests/integration/production-fundraising-{schema,api,receipts,reporting}-postgres.test.js`. They are listed in `npm run verify:postgres-boundaries` and in the CI workflow (uncommitted), so the first CI run would be their first run. |
| Foundation verifier | `scripts/postgres-foundation-verify.mjs` has a new `fundraising pack` step group (settings and module setup, a two-allocation gift, an unbalanced allocation set refused inside the transaction with the pool surviving, cross-tenant read refused, receipts `R-00000001` then `R-00000002`, acknowledgement job run twice with the second reported as replayed). It needs a loopback PostgreSQL 17 and was **never run**. It was only syntax-checked (`node --check`), and `tests/postgres-foundation-verify-wiring.test.js` only reads its source text to confirm the steps and wiring exist. |
| Deployment, provider, customer | None. No tenant has used the pack. |

Known untested or unconfirmed points:

- Migration 22 has never been applied to a real database by anything recorded here, including its widened `crm_saved_reports` check and the catalog update.
- Concurrency claims in the plan (gapless numbering under load, one issued receipt per gift, pledge over-fulfilment race) rest on the integration tests that have not run.
- The report datasets and giving summary have not been exercised under non-UTC session time zones against a real database.
- The worker loads the fundraising repository dynamically; if that module is missing it logs `worker_fundraising_unavailable` and does not register the acknowledgement handler, leaving such jobs queued (code: `loadFundraisingRepository` in `server/production/worker.js`).
