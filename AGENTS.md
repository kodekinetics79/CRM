# Wimblo engineering guidance

Wimblo is a modular multi-tenant CRM for nonprofits and other organizations. The legacy nonprofit evaluator is synthetic and isolated; do not move real records or credentials into it. Use the production PostgreSQL runtime for customer functionality.

## Development and review

- Read the applicable implementation plan, current code, and operations runbook before changing behavior. Use a narrow, reversible branch and preserve existing unmerged work. Avoid an application rewrite or new dependency unless an existing pattern cannot solve the problem.
- Use test-driven development and systematic debugging: reproduce failures, make the smallest root-cause fix, verify the regression and run the affected suite. For a substantial milestone, get an independent review of correctness, tenant isolation, money, and authorization. Run fresh verification before reporting completion.
- For fundraising, use a finance-domain review and verify exact integer-cent totals, split allocation sums, idempotent posting, pledge balances, receipt and correction history, fiscal calendars, and report classifications. Do not infer a legal tax receipt policy from the software defaults.
- For PostgreSQL, use forward-only migrations for released schemas, least-privilege roles, composite tenant foreign keys, forced RLS, and real PostgreSQL integration tests. Use disposable loopback databases only. Do not migrate an actual tenant during development.
- For UI, use the existing component and API conventions. Test keyboard navigation, responsive behavior, error, empty, loading, and permission states; browser-test real workflows against synthetic data before declaring client acceptance.
- For security, review authentication, MFA, CSRF, authorization, provider callback handling, privacy, secrets, audit and recovery across all affected read/write paths. Do not claim compliance or certification from code alone.
- For release engineering, follow `docs/operations/WIMBLO-CRM-RUNBOOK.md`. Keep build, local tests, real infrastructure verification, CI, merged, deployed, observed and customer accepted as separate states. No production deployment, paid service change, real-data import, external delivery, or live provider activation without the necessary operational authorization and evidence.

## Recommended workflow capabilities

Use Superpowers for planning, test-driven implementation, systematic debugging, independent review and verification; Ponytail for avoiding duplicate abstractions and unnecessary dependencies; PostgreSQL and application security review for durable data boundaries; accessibility and frontend workflow verification; and CTO module hardening for evidence-based release gates.
