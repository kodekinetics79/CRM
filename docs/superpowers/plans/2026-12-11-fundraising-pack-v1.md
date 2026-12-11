# Fundraising pack v1 — implementation contract

Status: backend implemented 2026-12-11 on branch `fix/audit-wave-1` (migration 22, repository, service, routes, receipts, reporting, job) and passing unit tests on scripted fake pools only; never run against a real PostgreSQL. The migration is 22, not the number named below. UI in progress. See docs/operations/FUNDRAISING-PACK-V1.md for verification status.
Runtime: new multi-tenant PostgreSQL runtime (`server/production/*`, `src/production/*`). The legacy SQLite nonprofit app is untouched and nothing legacy is deleted.
Legacy rule sources to keep parity with: `server/receipts.js`, `server/financialCorrections.js`, `server/app.js` (lines ~56, 165-170, 319-322), `src/phaseTwo.js:11-31` (pledgeSchedule), `src/lib.js:17-31,80-102` (fiscalYear, totals), `server/recordLookups.js:15-20`.

## Decisions taken (product owner may reverse)

1. Fundraising depends on `core` only. The catalog currently says `['core','membership']` and no membership pack exists, so nonprofits could not enable it. Migration updates `module_catalog` and `moduleService.js`.
2. Staff may create, correct, void and acknowledge gifts and run the receipt lifecycle (legacy parity). Refund, settings, receipt profile and CSV export are owner/admin only. All writes need CSRF and recent authentication.
3. One currency per tenant in v1 (the tenant base currency). No FX.
4. A refunded or voided gift drops out of every total (as-of-now view).
5. Annual employee receipts, recurring gifts, hosted checkout, peer fundraising, soft credits, tributes, matching, partial refunds, gift import, receipt email/PDF are deferred. Nothing is sent to any provider in v1.

## 1. Data model (one migration, next free number when written; at time of writing the tail is 21, so this is 22)

Common rules for every table: `tenant_id uuid NOT NULL` leads every PK, FK and index. RLS enabled AND forced with the `_tenant_isolation` policy pattern used by migration 13-16 tables. Actor columns use composite FK `(tenant_id, x_identity_id)` to `wimblo_platform.memberships`. Money is `bigint` named `*_cents` (minor units) plus `currency char(3)` with CHECK `^[A-Z]{3}$`. Mutable rows carry `version int NOT NULL CHECK (version>=1)`. Timestamps are timestamptz, business dates are `date`. Grants and `roles.js` TENANT_TABLES updated. Never edit migrations 1-21.

