# 0003 Tenant and privacy boundary

## Status

Proposed for T1 review. Nho approved the upstream architecture at `746e1e3dfe74b89bfd11414c97fd35739145ee57`. T2 supplies trusted fixtures and T6 supplies verified tokens.

## Context

Each dealership is a separate business. A cross-tenant read or write is a data breach, and the data is UK/EU customer data, so it must be minimal and must not leak through logs, metrics or traces.

## Options

1. Database or schema per dealership. Rejected for the exercise: migration and pool cost with no benefit at this size; shared resources are tenant-scoped anyway.
2. PostgreSQL row-level security. Not chosen: needs a per-request role or setting on a pooled client and adds failure modes; the composite keys below give the same structural guarantee for links. Revisit if a second query path appears.
3. A `dealership_id` column, composite foreign keys, tenant predicates in every query, and the tenant taken only from the verified token. **Chosen.**

## Decision

- **Tenant = dealership.** Customers and vehicles are tenant-owned even for the same real person or VIN at another dealership.
- **Scope.** Every use case and repository operation takes the trusted dealership. Isolation is enforced twice: query predicates and composite foreign keys (ADR 0002).
- **Source of tenant.** T2-T5 use a trusted fixture context; T6 replaces it for every caller with a verified RS256 token (issuer, audience, expiry, one dealership, mandatory subject). A caller-supplied tenant header is ignored.
- **Probing.** A body or route dealership that differs from the token is 403 without looking up the target. A foreign or unknown object ID is the same 404, with no write. Scope validation precedes idempotency replay, so a key cannot reveal another tenant's result.
- **Minimisation.** Artificial names and reference labels; no address, contact, full real VIN, free-text notes or payment data. Pseudonymous IDs, times and trace links are treated as potentially personal data. Outbox rows hold minimal opaque scheduling IDs and are not claimed anonymous.
- **Logs, metrics, traces.** No customer data, token, idempotency key, request body, URL or SQL parameter values, including PostgreSQL `detail`, `where` and parameters. Metric labels are route templates and bounded outcomes; never customer, vehicle or appointment IDs.
- **Retention proposals** for owner review: idempotency 24 hours, local telemetry 7 days, evidence 30 days. Not a legal retention claim.

## Consequences

- Every query carries a tenant predicate; forgetting one is caught by the foreign-tenant tests, not by convention.
- Same-person-in-two-dealerships means two records; there is no global customer identity.
- This is a data-minimisation design for a synthetic exercise, not a compliance assessment; no DPIA or legal review is claimed.

## Where to verify

Named tests, not yet written: T2 `tenant-fks.test.ts` (cross-tenant inserts fail 23503 even when IDs exist elsewhere); T6 `tenant-auth.test.ts` (`CROSS-TENANT-ID`, `SUBJECT-SCOPE`, spoofed `X-Dealership-Id` ignored) and `log-redaction.test.ts` `SECRET-CANARIES`. Mutation control `SQL-MUT-05` removes the tenant predicate and must fail `CROSS-TENANT-ID`.
