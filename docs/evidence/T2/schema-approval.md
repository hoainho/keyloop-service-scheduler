# Schema approval

Nho #42 approved the exact artifact in message `msg_e777119d28f4` at **2026-11-26T00:47:33Z** (07:47:33 ICT). This approval applies to the artifact at `45cbf2d4c1f45be2d205de3c81ce6c94c10b844c` in response to `msg_6352dcc2c792`. The coordinator relayed this in the November 26, 2026 implementation dispatch for Nick #46 (`task_5e4ac62f75d3`, `ctx_38daa1622a1c`). Architecture authority is `746e1e3dfe74b89bfd11414c97fd35739145ee57`.

The approved R2 changes cover reference-dependent duration immutability and the 1–1440 bounds, real revision anchors in T5, canonical UUID serialization in T4, lexical seed/down lock order and three independent ownership checks using a harness-set database COMMENT. The nine domain/outbox tables and separate migration ledger are reviewed as distinct responsibilities.

The design author was OpenAI Codex (gpt-6-astra). The independent Claude Sonnet 5.5 review exercised the earlier SQL core at `e8a0b0b` on alternate PostgreSQL 16.15. Its SQL and synthetic fixture informed this implementation. It predates the R2 delta and did not exercise this runner, seed or hosted runtime. Independent review and hosted verification of the implementation are separate gates.