1. `fundraising_settings(tenant_id PK, base_currency, fiscal_year_start_month smallint 1..12 DEFAULT 7, acknowledgement_task_enabled bool DEFAULT false, version, created_at, updated_at, UNIQUE(tenant_id, base_currency))`.
2. `fundraising_receipt_profiles(tenant_id, profile_version int, organization_name, address, tax_identifier, signature_label, custom_footer, approved_by_identity_id, approved_at, PK(tenant_id, profile_version))`. Append-only.
3. `fundraising_receipt_counters(tenant_id PK, prefix text DEFAULT 'R-' CHECK ^[A-Z0-9-]{1,10}$, next_number bigint >=1)`.
4. `fundraising_campaigns(campaign_id uuid, name 1..250, campaign_type CHECK in (annual,capital,major_gifts,planned_giving,matching_gifts,peer_to_peer), goal_cents >=0, currency, start_date, end_date CHECK >= start_date, status CHECK in (planned,active,completed), description <=8000, version)`. FK `(tenant_id,currency)` -> settings `(tenant_id,base_currency)`.
5. `fundraising_designations(designation_id, name, department, parent_designation_id, account_code 1..100, description, status CHECK in (active,inactive), version)`. Self FK `(tenant_id,parent_designation_id)`, CHECK parent <> self. Deeper cycles blocked in the service (recursive CTE under FOR UPDATE).
6. `fundraising_pledges(pledge_id, party_id, name, amount_cents 1..1e12, currency, start_date, installments 1..120, frequency CHECK in (monthly,quarterly,annual), designation_id, campaign_id, status CHECK in (active,paused,cancelled), notes, created_by_identity_id, version, UNIQUE(tenant_id,pledge_id,party_id))`. FKs to parties, designations, campaigns, settings currency. Trigger makes `party_id` immutable.
7. `fundraising_gifts(gift_id, party_id, gift_date date, amount_cents 1..1e12, currency, gift_type CHECK in (cash,in_kind,grant,fee_payment,employee_giving,sponsorship), payment_method CHECK in (check,cash,credit_card,ach,payroll,in_kind), gift_kind CHECK in (one_time,recurring,pledge_payment,matching,planned) DEFAULT one_time, status CHECK in (posted,voided,refunded), status_reason, status_changed_at, refund_date date, campaign_id, pledge_id, external_ref 1..200, notes, acknowledged_on date, acknowledgement_channel CHECK in (email,phone,meeting,post), acknowledgement_notes, idempotency_key 1..200, request_sha256 char(64), recorded_by_identity_id, version, created_at, updated_at)`.
   Constraints: `UNIQUE(tenant_id,gift_id,currency)` (allocation FK target); `UNIQUE(tenant_id,idempotency_key)`; FK `(tenant_id,pledge_id,party_id)` -> pledges; FK `(tenant_id,currency)` -> settings; `CHECK ((gift_type='in_kind')=(payment_method='in_kind'))`; `CHECK ((status='refunded')=(refund_date IS NOT NULL))`; `CHECK (status='posted' OR status_reason IS NOT NULL)`; `CHECK (pledge_id IS NULL OR gift_type NOT IN ('in_kind','fee_payment'))`; `CHECK (acknowledged_on IS NULL OR acknowledged_on >= gift_date)`.
8. `fundraising_gift_allocations(gift_id, designation_id, amount_cents >0, currency, PK(tenant_id,gift_id,designation_id))`. FK `(tenant_id,gift_id,currency)` -> gifts (inherits currency); FK to designations. A `DEFERRABLE INITIALLY DEFERRED` constraint trigger on gifts and allocations enforces SUM(allocations)=gift amount at commit (ERRCODE 23514).
9. `fundraising_receipts(receipt_id, gift_id, party_id, status CHECK in (prepared,issued,voided), receipt_number, profile_version, snapshot jsonb (<=1MB), snapshot_sha256, monetary_cents, currency, issue_date, issue_channel CHECK in ('print'), printed bool, hand_signed bool, prior_receipt_id, reissue_reason, void_reason, prepared_by_identity_id, issued_by_identity_id, voided_by_identity_id, version, created_at)`.
   Constraints: `UNIQUE(tenant_id,receipt_number)`; partial `UNIQUE(tenant_id,gift_id) WHERE status='issued'`; partial `UNIQUE(tenant_id,prior_receipt_id) WHERE status='issued'`; `CHECK ((status='prepared')=(receipt_number IS NULL))`; FK to profiles. Trigger freezes snapshot, snapshot_sha256, gift_id, party_id, prior_receipt_id, and receipt_number once set.
10. `fundraising_events(event_id, target_type CHECK in (settings,campaign,designation,pledge,gift,receipt), target_id, action 1..120, actor_identity_id, details jsonb, at)`. Append-only (trigger + SELECT/INSERT grants only). Single history table for gifts and receipts; corrections store before/after, changed fields and reason in `details`.

Other DDL in the same migration: re-create the `crm_saved_reports` dataset CHECK to add `gifts` and `pledges`; `UPDATE wimblo_platform.module_catalog SET dependencies='["core"]' WHERE module_key='fundraising'`.

