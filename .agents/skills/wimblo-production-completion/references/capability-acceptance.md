# Capability acceptance matrix

## Currently admitted in production

- `core`: CRM identity, people, organizations, contacts, relationships, work, reports, imports and exports.
- `sales`: pipelines, leads, opportunities, explicit stage transitions and retained stage history.
- `fundraising`: campaigns, designations, gifts, allocations, pledges, corrections, receipts and donor summaries.
- `grants`: applications, milestones, documents, reconciliation and linked grant gifts.

Admission describes the current runtime catalog, not complete production acceptance. The Core baseline covers sign-in/MFA, people and organization creation, reload persistence, audit, restricted-role behavior and responsive navigation. The expanded desktop/mobile journey adds edit/conflict recovery, contacts, activities, assigned task completion, note revisions, ownership/history, saved reports/sort/CSV, fixed-template people import and replay, tenant switching and session revocation. These are bounded workflows, not all of specification section 4.1. The [completion plan](../../../../docs/superpowers/plans/2026-12-18-wimblo-complete-production-product.md#sequential-completion-and-senior-review) retains missing Core families. Sales, fundraising and grants still require their own complete browser journeys. Provider execution, deployed revision verification and customer acceptance remain separate gates.

## Required before admitting another capability

| Capability | Minimum production workflow | Required negative evidence |
|---|---|---|
| Events | Event lifecycle, ticket types, registrations, capacity/waitlist, tickets, check-in and reversal, sponsorships, event payment links | Concurrent last-place registration, cross-event references, checked-in cancellation, duplicate payment allocation |
| Volunteer | Profile, opportunities, shifts, reservations, waitlist, scoped self-service, claims, approved hours, consent-based reminders | Capacity race, cross-volunteer link access, self-report creating approved hours, replay duplicate |
| Marketing | Audiences, consent, suppressions, immutable template revisions, recipient snapshot, reviewed execution, provider events and attribution | Stale consent/template/address, duplicate provider event, disabled provider fake success, suppressed recipient included |
| Membership | Plans, terms, enrollment, renewal, grace, lapse, cancellation, reinstatement and payment link | Overlapping active terms, automatic renewal from payment alone, historical term rewrite |
| Service | Queues, cases, assignment, SLA calculation, transitions, resolution, closure and reopen | Inactive assignee, stale case version, viewer access outside scope, SLA history rewrite |
| Payments | Intent, provider event idempotency, transaction, refund/dispute, settlement, reconciliation and business links | Stored card data, duplicate event effect, provider success treated as settlement, duplicate business posting |
| Intelligence | Deterministic priorities, policy gate, approved source snapshot, provider-disabled state, cited output, stale-source withholding | Source change after review, inaccessible source, tenant suspension, output causing mutation |

## Promotion sequence

1. Add migrations in the reserved forward version.
2. Pass real PostgreSQL schema and cross-tenant tests.
3. Add the production repository and service with same-transaction audit.
4. Mount authenticated, CSRF-protected, recent-auth-gated routes.
5. Add the production UI with every required state and no synthetic fallback.
6. Add desktop/mobile browser coverage using actual state transitions and reload.
7. Change the catalog entry to `implementationStatus: 'available'` and fill all evidence fields.
8. Re-run admission, full tests, build, accessibility, PostgreSQL and browser gates on the exact candidate.
