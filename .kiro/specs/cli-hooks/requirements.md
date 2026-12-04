# CLI hooks: requirements

Kiro CLI hooks that really fire, with every firing logged. Notation: EARS. Kiro CLI 3.8.1 agent hooks use the camelCase names `agentSpawn`, `preToolUse`, `postToolUse`, `stop`, a `matcher` on the tool name (`shell`, `fs_write`) and a `command`. The hook event arrives as JSON on stdin (`hook_event_name`, `tool_name`, `tool_input`, `cwd`). For `preToolUse`, exit 2 blocks the call and sends stderr to the model.

1. **R1** When the builder agent is about to run a `shell` tool call, the `preToolUse` hook `node tools/hooks/guard.cjs` shall read the event from stdin and exit 2 with a reason on stderr if the command:
   - runs `systemctl` restart, stop, start, kill or disable (also reload, enable, mask) and names any unit other than `tune-lab` or `violin-worker` (with or without `.service`), or names no unit. One line may name several units, and every unit must be allowed;
   - runs `tools/deploy-boards.sh` or `kit/scripts/flash.sh`;
   - runs `ssh` (also `scp`, `sftp`, `rsync`) to a `192.168.*` address;
   - runs `curl`, or `fetch`, with POST, PUT or DELETE (`-X`, `--request`, or `method:`) to `127.0.0.1`, `localhost` or `[::1]` on port 8190, 8193, 8195, 8302 or 8303.

   Otherwise it shall exit 0. If the event is not valid JSON, it shall exit 2.
2. **R2** When the builder agent's `fs_write` tool finishes, the `postToolUse` hook `node tools/hooks/guard.cjs post` shall:
   - run `node --test test/kit.test.js test/organs.test.js` if the file is under `kit/board/`;
   - run `node --test test/heart.test.js test/heart.property.test.js` if the file is `.kiro/steering/serenade.md` or `server/heart.js`;
   - run nothing for any other file.

   It shall not run e2e tests. If the tests fail, it shall print the end of their output on stderr and exit 1.
3. **R3** Every firing of a hook of this spec (pre, post, and the logging part of agentSpawn and stop) shall append one JSON line to `docs/kiro-log/hooks.jsonl` with `at`, `hook`, `tool`, `decision` and `reason`. When a command is blocked and is at most 200 characters and holds no secret-looking word, the line shall also carry it as `cmd`. Otherwise the line shall carry no command. A failure to write the log shall not change the decision.
4. **R4** The `stop` hook shall still run the fast suite `node --test test/*.test.js`. It may log its firing first.
5. **R5** `test/guard.test.js` shall unit-test `guard.cjs` with JSON events for every rule in R1, for the allowed cases (`git status`, `npm test`, `systemctl --user status`, `systemctl --user restart tune-lab.service`), for R2's choice of tests, and for R3's log line. The tests shall write to a temporary log, not to `docs/kiro-log/hooks.jsonl`.
6. **R6** The three `.kiro/hooks/*.kiro.hook` files shall say, in their `description`, that they are Kiro IDE hooks that have never run under Kiro CLI. They shall not be deleted.
7. **R7** Proof: with the hook wired, a `systemctl --user restart kiro-hook-proof-dummy.service` call through the shell tool shall be blocked, and `docs/kiro-log/hooks.jsonl` shall hold the line. The unit does not exist.

8. **R8** When a `curl` POST (`-X POST`, `--request POST`, `-d` or `--data`) goes to `localhost` or `127.0.0.1` port 8190 and every protected URL on the line is `/ears/api/rehearse`, `/ears/api/feel` or `/ears/api/engine/<anything>` (query string allowed, no `..` or encoded dot or slash), the guard shall exit 0. It shall still exit 2 for `/ears/api/live/<anything>`, `/ears/api/show`, any other path on 8190, PUT or DELETE, `[::1]` and `0.0.0.0`, and every POST, PUT or DELETE to 8193, 8195, 8302 and 8303.