Indexes (all lead with tenant_id):
- gifts: `(party_id, gift_date DESC) INCLUDE (amount_cents,status,gift_type)`; `(gift_date) INCLUDE (amount_cents,status,gift_type,campaign_id)`; `(campaign_id,gift_date) WHERE campaign_id IS NOT NULL`; `(pledge_id) WHERE pledge_id IS NOT NULL`; `UNIQUE (external_ref) WHERE external_ref IS NOT NULL` (legacy: a non-empty reference is unique even on voided gifts).
- allocations: `(designation_id) INCLUDE (amount_cents)`.
- pledges: `(party_id)`, `(status,start_date)`.
- designations: `(parent_designation_id)`, `(name)`.
- campaigns: `(status,start_date)`.
- receipts: `(party_id,created_at DESC)`, `(gift_id)`.
- events: `(target_type,target_id,at DESC)`.

Roles: add all 10 tables to TENANT_TABLES. Append-only (SELECT, INSERT): events, receipt_profiles. Mutable, no DELETE: settings, counters, campaigns, designations, pledges, gifts, receipts. Allocations: full CRUD (a correction replaces them). Legacy `gift_ledger`/`gift_allocations` are NOT reused and stay untouched (the legacy runtime still writes them).

## 2. Rules

- Gift states: posted -> voided (reason required); posted -> refunded (reason required; `refundDate` on or after gift date, not in the future). Both terminal. Every transition writes a `fundraising_events` row.
- Totals count only `posted` gifts. Fee payments excluded by default (`includeFees=false`). Cash and in-kind reported separately.
- Allocations: 1..100 per gift, distinct designations, positive integer cents, sum equals gift amount exactly (deferred DB trigger), currency equals gift currency (FK). Gift currency must equal tenant base currency.
- Corrections: posted gifts only. Changing party, amount, type, method, date, campaign, allocations, external ref or pledge requires a reason (1..2000 chars) and records before/after in an event. Refused with 409 when the gift has an issued receipt. After acknowledgement the donor and type cannot change.
- Pledges: schedule is derived, not stored. Port `pledgeSchedule` from `src/phaseTwo.js:11-31` exactly (base = floor(amount/n), remainder cents to earliest instalments, due dates clamp to month end, payments applied in date order, instalment status one of Received, Cancelled, Paused, Overdue, Partially received, Scheduled). Linked gifts: same donor (FK), monetary, posted, dated on or before asOf. received + new <= pledge amount, checked under a pledge `FOR UPDATE` lock. Pledge amount cannot drop below received. Void/refund reopens the balance.
- Receipts: owner/admin must first approve a receipt profile. Prepare: gift posted, not fee payment, allocations reconcile; in-kind needs a description and is valued 0; sponsorship needs a benefits description and `benefitValueCents` (explicit 0 allowed). Snapshot and SHA-256 immutable. Issue: digest must match, issue date not in the future and on/after gift date, channel `print`, `printed` and `handSigned` both true, one active issued receipt per gift, number assigned at issue via `UPDATE fundraising_receipt_counters ... RETURNING` (tenant-gapless, format prefix + 8-digit zero padded). Void: issued only, with reason. Reissue: only from a voided receipt, at most one issued replacement.
- Acknowledgement: once per gift; not on voided/refunded/fee-payment gifts; date on/after gift date and not in the future.
- Fiscal year labels follow legacy `fiscalYear` (`src/lib.js:17`): start month default 7, label like "2025–2026", or "2026" when start month is 1.
- Money is parsed from decimal strings to integer cents with no floats anywhere.

## 3. API (`/api/fundraising`)

Guards: read = `[requireTenantSession, requireModule('fundraising','read'), readRole]`; write = `[requireTenantSession, requireCsrf, requireRecentAuthentication, requireModule('fundraising','write'), role]`. The service also calls `moduleService.authorize` for `fundraising` and `core` on every call (defence in depth, covers the worker). Disabled pack: every route 403 `MODULE_UNAVAILABLE`. Suspended/retiring pack: GET works, writes 403. Strict zod bodies, unknown keys 400. Errors through `persistenceFail` mapping (INVALID 400, ISOLATION 403, NOT_FOUND 404, CONFLICT 409). Actor identity always from the session, never the body.

Roles: viewer read only; staff everything except the owner/admin list below; owner/admin only: refund, settings PUT, receipt profile POST, CSV export.

