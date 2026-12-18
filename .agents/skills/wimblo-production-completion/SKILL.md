---
name: wimblo-production-completion
description: Build, review, and certify Wimblo nonprofit CRM capabilities end to end. Use when completing a module, auditing a schema, adding PostgreSQL workflows, or deciding whether a capability is safe to advertise, enable, release, or call complete.
---

# Wimblo Production Completion

Treat this repository as a multi-tenant production CRM with financial and access-control consequences. A capability is complete only when the whole production path exists and evidence is bound to the candidate revision.

## Required outcome

For each capability, deliver and verify:

- forward-only PostgreSQL migrations with tenant keys, composite foreign keys, forced RLS, version columns, and least-privilege grants;
- repository, service, strict route validation, role/module gates, and transaction-linked audit facts;
- production React screens for loading, successful empty, denied, unavailable, read-only, provider-disabled, stale/conflict, retryable failure, and saved-success states;
- real PostgreSQL tests, route/UI tests, and a browser journey using actual API state transitions at desktop and mobile widths;
- capability admission metadata that points to the migrations, routes, tables, UI, and E2E evidence.

Do not call a capability complete, enabled, or advertised until every item above passes at the candidate revision.

## Hard boundaries

- Production code must never import `src/production/synthetic*.js`, `server/app.js`, evaluator SQLite persistence, demo seeds, or fixture records.
- Use `src/production/ProductionApp.jsx` and typed PostgreSQL services for production. Keep synthetic evaluation in its separate build.
- Derive tenant and actor identity from the verified server session. A body, query string, URL, or browser storage value never overrides them.
- Keep posted financial facts immutable. Express correction, void, refund, allocation, receipt, and reconciliation changes as linked, authorized facts.
- A provider-disabled or unconfigured action must show the missing capability and perform no fake send, payment, settlement, delivery, or success transition.
- Empty results come from successful queries. Errors and denied requests must never render as zero or as an empty database.
- Never delete operational or audit history through ordinary routes. Corrections are retained facts.

## Workflow

1. Read the product spec, the active plan, the capability's task brief, and the relevant current implementation. Do not replace stronger existing controls merely because another schema looks simpler.
2. Write focused failing tests for the desired behavior and run them before production edits. Record the expected RED result.
3. Implement the smallest complete vertical slice: migration, repository, service, routes, production app wiring, UI, and admission metadata.
4. Run focused tests first. Then run the affected PostgreSQL suite, full application tests, production build, accessibility audit, browser journey, and TDD gate.
5. Review the exact diff for cross-tenant access, forged actor or module state, stale-version overwrites, hidden synthetic fallback, provider success claims, and missing audit.
6. Record implementation, local verification, CI, merge, deployment, and customer acceptance as separate states.

## Capability admission

Use `server/production/moduleService.js` as the admission authority. An entry may be catalogued as `unavailable`, but it cannot be enabled or expose capabilities until its implementation evidence is complete. Existing database rows claiming `enabled` do not override an unavailable admission decision.

The production navigation must contain only admitted, readable destinations. Setup or operator administration may show unavailable entries with an explicit next action, but ordinary navigation must not expose dead destinations.

## Evidence locations

- Product spec: `docs/superpowers/specs/2026-11-11-wimblo-modular-saas-design.md`
- Active plan: `docs/superpowers/plans/2026-12-18-wimblo-complete-production-product.md`
- Package-specific invariants and current acceptance matrix: `references/capability-acceptance.md`
- Browser certification entry: `tests/e2e/` and `scripts/product-e2e.mjs`
- Lean payload gate: `scripts/check-repository-payload.mjs`

Read the reference only when adding or promoting a capability or auditing release completeness.
