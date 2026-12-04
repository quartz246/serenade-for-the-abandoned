#!/bin/bash
# Kiro Crew runs a project-folder agent with only name/description/prompt/tools/model (no mcpServers),
# so the conductor and the board agents are installed into ~/.kiro/agents with absolute paths.
# Source of truth stays in .kiro/agents/ (crew-conductor.json, g1..g7.json).
set -e
R="$(cd "$(dirname "$0")/.." && pwd)"
python3 - "$R" <<'PY'
import json, sys, os
R = sys.argv[1]; dst = os.path.expanduser('~/.kiro/agents')
for n in ['crew-conductor'] + ['g%d' % i for i in range(1, 8)]:
    a = json.load(open(f'{R}/.kiro/agents/{n}.json'))
    a.pop('kiroUpgrade', None)
    if 'prompt' in a: a['prompt'] = a['prompt'].replace(f'cwd=\\"{R}\\"', 'cwd=\\"' + os.path.expanduser('~/workspace/serenade-crew') + '\\"').replace(f'cwd="{R}"', 'cwd="' + os.path.expanduser('~/workspace/serenade-crew') + '"')
    for s in a.get('mcpServers', {}).values():
        s['args'] = [f'{R}/{x}' if x.endswith('.cjs') and not x.startswith('/') else x for x in s.get('args', [])]
    a['resources'] = [r.replace('file://', f'file://{R}/') if r.startswith('file://') and not r.startswith('file:///') else r for r in a.get('resources', [])]
    json.dump(a, open(f'{dst}/{n}.json', 'w'), indent=2)
    print('installed', n, list(a.get('mcpServers', {})))
PY