- `GET|PUT /settings` body `{baseCurrency,fiscalYearStartMonth,acknowledgementTaskEnabled,expectedVersion?}`
- `GET /receipt-profile`, `POST /receipt-profile` `{organizationName,address,taxIdentifier,signatureLabel,customFooter,approved:true,expectedProfileVersion}`
- `GET|POST /campaigns`, `PATCH /campaigns/:id`, `GET|POST /designations`, `PATCH /designations/:id` (PATCH carries `expectedVersion`; mismatch 409)
- `GET /gifts?partyId&campaignId&status&from&to&limit<=100&cursor`, `GET /gifts/:id` returns `{gift,events,receipts}`
- `POST /gifts` requires an `Idempotency-Key` header (else 400). Body `{partyId,giftDate,amountCents,currency,giftType,paymentMethod,giftKind?,campaignId?,pledgeId?,externalRef?,notes?,allocations:[{designationId,amountCents}]}`. 201 `{gift}`; replay same key + same hash 200 with the original; same key different body 409.
- `POST /gifts/:id/corrections` `{expectedVersion,reason,...fields}`; `/void` `{expectedVersion,reason}`; `/refund` (owner/admin) `{expectedVersion,reason,refundDate}`; `/acknowledgement` `{expectedVersion,acknowledgedOn,channel,notes?}`
- `GET|POST /pledges`, `GET /pledges/:id?asOf`, `PATCH /pledges/:id`
- `GET /parties/:partyId/summary?asOf`
- `GET /receipts?status&partyId&giftId`, `GET /receipts/:id`, `POST /receipts` `{giftId,profileVersion,noncashDescription?,benefitsDescription?,benefitValueCents?,benefitsAssessment?,revenueClassification?}`, `POST /receipts/:id/issue` `{expectedVersion,snapshotSha256,issueDate,channel:'print',printed:true,handSigned:true}`, `POST /receipts/:id/void` `{expectedVersion,reason}`, `POST /receipts/:id/reissue` `{reason,profileVersion,...extra}`
- `GET /summary?groupBy=campaign|designation|fiscal_year|month&from&to&includeFees`

JSON shapes (contract for all agents):
- Gift: `{giftId,partyId,giftDate,amountCents,currency,giftType,paymentMethod,giftKind,status,statusReason,refundDate,campaignId,pledgeId,externalRef,notes,acknowledgement:{acknowledgedOn,channel,notes}|null,allocations:[{designationId,amountCents,currency}],activeReceipt:{receiptId,receiptNumber}|null,recordedByIdentityId,version,createdAt,updatedAt}`
- Pledge: stored fields plus `receivedCents,balanceCents,overdueCents,schedule:[{dueDate,amountCents,receivedCents,balanceCents,status}]`
- Receipt: `{receiptId,giftId,partyId,status,receiptNumber,profileVersion,snapshot,snapshotSha256,monetaryCents,currency,issueDate,channel,priorReceiptId,voidReason,version,createdAt}`
- Donor summary: `{partyId,currency,lifetimeCents,giftCount,firstGiftDate,lastGiftDate,largestGiftCents,currentFiscalYear:{label,totalCents},previousFiscalYear:{label,totalCents},openPledgeBalanceCents,overduePledgeCents}`
- Giving summary: `{groupBy,from,to,currency,rows:[{key,label,giftCount,donorCount,cashCents,noncashCents,totalCents}],totals,basis}`

## 4. Jobs

One job kind: `fundraising.acknowledgement_task`, enqueued with `jobRepository.enqueueInTransaction` inside the gift-create transaction only when `acknowledgement_task_enabled`. Idempotency key `fundraising.ack-task:{giftId}`, payload `{giftId,partyId,giftVersion}`. Handler: suppress unless both `fundraising` and `core` authorize `job` (pattern in `worker.js`); load gift via `fundraisingRepository.getGiftForJob(tenantId,giftId)` and suppress if missing, not posted, already acknowledged, or recorder no longer an active member; else `crmRepository.createTask({taskId: job.jobId, subjectId: partyId, ownerIdentityId: recordedBy, actorIdentityId: recordedBy, title})`. `taskId = jobId` makes a replay detectable (`{outcome:'delivered',replayed:true}`). `getGiftForJob` returns `{giftId,partyId,status,acknowledged,recordedByIdentityId,amountCents,currency,giftDate,version}|null`.

