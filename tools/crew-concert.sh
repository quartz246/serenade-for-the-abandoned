#!/usr/bin/env bash
# The Kiro Crew concert: ML hears the music box, Kiro Crew's conductor gives each board agent (g1..g6) a job and the tune,
# each board writes its own hum part and its own light show, and they are stitched into one concert.
#   tools/crew-concert.sh <recording> <out dir> [seconds, default 180]
# 1. tools/concert.mjs tune     basic-pitch -> tune.json (melody, stretches, the chords that fit each)
# 2. Kiro Crew                  concert-conductor gives each board a job and an order, and dispatches all six board agents at
#                               once; the boss (g1) also picks the chords; each board answers with its own PART (vowel, lamp, line)
# 3. parts.json                 read from the crew transcript (each board's own answer, as it wrote it)
# 4. tools/concert.mjs stitch   -> choir.wav, along.wav, concert.json; mp3s + concert.json to web/mystery/play/
# Members are kiro3's board agents (.kiro/agents/gN.json); the conductor is .kiro/agents/concert-conductor.json (no 2-at-a-time limit).
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
KC="$(command -v kirocrew || echo "$HOME/.local/bin/kirocrew")"
SRC="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"; SECS="${3:-180}"
STAGE="$HOME/workspace/serenade-crew"; mkdir -p "$STAGE"
t0=$(date +%s); lap() { echo "$(( $(date +%s) - t0 )) s  $*"; }

node "$REPO/tools/concert.mjs" tune "$SRC" "$OUT"
lap "tune heard"

python3 - "$OUT" "$STAGE" <<'PY'
import json, sys
out, stage = sys.argv[1:3]; T = json.load(open(out + '/tune.json'))
S = T['stretches']; ns = len(S)
tune = '\n'.join(f"{i}) {s['from']}-{s['to']} s, the box plays {' '.join(s['box']) or '(its last notes ringing)'}; chords that fit: {', '.join(f['chord'] for f in s['fits'])}" for i, s in enumerate(S))
jobs = {'bass': 'the deep root under everything', 'floor': 'the low root, warm and close', 'fifth': 'the open fifth in the middle',
        'lead': 'the root up high, the clearest hum', 'third': 'the third up high: the colour of each chord, happy or sad', 'descant': 'the high fifth floating on top'}
ex = {"vowel": "hum", "lights": {"major": {"color": "#ff4d6d", "level": 0.7, "pattern": "pulse"}, "minor": {"color": "#c2185b", "level": 0.5, "pattern": "breathe"}},
      "ah": {"color": "#ff8fa3", "pattern": "breathe"}, "line": "..."}
part_task = ('You join Nth. You are board N, the [organ]. Concert part, no tools. Job: [job] ([what it means]): you hold that tone of every chord while the boards join one by one, '
  'then all sing, humming and "ah" taking turns. Make it yours (your nature, your colour). Answer one line: PART: {"vowel":"hum|oo","lights":{"major":{"color":"#rrggbb","level":0-1,'
  '"pattern":"steady|pulse|breathe|flicker|sparkle"},"minor":{...}},"ah":{"color":"#rrggbb","pattern":"..."},"line":"<under 12 words, first person, tender>"}')
plan = f"""# The boards' concert

Six board agents write their own parts for a concert with a real music box. Dispatch ALL SIX at once, in ONE spawn_run call:
spawn_run(tasks=[...six tasks...], agents=["g1","g2","g3","g4","g5","g6"], cwd="{stage}"). g7 is not on the rack. Members do not call tools.

First, before dispatching, give each board exactly one different job, matched to its nature (g1 lights is the boss, g2 heart, g3 light, g4 voice, g5 eyes, g6 ears), and choose the order they join (start each task with "You join Nth." where N is the board's place, 1 to 6):
{chr(10).join(f'- {k}: {v}' for k, v in jobs.items())}

Task for g2..g6 (fill in the brackets): "{part_task}"

Task for g1, the boss: the same, plus: "You are also the boss: pick the harmony. The box's tune in {ns} stretches: {tune.replace(chr(10), ' | ')}. Pick one chord per stretch from its list, a gentle lullaby (the first fits best). Answer first CHORDS: [{ns} chords], then your PART line."

Final answer: one word, DONE, or which member failed.
"""
open(out + '/plan.md', 'w').write(plan)
PY
lap "plan written ($OUT/plan.md)"

"$REPO/tools/crew-install-agents.sh" >/dev/null
python3 -c 'import json,os,sys; a=json.load(open(sys.argv[1])); a.pop("kiroUpgrade",None); json.dump(a,open(os.path.expanduser("~/.kiro/agents/concert-conductor.json"),"w"),indent=2)' "$REPO/.kiro/agents/concert-conductor.json"
if ! "$KC" gateway-pid >/dev/null 2>&1 || ! ss -ltn | grep -q '127.0.0.1:5476'; then
  systemd-run --user --unit="kirocrew-gateway-$(date +%s)" -p MemoryMax=8G --setenv=PATH="$PATH" --setenv=HOME="$HOME" --working-directory="$REPO" \
    "$KC" gateway --no-open --no-tunnel
  for _ in $(seq 60); do ss -ltn | grep -q '127.0.0.1:5476' && break; sleep 1; done
fi
# the crew runs in the background; the parts are on disk the moment the six members' batch finishes, so go on from there
# (kirocrew's headless runner itself returns about a minute later)
since=$(date +%s.%N)
"$KC" chat --headless --agent concert-conductor --model "${CREW_MODEL:-claude-sonnet-5.5}" --cwd "$STAGE" --message-file "$OUT/plan.md" \
  --approval-mode trust --timeout "${CREW_TIMEOUT:-900}" --json > "$OUT/result.json" 2>/dev/null &
code=running
for _ in $(seq 1200); do
  TR="$(find "$HOME/.kiro/crew/sessions" -name '*.jsonl' -newermt "@$since" 2>/dev/null | xargs -r grep -l "The boards' concert" 2>/dev/null | head -1)"
  if [ -n "$TR" ] && grep -q '"final": true' "$TR"; then cp "$TR" "$OUT/transcript.jsonl"; code=batch-done; break; fi
  kill -0 $! 2>/dev/null || { [ -n "$TR" ] && cp "$TR" "$OUT/transcript.jsonl"; code=exited; break; }
  sleep 0.5
done
lap "crew: $code"

# each board's own answer, from its result file
python3 "$REPO/tools/crew-parts.py" "$OUT"

node "$REPO/tools/concert.mjs" stitch "$OUT" "$SECS"
NAME="$(basename "$OUT")"
"${HUM_PY:-$HOME/venvs/musicgen/bin/python}" -I - "$OUT" "$REPO/web/mystery/play" "$NAME" <<'PY'
import sys, av, numpy as np, soundfile as sf, shutil
d, play, name = sys.argv[1:4]
for f in ['choir', 'along']:
    x, sr = sf.read(f'{d}/{f}.wav', dtype='float32')
    o = av.open(f'{play}/{name}-{f}.mp3', 'w'); s = o.add_stream('mp3', rate=sr); s.bit_rate = 160000; s.layout = 'stereo'
    fr = av.AudioFrame.from_ndarray(np.ascontiguousarray(x.T), format='fltp', layout='stereo'); fr.sample_rate = sr
    for p in s.encode(fr): o.mux(p)
    for p in s.encode(None): o.mux(p)
    o.close()
shutil.copy(f'{d}/concert.json', f'{play}/{name}.json')
PY
lap "published to /play/: $NAME-along.mp3, $NAME-choir.mp3, $NAME.json"
