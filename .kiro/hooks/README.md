# .kiro/hooks

The three `*.kiro.hook` files here are Kiro IDE hooks. They have never run: we use Kiro CLI, which does not load them. We kept them as written. The hooks that really fire are in `.kiro/agents/builder.json`, run `tools/hooks/guard.cjs`, and log every firing to `docs/kiro-log/hooks.jsonl` (spec: `.kiro/specs/cli-hooks/`).