## 5. Reporting (in `crmReportingService.js`)

- Replace the sales-only dataset gate with `DATASET_MODULE = {leads:'sales',opportunities:'sales',gifts:'fundraising',pledges:'fundraising'}` so a dataset is hidden when its pack is not readable.
- New field type `id` (uuid, `eq`/`neq` only, value validated). The engine keeps `tenant_id=$1` first. `contains` keeps `escapeLike` with `ESCAPE '\'`.
- `datePlain` flag on a dataset so `dateRange` and `dashboard` use plain `::date` comparisons when the date column is a SQL `date` (otherwise results depend on the session time zone). Keep the explicit-UTC convention for timestamp datasets.
- `gifts` dataset (table `fundraising_gifts`, date `gift_date` plain): giftType, paymentMethod, giftKind, status, currency, externalRef (text); amountCents (integer); giftDate, acknowledgedOn (plain date); partyId, campaignId, pledgeId (id); createdAt (date). `pledges` dataset (date `start_date` plain): name, status, frequency, amountCents, installments, currency, startDate, partyId, campaignId, designationId, createdAt.
- Giving summary in new `fundraisingSummary.js`: fixed SQL, `tenant_id=$1` on every joined table, posted gifts only, fee payments excluded by default, designation grouping joins allocations, sums read as `::text` and refused unless safe integers.

## 6. Work split and file ownership

No two agents edit the same file. Tests that use a scripted fake pool are required, plus real-Postgres integration tests gated on `WIMBLO_FOUNDATION_VERIFY_PG_URL` following the existing integration-test pattern (they cannot run in this environment; say so).

- **A schema:** migration (next free number), `server/persistence/roles.js`, `server/production/moduleService.js` catalog dependency change, every SCHEMA_VERSION pin, `tests/production-fundraising-migration.test.js`, `tests/integration/production-fundraising-schema-postgres.test.js`.
- **B1 core:** new `fundraisingRules.js`, `fundraisingRepository.js`, `fundraisingService.js`, `fundraisingRoutes.js`, `app.js` wiring, tests `production-fundraising-{rules,service,routes}.test.js`. Scope: settings, campaigns, designations, gifts (create/list/get/correct/void/refund/acknowledge), pledges (with exported pure `pledgeSchedule(pledge,gifts,asOf)` and `fiscalYearLabel(date,startMonth)`), donor summary, `getGiftForJob`.
- **B2 receipts:** new `fundraisingReceipts.js` (repository+service factory `createFundraisingReceiptService({tenantPool,moduleService,clock})`), `fundraisingReceiptRoutes.js` exporting `installFundraisingReceiptRoutes(router,{receiptService,guards})`, tests `production-fundraising-receipts*.test.js`. Scope: receipt profile, prepare/issue/void/reissue, list/get, snapshot hashing, counter numbering.
- **C reporting + job:** `crmReportingService.js` changes in section 5, new `fundraisingSummary.js`, new `fundraisingJobs.js`, handler merge in `worker.js`, tests `production-fundraising-{reporting,jobs}.test.js`.
- **D UI (later wave, after B1/B2 land):** `src/production/*` fundraising screens.
- Nobody edits `crmRoutes.js` or `crmRepository.js`.

Test requirements beyond fakes (written for real Postgres, run later): forced RLS on all 10 tables, composite FK refusal across tenants, deferred allocation-sum trigger, currency mismatch refusal, per-tenant gapless receipt numbers under concurrency, one issued receipt per gift under concurrency, pledge over-fulfilment race, idempotency key unique per tenant, events UPDATE/DELETE refused, report and summary never return another tenant's rows (including under `TimeZone='Pacific/Kiritimati'`), rollback of gift creation leaves no job, migration applies forward on a populated database.
