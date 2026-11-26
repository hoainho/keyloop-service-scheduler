# GenAI in the design (T1)

Only verified activity is recorded. Model names are as reported by each session's runtime and are not independently verifiable. This file describes how AI was used to produce and check the design; it is not an implementation result and not a hosted-CI result.

## Roles and models

| Stage                                  | Agent role and reported model                                     | What it did                                                                                                           |
| -------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Architecture plan (T0-T9)              | planning worker, `openai-codex/gpt-6-astra`                        | Drafted the Scenario A plan and the capacity, failure-mode and scope-tier tables that this design condenses.           |
| Independent design review R1           | one direct review run, `anthropic/claude-sonnet-5-5`               | Reviewed `ce9eeb99683c062fe28611ea2a00de8d3c9a4ea8` in a scratch PostgreSQL 14.13 environment and reported 30 IDs.    |
| Tooling spike                          | separate worker, `openai-codex/gpt-6.1-terra`                      | Private scratch only: local Mermaid render, Node 22 OpenTelemetry HTTP and `pg` spans, Playwright fallback, VHS and CloakBrowser attempts. |
| T0 implementation | Dispatched worker, actually served by `anthropic/claude-sonnet-5-5` per the corrected T0 activity log; the initial `devin` label was configuration only | Scaffold, readiness, CI, security gates; T0 owns its separate evidence and acceptance. |
| T1 documentation and tooling (this task) | One worker session; actual persisted providers/models: **Anthropic `claude-sonnet-5-5` and OpenAI `gpt-6.1-sol`**, not only the initial configured `devin` route | Anthropic created the initial prose, diagrams and tooling; OpenAI made real design/tooling changes and regenerated evidence. [Per-path and final-range provenance](../../ai-collaboration/T1-provenance.md) records the exact tool-call evidence and mixed artifacts. |

