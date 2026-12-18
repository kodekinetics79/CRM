# Wimblo completion milestone — 2026-12-17

**Status: verified local review candidate; not a production release.**

Integrated the existing hardening/fundraising branch with main, preserving module and synthetic evaluator boundaries. The completion review added receipt/terminal gift consistency at the service and database layer, exact pledge replay and currency guards, fee acknowledgement suppression, tenant provisioning and restore safeguards, trustworthy edge rate limits, and large designation/report catalog support. See the fundraising pack runbook and completion plan for domain details. Project-wide development and review guidance is in `AGENTS.md`.

## Fresh verification

| Gate | Result |
|---|---|
| Application suite | 2,169 passed; 0 failed, 0 skipped |
| Serial process restart | 1 passed; 0 failed, 0 skipped |
| Production PostgreSQL 17.12 boundaries | 44 passed; 0 failed, 0 skipped |
| Production foundation verifier | Passed |
| Legacy PostgreSQL adapter | 85 passed; 0 failed, 0 skipped |
| Production build, bundle provenance, synthetic evaluation build | Passed |
| Test discipline | 0 focused, skipped, or assertion-free tests |
| Runtime dependency audit | 0 reported vulnerabilities |
| Interactive browser acceptance | Blocked: Chromium launch denied by sandbox |
| Remote CI, live restore, deployment and client acceptance | Pending |

All data was synthetic and PostgreSQL was disposable and loopback-only. Dependency audit findings are not a full security certification. The UI tests prove component/API contracts, not manual/browser accessibility conformance.

## Release conditions

1. Require remote CI and independent review of the integrated branch. Verify the real migration ledger before touching an environment: migration 22 was changed on the assumption that the prior work was unmerged and not deployed.
2. Exercise live object-store backup/restore, ingress/proxy configuration, tenant administration, monitoring and rollback against an authorized staging deployment. Validate historical actor memberships before restoring legacy audit data.
3. Walk through desktop/mobile and keyboard workflows using synthetic data; verify expected financial outcomes with a nonprofit finance reviewer.
4. Obtain customer approval for tenant configuration, retention, receipt policy and any provider activation. No legal tax deductibility is inferred, and no payment-provider settlement is implemented.

## Product roadmap — universal nonprofit scope

The production CRM and fundraising pack are a meaningful foundation, but legacy evaluator features are not proof of production SaaS parity. The versioned dependency ledger in `docs/engineering/delivery-order.json` is the authoritative development order and milestone-state record. Run `npm run check:delivery-order` before starting the next module. The following is a high-level scope summary; each milestone has its own security, data and UAT gates:

1. Donor and gift imports with preview, validation, duplicate resolution and reconciliation; year-end and extended receipt/export workflows.
2. Recurring giving, online checkout, processor reconciliation, refunds and donor portal.
3. Grants, programs and outcomes; volunteer/event registration and operational reporting.
4. Consent-aware communications and integrations with customer-controlled accounts.
5. Multi-currency/jurisdictional configuration where justified, plus full accessibility, recovery and release certification.

Do not claim the full universal nonprofit feature set, RFP compliance, or a customer-live product based on this milestone alone.

### Storage recovery follow-up (draft review)

The previous hosted verifier reached the real object-storage gate but failed a retention-date fixture: injected application time and the database UTC date differed. The fixture now derives real expiration from PostgreSQL and preserves the retained object. The new forward migration 23 commits a durable deletion claim before provider removal; hold/retention conflicts, uncertain provider/DB acknowledgements, exact retry and backup/restore of the claim are tested. The store also verifies catalogue installation/tenant identity before provider operations. Readiness counts the actual tenant function allowlist.

Observed on this draft: 2,177 application tests plus one restart test before the final custody identity guard; 15 focused storage tests and 48 real PostgreSQL boundary tests plus all 29 foundation checks after that guard. Build, bundle provenance and test discipline passed during the follow-up. These checks overlap previous evidence. The prior legacy adapter checks passed before this follow-up. The next hosted run must pass the real S3-compatible verifier. Raw metadata creation and custody privilege review remains an open independent release gate; the new application guard is not a full database-role hardening certification. Do not promote or activate provider storage before closure.
