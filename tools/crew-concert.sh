#!/usr/bin/env bash
# The Kiro Crew concert: ML hears the music box, Kiro Crew's conductor gives each board agent (g1..g6) a job and the tune,
# each board writes its own hum part and its own light show, and they are stitched into one concert.
#   tools/crew-concert.sh <recording> <out dir> [seconds, default 180]
# 1. tools/concert.mjs tune     basic-pitch -> tune.json (melody, stretches, the chords that fit each)
# 2. Kiro Crew                  crew-conductor: g1 (the boss) picks the chords; the conductor gives each board a job and an
#                               order; each board answers with its own PART (tones per stretch, vowel, motion, lights, line)
# 3. parts.json                 read from the crew transcript (each board's own answer, as it wrote it)
# 4. tools/concert.mjs stitch   -> choir.wav, along.wav, concert.json; mp3s + concert.json to web/mystery/play/
# Conductor and members are kiro3's (.kiro/agents/crew-conductor.json, gN.json); only the plan is new.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
KC="$(command -v kirocrew || echo "$HOME/.local/bin/kirocrew")"
SRC="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"; SECS="${3:-180}"
STAGE="$HOME/workspace/serenade-crew"; mkdir -p "$STAGE"
t0=$(date +%s); lap() { echo "$(( $(date +%s) - t0 )) s  $*"; }

node "$REPO/tools/concert.mjs" tune "$SRC" "$OUT"
lap "tune heard"

python3 - "$OUT" <<'PY'
import json, sys
out = sys.argv[1]; T = json.load(open(out + '/tune.json'))
S = T['stretches']; ns = len(S)
names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
tune = '\n'.join(f"{i}) {s['from']}-{s['to']} s, the box plays {' '.join(s['box']) or '(its last notes ringing)'}; chords that fit: {', '.join(f['chord'] for f in s['fits'])}" for i, s in enumerate(S))
jobs = {'bass': 'the deep floor: a low hum under everything', 'lead': "hums along with the box's tune", 'echo': 'answers the tune, a little behind',
        'third': 'the warm middle of each chord', 'fifth': 'the open, steady part of each chord', 'descant': 'a high soft voice floating above everything'}
boards = {1: 'lights (the boss)', 2: 'heart', 3: 'light', 4: 'voice', 5: 'eyes', 6: 'ears'}
ex = {"tones": ["root"] * ns, "vowel": "hum", "motion": "pulse", "lights": [{"color": "#ff4d6d", "level": 0.7, "pattern": "pulse"}] * ns,
      "peak": {"vowel": "ah", "color": "#ff8fa3", "pattern": "breathe"}, "line": "..."}
plan = f"""# Crew run: the concert (this run replaces the wake plan; do not wake, sense or hum)

A real wind-up music box plays a short tune that loops every {T['seconds']:.1f} s. The boards' ears (an ML model) heard it.
Six boards will hum along with it in a 3-minute concert: they join one by one, then all of them together.
Your crew members are g1..g6: g1 lights (the boss), g2 heart, g3 light, g4 voice, g5 eyes, g6 ears. g7 is not on the rack: do not dispatch it.
Every spawn: `spawn_run(agent="gN", cwd="{'$STAGE'}", label="GN concert", task=...)`. At most 2 members at the same time.
Members must not call any tool for these tasks: they only answer.

THE TUNE (copy this block exactly into every member's task):
<<<
The box's tune is cut into {ns} stretches (seconds within the loop):
{tune}
>>>

## Step 1: the boss picks the harmony
Dispatch g1 alone with this task: "You are the boss of the boards. Do not call any tool. Here is the music box's tune: <THE TUNE>. For each stretch, pick one chord from its list so the harmony flows like a gentle lullaby (the first fits the box best). Answer exactly one line: CHORDS: [\\"chord for stretch 0\\", ...] with {ns} chords."
Wait for it and take its CHORDS line.

## Step 2: give each board a job
Give each of the six boards exactly one different job from this list, matched to the board's nature, and choose the order they join (the concert grows from one hum to all six):
{chr(10).join(f'- {k}: {v}' for k, v in jobs.items())}

## Step 3: each board writes its own part and its own light show
Dispatch the six boards in your chosen order, two at a time, each with this task (fill in the brackets):
"You are board N, the [organ]. Do not call any tool. You will hum in a concert with the music box and the other boards. Your job: [job]: [what the job means]. Here is the tune: <THE TUNE>. The chords the boss chose: <the CHORDS line>. Write your own part, one entry per stretch ({ns} stretches): tones: for each stretch one of root, third, fifth, tune (follow the box's notes), rest. vowel: hum or oo. motion: steady, pulse (on the box's plucks) or swell. lights: your own lamp for each stretch, color as #rrggbb, level 0..1, pattern steady, pulse, breathe, flicker or sparkle. peak: when everyone sings together at the end, your vowel (ah, oo or hum), color and pattern. line: one short sentence you say as you join (under 12 words, first person, tender). Make it yours: your nature, your colour, your job. Answer exactly one line: PART: <one JSON object>, like this one with {ns} entries in tones and lights:
PART: {json.dumps(ex)}"

## Final answer
One line: ORDER: [{{"board": N, "job": "..."}}, ...] in the order they join. Then each member's PART line exactly as it wrote it, after its board number. Say if any member failed.
"""
open(out + '/plan.md', 'w').write(plan.replace("'$STAGE'", '').replace("{'$STAGE'}", ''))
PY
sed -i "s#cwd=\"\$STAGE\"#cwd=\"$STAGE\"#" "$OUT/plan.md"
lap "plan written ($OUT/plan.md)"

"$REPO/tools/crew-install-agents.sh" >/dev/null
if ! "$KC" gateway-pid >/dev/null 2>&1 || ! ss -ltn | grep -q '127.0.0.1:5476'; then
  systemd-run --user --unit="kirocrew-gateway-$(date +%s)" -p MemoryMax=4G --setenv=PATH="$PATH" --setenv=HOME="$HOME" --working-directory="$REPO" \
    "$KC" gateway --no-open --no-tunnel
  for _ in $(seq 60); do ss -ltn | grep -q '127.0.0.1:5476' && break; sleep 1; done
fi
set +e
"$KC" chat --headless --agent crew-conductor --cwd "$STAGE" --message-file "$OUT/plan.md" --approval-mode trust --timeout "${CREW_TIMEOUT:-900}" --json > "$OUT/result.json"
code=$?
set -e
TR="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("transcript",""))' "$OUT/result.json" 2>/dev/null || true)"
[ -n "$TR" ] && [ -f "$TR" ] && cp "$TR" "$OUT/transcript.jsonl"
lap "crew done (exit $code): $(python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print({k:r.get(k) for k in ("status","completed","wall_s","credits")})' "$OUT/result.json" 2>/dev/null)"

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