The approving humans are Nho (architecture and policy decisions on #42) and the coordinator (Nick). No AI approved its own work.

## Design decisions and who made them

- **Owner decisions** (Nho, recorded at `746e1e3`): third dealership-scoped vehicle exclusion with a distinct 409 `vehicle_conflict`; a real IANA calendar adapter behind a port; pinned scanners with live packs and an empty exceptions list; pipelined task starts; the cut order Could, then Should lifecycle events, then extra media; `AppointmentConfirmed` stays mandatory.
- **AI-proposed and human-approved:** per-dealership lock plus exclusions as a two-layer defence, explicit `READ COMMITTED` after the lock, durable same-transaction outbox, least-flexible technician allocation with a UUID tie-break, D-spaced non-overlapping slots, separate readiness pool.
- **T1 authoring choices (not separately approved, flagged for review):** C4 views drawn as Mermaid `flowchart` rather than native `C4Context`; the diagram toolchain installed in `tools/delivery/` with its own lockfile instead of the root manifest; the generated stored `during` column recorded in ADR 0002 as design with a named direct-write negative, pending Nho's concrete T2 schema approval.

## Independent corrections (design findings, not code bugs)

R1 reported 30 IDs: 14 primary (4 blockers and 10 majors) and 16 minors. Per the T1 dispatch record, all 30 were independently closed at design level on `746e1e3`. These are **design findings**; there was no implementation to contain a code bug, so none counts as a bug caught or a test-backed fix. Examples that shaped this design: UUID-only technician choice wastes a scarce skill (now least-flexible-first, ADR 0005); a service's whole duration needs a database-level guarantee (duration snapshot, composite key and exact-interval check, ADR 0002); default isolation could change locking behavior (explicit `READ COMMITTED`, ADR 0004); readiness must not share the saturated pool (ADR 0007). The closing report is not part of this tree, and design-level closure does not cover hosted T0 CI or future behavior.

## T1 findings made while authoring (observed output; captures where linked)

| ID       | Category                         | What happened                                                                                                                                                                  | Detector                                  | Outcome |
| -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | ------- |
| T1-AI-01 | confirmed defect (own diagram)   | The first context diagram used native `C4Context` with `;` in its title, which the real Mermaid parser rejected (`Lexical error on line 2`). The structural check could not have seen it. | real `mmdc` render                        | Title reworded; later replaced by T1-AI-02. |
| T1-AI-02 | confirmed defect (legibility)    | The native C4 renderer produced overlapping labels and crossing lines. The parser accepted it, so only viewing the PNG found it.                                              | visual review of the rendered PNG         | Redrawn as `flowchart` with C4 conventions; the limit (parse success is not legibility) is stated in the design. |
| T1-AI-03 | confirmed finding (supply chain) | The Mermaid CLI version the spike used, 11.12.0, brings `puppeteer` 23 and a dependency tree with high advisories (`npm audit` in a scratch install: 11 high, zod via chromium-bidi). The repository's own wrappers reject a fresh 11.12.0 lock with exact advisory IDs (for example GHSA-mrhx-c7xc-m3w5, zod). | `npm audit`, then the project audit and OSV wrappers | Pinned 12.2.0 (clean under both wrappers), kept out of the root lockfile in `tools/delivery/`, and put under the same blocking audit and OSV policy ([evidence T1-06](README.md)). |
| T1-AI-04 | process (proportionality)        | The first checker was 269 lines after formatting, over the agreed size.                                                                                                        | line count                                | Rewritten as a data table plus one validator; see the evidence index for the final size. |
| T1-AI-05 | unverified design claim, now probed | The ADR 0002 claim that a generated stored range works under a GiST exclusion and rejects direct writes was an assumption.                                                | scratch probe on PostgreSQL 16.15, alternate image | Observed SQLSTATE 23P01 on overlap, 428C9 on direct write, adjacency allowed ([capture](generated-during-probe.txt)). Still design until T2. |
| T1-AI-06 | caught by the link check         | The first full check run failed on a link to the probe capture that did not exist yet.                                                                                          | `docs:check` link rule                    | Capture created; link resolves. |
| T1-AI-07 | confirmed defect (new checker code) | Adding HTTPS source citations made the relative-link rule misclassify them as a local `https` path. | Unchanged docs check [real failure](T1-04-red-external-link-classification.txt) | Parse the complete href, skip URL schemes and strip anchors before local resolution; the same docs then pass. |
| T1-AI-08 | author design corrections (not code defects or independent review) | The first container view confused in-process layers with C4 containers, and the scope-tier row accidentally grouped required reschedule/security/quality work with Should events. | Author comparison with the approved plan | Draw only API and PostgreSQL as containers; keep roles in the component table; limit Should to the two lifecycle events. |

T1-AI-01 and T1-AI-02 were found by running the real tool, not by reasoning. None of these counts is an independent-review count; T1 has not been independently reviewed yet.

## What was and was not run

- Inherited gate on the exact base: `npm ci && npm run verify`, 45 of 45 tests, using the labelled local alternate PostgreSQL 16.15 image with Ryuk off ([capture](baseline-verify-0f84490.txt)). This is a local diagnostic, not hosted CI.
- Corrected parent `da17e53` was independently installed and verified in this worker's clean clone: 100/100 tests, inherited gates and smoke green ([capture](baseline-verify-da17e53.txt)), explicitly local alternate PostgreSQL 16.15/Ryuk-off. Unchanged real wiring acceptance ran red after rebase and green after shared-file edits; the current evidence index distinguishes those runs from preserved provisional-base captures.
- T1 checks: the documentation checker with red fixtures and green real tree, the real Mermaid CLI render with one invalid and three valid diagrams; each capture is listed in the [evidence index](README.md).
- Not run or not claimed: any application code, schema, API, auth, tracing or load behavior; Fastify or hosted OpenTelemetry tracing; VHS video; CloakBrowser. Semantic review of this T1 content is pending.

## Process deviation and reference lookup

The T1 prose was drafted before its validator. The archived-base and controlled-omission reds are **retrospective**, not original TDD. Nho approved this one documented deviation on #42 via the coordinator; remaining npm/CI/reviewer-link wiring gets a real failing check before edits to those call sites. This is a process deviation, not a defect/fix count.

NanoBrain resolved this worktree as unregistered (`a41a09bced0419b0499f1e5ff4cc48807a5f8001d87663a84d319ce005029ce0`); workspace query, symbols and impact returned workspace not found. Personal `session_context` BM25 recall returned current Keyloop handoffs. No semantic/vector recall or code graph is claimed.

Sources actually consulted: [Mermaid C4 syntax](https://mermaid.js.org/syntax/c4.html), [official Mermaid CLI](https://github.com/mermaid-js/mermaid-cli), [PostgreSQL 16 generated columns](https://www.postgresql.org/docs/16/ddl-generated-columns.html), [PostgreSQL 16 range constraints](https://www.postgresql.org/docs/16/rangetypes.html#RANGETYPES-CONSTRAINT). Context7 CLI resolved `/mermaid-js/mermaid-cli` and returned the documented `mmdc -p puppeteer-config.json` sandbox configuration from [upstream Linux notes](https://github.com/mermaid-js/mermaid-cli/blob/master/docs/linux-sandbox-issue.md). A direct Context7 webpage fetch timed out; the actual CLI queries succeeded.
