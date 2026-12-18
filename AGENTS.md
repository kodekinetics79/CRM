# Wimblo engineering guidance

Wimblo is a modular multi-tenant CRM for nonprofits and other organizations. The legacy nonprofit evaluator is synthetic and isolated; do not move real records or credentials into it. Use the production PostgreSQL runtime for customer functionality.

## Required delivery order

Before any feature work, reconcile the actual branch, pending changes, PR and CI with `docs/engineering/delivery-order.json`. Run `npm run check:delivery-order`, then `npm run check:delivery-order -- --start <milestone-id>`. Start/resume only the first eligible milestone; complete prerequisites before dependent work. If an eligible prerequisite is locally verified but unmerged, anchor the dependent branch to that exact candidate and hold the dependent merge until its prerequisite is integrated. Default to one active milestone; parallel slices must be explicitly authorized and have non-overlapping ownership. Change the roadmap/dependencies only through a reviewed plan.

Use the following dedicated capabilities whenever available (the repository rules still apply if the skills are not installed):

- **wimblo-development-sequencing** — current-state reconciliation, dependency admission, priority and workstream coordination.
- **wimblo-module-delivery** — approved workflow and acceptance criteria, test-first domain/data, service/API, UI, integration and verification, preserving financial and tenant invariants.
- **wimblo-release-assurance** — evidence-based integration, staging acceptance, recovery and release gates; use the existing CTO module-hardening skill for independent module verdicts.

Record evidence file references and actual state transitions in the ledger. A locally verified candidate is not integrated, an integrated module is not accepted, and accepted staging is not a released product. Use `--merge <milestone-id>` or `--release <milestone-id>` before those actions; the checker verifies recorded dependency state and evidence paths only, not the truth of CI, acceptance or operational evidence. Independently verify those gates and permissions. Never advance the ledger to make a check pass.

## Development and review

- Read the applicable implementation plan, current code, and operations runbook before changing behavior. Use a narrow, reversible branch and preserve existing unmerged work. Avoid an application rewrite or new dependency unless an existing pattern cannot solve the problem.
- Use test-driven development and systematic debugging: reproduce failures, make the smallest root-cause fix, verify the regression and run the affected suite. For a substantial milestone, get an independent review of correctness, tenant isolation, money, and authorization. Run fresh verification before reporting completion.
- For fundraising, use a finance-domain review and verify exact integer-cent totals, split allocation sums, idempotent posting, pledge balances, receipt and correction history, fiscal calendars, and report classifications. Do not infer a legal tax receipt policy from the software defaults.
- For PostgreSQL, use forward-only migrations for released schemas, least-privilege roles, composite tenant foreign keys, forced RLS, and real PostgreSQL integration tests. Use disposable loopback databases only. Do not migrate an actual tenant during development.
- For UI, use the existing component and API conventions. Test keyboard navigation, responsive behavior, error, empty, loading, and permission states; browser-test real workflows against synthetic data before declaring client acceptance.
- For security, review authentication, MFA, CSRF, authorization, provider callback handling, privacy, secrets, audit and recovery across all affected read/write paths. Do not claim compliance or certification from code alone.
- For release engineering, follow `docs/operations/WIMBLO-CRM-RUNBOOK.md`. Keep build, local tests, real infrastructure verification, CI, merged, deployed, observed and customer accepted as separate states. No production deployment, paid service change, real-data import, external delivery, or live provider activation without the necessary operational authorization and evidence.

## Recommended workflow capabilities

Use the smallest relevant set of available skills at each gate, rather than loading every skill for every module. The persistent delivery workflow is:

- **Planning/implementation:** Superpowers (`using-superpowers`, `writing-plans`, `test-driven-development`, `systematic-debugging`, `using-git-worktrees`, `dispatching-parallel-agents`, `requesting-code-review`, `verification-before-completion`); Ponytail for reuse, simplicity and no speculative dependencies. Preserve the dependency ledger and approved module scope.
- **Data/security:** PostgreSQL schema and query review (real PostgreSQL regression, restore and concurrency); Codex Security threat model/diff review where available and authorized. For payments, consent and fundraising, independently review domain invariants, failure/replay and privacy before integration.
- **Product UI:** Superdesign when an authorized, working session is available; existing Wimblo design tokens, Unslop and Humanize UI Copy for targeted polish; Accessible Product Motion only for an actual motion feature. Real desktop/mobile/keyboard browser journeys are required for acceptance; use synthetic test accounts/data and never upload private code/data to an unapproved design or analytics service.
- **Release:** CTO Module Hardening plus Wimblo Release Assurance for gate verdict, SDET and domain/enterprise review, CI, provider-backed recovery, staging UAT and approved promotion. Follow the runbook; never treat local or sandbox checks as production certification.
- **RFQ:** RFQ Deep Reading, RFQ Pursuit Director, Proposal Win Strategy and Proposal Evaluator Review for a verified source solicitation and evidence matrix. Keep bid-specific commitments separate from universal product code; do not claim an unverified module, live integration or acceptance in a proposal.
