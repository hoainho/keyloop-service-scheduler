# T6 tenant API evidence

The inherited T5 input was `2b71abf280b7d4687c2566c3a967c4bae8d9e611`. The Node 22.22.3 baseline completed 399 tests, all four security gates and server smoke in host diagnostic mode. [Inherited run](inherited.txt)

| Criterion | Observable assertion |
| --- | --- |
| JWT-VERIFY | Signed claims, issuer, audience, algorithm, signature and bounded clock tolerance at HTTP entry |
| TENANT-DENIAL | Route/body scope disagreement before pool checkout |
| SUBJECT-SCOPE | Independent same-tenant receipts and uniform denied targets with unchanged rows |
| AUTHENTICATED-LIMIT and SOURCE-LIMIT | Exact fixed-window quota, identity isolation, socket IP, reset and Retry-After |
| SERIALIZED-CONTRACT | Validate actual wire bodies against operations from the served Swagger document |
| SECRET-CANARIES | Capture actual process logs and serialized parser, database and routing failures |
| CLIENT | Missing-client fixture, runnable curl examples and real Swagger browser capture |

The named HTTP criteria ran against the official PG16.16 image with default Ryuk. All seven initial cases failed on the T5 source and passed after implementation. The scope test observed 403 before reading the idempotency key. The temporal case checks a missing not-before claim and the case-insensitive bearer scheme. The probe case checks the public liveness and readiness schemas. The T5 malformed fixture-context test now supplies a signed malformed claim and expects the T6-required 401, retaining its zero-checkout assertion.

- [HTTP red](contract-red.txt) and [green](contract-green.txt)
- [Scope precedence red](scope-red.txt) and [green](scope-green.txt)
- [Temporal red](temporal-red.txt) and [green](temporal-green.txt)
- [Probe contract red](probe-red.txt) and [green](probe-green.txt)
- [Client files red](client-red.txt) and [green](client-green.txt)

The local client created an appointment, replayed it, received conflict alternatives, moved the same ID and cancelled version 3. Chromium 141.0.7390.37 rendered Swagger UI and executed the list operation against the live server. A separate browser context read the appointment under its owning dealership and received a scoped 404 for the same URI after switching verified tenants. Authentication headers were supplied on requests to the owned origin only. [Walkthrough and browser assertions](swagger-client.txt) · [Swagger overview](swagger.png) · [Serialized response](swagger-response.png) · [Swagger recording](swagger.webm) · [Tenant isolation recording](tenant-isolation.webm) · [Decode receipts](media-decode.txt)

Scoped NanoBrain session search returned historical design-review excerpts. The project-name query, buildApp symbol lookup and src/app.ts impact request each returned workspace not found. Implementation used the plan at 746e1e3, ADRs 0003/0004/0006 and the actual T5 adapters.

Fastify can reject a malformed URL before running the route hook. The production entry point now applies the same verifier, IP/subject counters and generic problem serializer to those routing errors. Unregistered paths still receive the inherited 404 within quota. The actual Pino capture includes a malformed body, URL canary and PostgreSQL 23503, 23514 and 23P01 failures. The first full run also encountered a database fixture startup timeout and was discarded. [Router and factory red](router-red.txt) · [Green](router-green.txt)
