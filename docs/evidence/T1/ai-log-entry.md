## T1: system design, ADRs and rendered architecture (2026-11-25)

Draft entry, staged here while T0 owns `docs/ai-collaboration/log.md`; it is appended to that file unchanged once shared ownership is released.

- **Agent / model:** a dispatched documentation worker, runtime model `devin/claude-sonnet-5-5` (reported by the session; no fallback observed).
- **Intent:** turn the approved design (`746e1e3d`) into a concise `docs/system-design.md`, ADRs 0002 to 0007 and three rendered Mermaid diagrams, with red and green checks. No application code, schema or T2 DDL.
- **Inputs:** the approved plan and owner decisions at `746e1e3d`, the attributed tooling-spike report, baseline T0 `0f844903` (provisional green, in review), current Mermaid and PostgreSQL documentation.
- **What the checks caught (verified from captures):** T1-AI-01 a real Mermaid parse error in the first context diagram; T1-AI-02 overlapping labels in the native C4 render that the parser accepted; T1-AI-03 an unclean `npm audit` for the Mermaid CLI version used in the earlier spike (pinned a newer version, isolated in `tools/delivery/`); T1-AI-05 an unverified generated-column claim, now probed in scratch; T1-AI-06 a missing evidence link found by the link rule. Details: `docs/evidence/T1/genai-in-design.md`.
- **Design versus code:** the original 30 review IDs were design findings, independently closed at design level on `746e1e3d` per the dispatch record. They are not code bugs and not counted as defects caught or fixed.
- **Rejected or corrected:** native `C4Context` diagrams (replaced by `flowchart`); a 269-line first checker (rewritten smaller); installing the diagram toolchain in the root lockfile.
- **Process deviation:** T1 prose preceded its validator. Archived-base and deliberate-omission red evidence is retrospective, not original TDD; Nho approved this single disclosed deviation on #42 via Nick. The real shared npm/CI/reviewer-link wiring check was captured red before editing those call sites. No chronology was rearranged, and this process deviation is not a defect/fix count.
- **Review state:** no independent review of T1 yet; T0 acceptance is still pending and not claimed.
