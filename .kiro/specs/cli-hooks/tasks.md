# CLI hooks: tasks

- [x] T1 Write `tools/hooks/guard.cjs` with the guard, post and log modes (R1, R2, R3)
- [x] T2 Wire preToolUse, postToolUse, agentSpawn and stop in `.kiro/agents/builder.json` (R1, R2, R4)
- [x] T3 Write `test/guard.test.js` (R5)
- [x] T4 Label the three `.kiro/hooks/*.kiro.hook` files as unrun Kiro IDE hooks (R6)
- [x] T5 Run `kiro-cli agent validate --path .kiro/agents/builder.json` and `node --test test/guard.test.js`
- [x] T6 Proof: try `systemctl --user restart kiro-hook-proof-dummy.service` and show the block and the log line (R7)
- [x] T7 Allow `curl` POST to 8190 only for `/ears/api/rehearse`, `/ears/api/feel` and `/ears/api/engine/*`, with allowed and still-blocked cases in `test/guard.test.js` (R8)
