"""Unit tests for the concert engine (spec concert-engine, task 11). Plain asserts; no models, no network, no services.
Run: ~/venvs/ddsp/bin/python test/concert_engine_test.py"""
import itertools, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
import concert_engine as CE

def note(t, midi, amp=0.8, dur=0.4): return {'t': float(t), 'end': float(t + dur), 'midi': int(midi), 'amp': float(amp)}

# 1. find_beat: onsets on a 0.5 s grid with jitter (+-4 ms) and about 15% of the notes missing -> 0.5 s within 2 ms
rng = np.random.default_rng(11)
grid = [note(0.13 + 0.5 * i + rng.uniform(-0.004, 0.004), rng.choice([60, 62, 64, 67, 69]), rng.uniform(0.5, 1.0)) for i in range(70) if rng.random() > 0.15]
b = CE.find_beat(grid)
err_beat = abs(b['period'] - 0.5) * 1000
assert err_beat <= 2.0, b
print(f"find_beat: period {b['period']:.4f} s (error {err_beat:.2f} ms, fit {b['fit']:.2f}, {len(grid)} of 70 onsets)")

# 2. find_loop: a random pattern of 8.0 s repeated 2.5 times -> its length within 10 ms
rng = np.random.default_rng(5)
LOOP = 8.0
pat = [(float(t), int(rng.choice([60, 62, 64, 65, 67, 69, 71, 72, 74]))) for t in sorted(rng.choice(np.arange(0, LOOP, 0.25), 22, replace=False))]
reps = [note(k * LOOP + t + rng.uniform(-0.004, 0.004), m, rng.uniform(0.5, 1.0)) for k in range(3) for t, m in pat if k * LOOP + t < 2.5 * LOOP]
lp = CE.find_loop(reps, 0.0, 2.5 * LOOP)
assert lp is not None
err_loop = abs(lp['L'] - LOOP) * 1000
assert err_loop <= 10.0, lp
print(f"find_loop: L {lp['L']:.3f} s (error {err_loop:.1f} ms, score {lp['score']:.2f}, match {lp['match']:.2f}, {len(reps)} notes)")

# 3. analyse: four 3/4 bars of 1.5 s holding C, F, G, C (accent on beat 1) -> chords C F G C, key C major, meter 3
CH = [[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]]
tm = [note(i * 1.5 + k * 0.5, m, 1.0 if k == 0 else 0.5, 0.9) for i, ms in enumerate(CH) for k, m in enumerate(ms)]
A = CE.analyse(tm, 6.0, {'period': 0.5, 'phase': 0.0})
names = [CE.NAMES[A['tri'][c][0]] + ('m' if (A['tri'][c][1] - A['tri'][c][0]) % 12 == 3 else '') for c in A['chords']]
assert names == ['C', 'F', 'G', 'C'], names
assert (CE.NAMES[A['tonic']], A['mode']) == ('C', 'major'), (A['tonic'], A['mode'])
assert A['meter'] == 3 and len(A['bars']) == 4, (A['meter'], A['bars'])
print(f"analyse: chords {names}, key {CE.NAMES[A['tonic']]} {A['mode']}, meter {A['meter']}, {len(A['bars'])} bars")

# 4. voicing moves the least (brute force over every voicing in range, same cost: movement + 4 per gap under 3 semitones)
def cost(v, prev): return sum(abs(a - c) for a, c in zip(v, prev)) + sum(4 for a, c in zip(v, v[1:]) if c - a < 3)
def brute(pcs, prev, lo, hi):
    best = None
    for combo in itertools.product(range(lo, hi + 1), repeat=3):
        v = sorted(combo)
        if len(set(v)) < 3 or {x % 12 for x in v} != set(pcs): continue
        c = cost(v, prev)
        if best is None or c < best: best = c
    return best
checked = []
for pcs, prev in (([0, 4, 7], [60, 64, 67]), ([5, 9, 0], [60, 64, 67]), ([7, 11, 2], [65, 69, 72]), ([9, 0, 4], [67, 71, 74]), ([2, 5, 9], [55, 64, 76])):
    v = CE.voicing(pcs, prev, 55, 76)
    assert len(v) == 3 and v == sorted(v) and {x % 12 for x in v} == set(pcs) and all(55 <= x <= 76 for x in v), v
    assert cost(v, prev) == brute(pcs, prev, 55, 76), (pcs, prev, v)
    checked.append((v, cost(v, prev)))
assert CE.voicing([5, 9, 0], [60, 64, 67], 55, 76) == [60, 65, 69]           # C -> F moves 3 semitones in all
print('voicing: equal to brute force on 5 chords:', checked)

# 5. the clock follows a slow-down. A 10 s tune (random, on an eighth-note grid) plays steadily for 3 loops, then slows by
#    10% smoothly over 2 loops (stream seconds per tune second: 1.0 -> 1.1), then stays there. Stub detect returns the notes
#    inside the window it is given (t relative to the window start), stub render returns silence.
rng = np.random.default_rng(3)
L0 = 10.0
steps = sorted(rng.choice(np.arange(0, 20), 15, replace=False))
tune = [(0.5 * i, int(rng.choice([60, 62, 64, 65, 67, 69, 71, 72]))) for i in steps] + [(0.0, 60)]
tune = sorted(set(tune))
TH1, RAMP = 3 * L0, 2 * L0                                 # the slowing starts after 3 loops and lasts 2 loops of tune time
def stream_t(th):                                          # tune time -> stream time: speed 1, then 1 -> 1.1 linearly, then 1.1
    if th <= TH1: return th
    d = min(th - TH1, RAMP); t = TH1 + d + 0.1 * d * d / (2 * RAMP)
    return t + 1.1 * max(0.0, th - TH1 - RAMP)
def speed_at(t):                                           # the true speed (stream s per tune s) at stream time t
    th = TH1
    for _ in range(60): th += (t - stream_t(th)) / (1.0 if th <= TH1 else min(1.1, 1 + 0.1 * (th - TH1) / RAMP))
    return 1.0 if th <= TH1 else min(1.1, 1 + 0.1 * (th - TH1) / RAMP)
T_END_RAMP = stream_t(TH1 + RAMP)
all_notes = []
for k in range(8):
    for t, m in tune:
        s = stream_t(k * L0 + t); all_notes.append({'t': s, 'end': stream_t(k * L0 + t + 0.4), 'midi': m, 'amp': 0.8})
eng = None
def detect(seg):
    t_end = eng.t_now; w0 = t_end - len(seg) / CE.SR
    return [{'t': n['t'] - w0, 'end': n['end'] - w0, 'midi': n['midi'], 'amp': n['amp']} for n in all_notes if w0 <= n['t'] < t_end]
render = lambda lines, dur, tail, fade_out=False, reverb=0.42: (np.zeros(int(dur * 16000), np.float32), {})
eng = CE.Engine(detect, render, lambda path, audio: None, lambda i: f'/tmp/concert_engine_test_{i}.wav', live=False)
total = stream_t(7 * L0)
t = 0.0; locked_at = None; at_end = None; trace = []
while t + 2.5 <= total:
    st = eng.feed(np.zeros(int(2.5 * CE.SR), np.float32), t); t += 2.5
    if locked_at is None and st['state'] in ('locked', 'ended'): locked_at = t
    if st['state'] == 'locked' and st['tempo']:
        trace.append((t, 1 / st['tempo'], eng.clock['s'], speed_at(t - 0.35)))
        if at_end is None and t >= T_END_RAMP + 0.35: at_end = trace[-1]
assert locked_at is not None and locked_at < TH1, locked_at
assert eng.state == 'locked', eng.state
assert abs(eng.loop['L'] - L0) < 0.05, eng.loop
assert at_end is not None
_, from_status, s_clock, s_true = at_end
assert abs(from_status - s_clock) < 1e-3                  # status()['tempo'] is 1 / clock['s'] (rounded)
err_clock = abs(s_clock - s_true) / s_true
assert err_clock <= 0.01, (s_clock, s_true)
final = trace[-1]; err_final = abs(final[2] - 1.1) / 1.1
assert err_final <= 0.01, final
worst = max(abs(c - tr) / tr for tm_, _, c, tr in trace if tm_ > locked_at + 5)
print(f"clock: locked at {locked_at:.1f} s (loop {eng.loop['L']:.3f} s); at the end of the slow-down (t={at_end[0]:.1f} s) speed {s_clock:.4f} vs true {s_true:.4f} (error {100 * err_clock:.2f}%); "
      f"at the end of the run {final[2]:.4f} vs 1.1 ({100 * err_final:.2f}%); worst error after lock+5 s {100 * worst:.2f}%")

# 6. free mode: a tune that never repeats (random notes, a bar of 3 beats of 0.5 s, the accent on beat 1) for 60 s. The drone starts, and
#    after 20 s of it the state becomes "free": blocks of 4 bars on the beat with several roles, the first one right where the drone ends
rng = np.random.default_rng(21)
SC = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76]
free_notes = [{'t': 0.5 * i + 0.1, 'end': 0.5 * i + 0.45, 'midi': int(rng.choice(SC)), 'amp': 0.9 if i % 3 == 0 else 0.55} for i in range(130)]
eng2 = None
def detect2(seg):
    t_end = eng2.t_now; w0 = t_end - len(seg) / CE.SR
    return [{'t': n['t'] - w0, 'end': n['end'] - w0, 'midi': n['midi'], 'amp': n['amp']} for n in free_notes if w0 <= n['t'] < t_end]
eng2 = CE.Engine(detect2, render, lambda path, audio: None, lambda i: f'/tmp/concert_engine_test_free_{i}.wav', live=False)
eng2.phrase_lock = False        # task 20: free mode is the fallback when no phrase is locked
t = 0.0; st = None; seen = set()
while t + 2.5 <= 60:
    st = eng2.feed(np.zeros(int(2.5 * CE.SR), np.float32), t); t += 2.5; seen.add(st['state'])
assert st['state'] == 'free' and eng2.loop is None, (st['state'], eng2.loop, st['log'])
assert 'drone' in seen and eng2.drone_at is not None
fb = [b for b in eng2.blocks if b.get('free')]; roles = set(r for b in fb for r in b['roles'])
assert len(fb) >= 3 and len(roles) >= 4, (len(fb), roles)
assert eng2.blocks[-1]['section'] in CE.SECTIONS and st['section'] == eng2.section()
firstf = fb[0]; lastd = max((b for b in eng2.blocks if b.get('section') == 'drone' and not b.get('dropped')), key=lambda b: b['start'])      # task 19: the drone blocks planned beyond the first free block are dropped; the free block carries straight on from the last one that stays
assert abs(firstf['start'] - (lastd['start'] + lastd['dur'])) < 0.3, (firstf['start'], lastd['start'] + lastd['dur'])
assert all(abs(b['start'] + b['dur'] - c['start']) < 0.3 for b, c in zip(fb, fb[1:]))              # no gap between free blocks
assert firstf['start'] >= eng2.drone_at + 20 - 8, (firstf['start'], eng2.drone_at)
print(f"free mode: drone at {eng2.drone_at:.1f} s, {len(fb)} free blocks from {firstf['start']:.1f} s, roles {sorted(roles)}, sections {[b['section'] for b in fb]}")

# 20. phrase lock: the same tune that never repeats; with phrase lock on, after 25 s of music the first window (whole bars) becomes a provisional loop:
#     state "phrase", no real loop, all roles in the first block(s), the violin on chord top tones (one long note per bar), no gap between blocks.
eng3 = None
def detect3(seg):
    t_end = eng3.t_now; w0 = t_end - len(seg) / CE.SR
    return [{'t': n['t'] - w0, 'end': n['end'] - w0, 'midi': n['midi'], 'amp': n['amp']} for n in free_notes if w0 <= n['t'] < t_end]
eng3 = CE.Engine(detect3, render, lambda path, audio: None, lambda i: f'/tmp/concert_engine_test_phrase_{i}.wav', live=False)
t = 0.0; st = None; seen3 = []
while t + 2.5 <= 60:
    st = eng3.feed(np.zeros(int(2.5 * CE.SR), np.float32), t); t += 2.5; seen3.append(st['state'])
assert st['state'] == 'phrase' and eng3.loop and eng3.loop.get('phrase') and st['loop'] is None and st['phrase'], (st['state'], st['log'])
assert 'free' not in seen3 and 'drone' in seen3, seen3
assert 25.0 <= eng3.phrase_at <= 28.5, eng3.phrase_at
assert abs(eng3.loop['L'] / (eng3.A['meter'] * eng3.A['pulse']) - round(eng3.loop['L'] / (eng3.A['meter'] * eng3.A['pulse']))) < 0.05      # whole bars
pb = [b for b in eng3.blocks if b.get('kind') == 'music' and b.get('phrase') and not b.get('dropped')]; proles = set(r for b in pb for r in b['roles'])
assert len(pb) >= 3 and {'strings', 'bass', 'violin', 'flute', 'inner', 'trumpet'} <= proles, (len(pb), proles)
assert pb[0]['start'] <= 33.0, pb[0]['start']
live_blocks = sorted([b for b in eng3.blocks if b.get('kind') == 'music' and not b.get('dropped')], key=lambda b: b['start'])
assert all(c['start'] - (b['start'] + b['dur']) < 0.3 for b, c in zip(live_blocks, live_blocks[1:])), 'a gap between blocks'
vb = [n for b in pb for ln in b['notes'].get('violin', []) for n in ln]; assert vb and len(vb) <= 3 * len(pb) * 4          # long chord tones, not the melody
print(f"phrase lock: at {eng3.phrase_at:.1f} s, a loop of {eng3.loop['L']:.1f} s, first block at {pb[0]['start']:.1f} s, {len(pb)} phrase blocks, roles {sorted(proles)}")

# 20b. the tune only starts to repeat late (a non-repeating 30 s, then a 9 s loop again and again): phrase lock first, then the real loop takes over at a block
#      boundary (no gap), the violin on the melody again, and the form goes on where it was.
rng4 = np.random.default_rng(8)
pat4 = [(0.5 * i + 0.1, int(rng4.choice(SC))) for i in range(18)]
late_notes = [n for n in free_notes if n['t'] < 30.0] + [{'t': 30.1 + 9.0 * k + t, 'end': 30.45 + 9.0 * k + t, 'midi': m, 'amp': 0.9 if round((t - 0.1) / 0.5) % 3 == 0 else 0.55} for k in range(8) for t, m in pat4]
eng4 = None
def detect4(seg):
    t_end = eng4.t_now; w0 = t_end - len(seg) / CE.SR
    return [{'t': n['t'] - w0, 'end': n['end'] - w0, 'midi': n['midi'], 'amp': n['amp']} for n in late_notes if w0 <= n['t'] < t_end]
eng4 = CE.Engine(detect4, render, lambda path, audio: None, lambda i: f'/tmp/concert_engine_test_switch_{i}.wav', live=False)
t = 0.0; seen4 = []
while t + 2.5 <= 100:
    st = eng4.feed(np.zeros(int(2.5 * CE.SR), np.float32), t); t += 2.5; seen4.append(st['state'])
assert 'phrase' in seen4 and st['state'] == 'locked' and st['loop'] and st['phrase'] is None, (seen4, st['log'])
assert abs(st['loop']['seconds'] - 9.0) < 0.1, st['loop']
mb = sorted([b for b in eng4.blocks if b.get('kind') == 'music' and not b.get('dropped')], key=lambda b: b['start'])
assert any(b.get('phrase') for b in mb) and any(not b.get('phrase') and b['section'] != 'drone' for b in mb)
assert all(c['start'] - (b['start'] + b['dur']) < 0.3 for b, c in zip(mb, mb[1:])), 'a gap at the switch'
print(f"phrase -> real loop: phrase at {eng4.phrase_at:.1f} s, real loop found at {eng4.loop['at']:.1f} s, sections {[b['section'] for b in mb if b['start'] > eng4.phrase_at][:8]}")

# the debug view (task 18, R14): an engine with a stub ear and a stub renderer, fed a few 2.5 s chunks, logs events with rising sequence numbers
# (feed and state changes among them), keeps a ring of 500, writes JSON lines, and debug() shows six boards
import json, tempfile
PITCHES = [60, 64, 67, 72, 67, 64]
def stub_detect(seg): return [{'t': 0.1 + 0.5 * k, 'end': 0.45 + 0.5 * k, 'midi': PITCHES[k % 6], 'amp': 0.8} for k in range(int(len(seg) / CE.SR / 0.5) - 1)]
def stub_render(lines, dur, tail, fade_out=False, reverb=0.42, **kw):
    tracks = [{'board': CE.ROLES[r][1], 'role': r, 'instrument': CE.ROLES[r][0], 'color': CE.ROLES[r][2]} for r in lines]
    return np.zeros(10, np.float32), {'env': {t['board']: [0.5] * 100 for t in tracks}, 'fps': 10, 'tracks': tracks, 'levels': {r: -6.0 for r in lines}, 'seconds': round(dur + tail, 2)}
with tempfile.TemporaryDirectory() as tmp:
    sess = os.path.join(tmp, 'sessions', 'engine-test.jsonl')
    ed = CE.Engine(stub_detect, stub_render, lambda p, a: None, lambda i: f'b{i}.wav', live=False, session_path=sess)
    rd = np.random.default_rng(3)
    for k in range(8): ed.feed((rd.standard_normal(int(2.5 * CE.SR)) * 0.05).astype(np.float32), 2.5 * k)
    seqs = [e['seq'] for e in ed.events]; kinds = {e['kind'] for e in ed.events}
    assert len(seqs) > 8 and seqs == sorted(set(seqs)) and all(b > a for a, b in zip(seqs, seqs[1:])), seqs
    assert 'feed' in kinds and 'state' in kinds and 'plan' in kinds and 'render' in kinds, kinds
    fe = [e for e in ed.events if e['kind'] == 'feed'][-1]; assert fe['chunk_s'] == 2.5 and fe['rms'] > 0 and fe['new_notes'] >= 0 and fe['detect_ms'] >= 0, fe
    assert any(e['kind'] == 'state' and e['new'] == 'drone' for e in ed.events), [e for e in ed.events if e['kind'] == 'state']
    d = ed.debug(0)
    assert sorted(d['boards']) == ['1', '2', '3', '4', '5', '6'] and d['seq'] == seqs[-1] and d['engine']['state'] == ed.state, d['boards'].keys()
    assert all(b['state'] in ('silent', 'waiting', 'playing') for b in d['boards'].values()) and d['boards']['3']['instrument'] == 'violin'
    mid = seqs[len(seqs) // 2]; assert [e['seq'] for e in ed.debug(mid)['events']] == [x for x in seqs if x > mid]
    ed.set({'mute': ['flute']}); assert ed.debug(0)['boards']['5']['muted'] and ed.events[-1]['kind'] == 'steer'
    ed.session_f.close(); lines_ = [json.loads(x) for x in open(sess)]; assert [x['seq'] for x in lines_][:len(seqs)] == seqs
    assert len(lines_) == ed.seq
    for _ in range(600): ed.ev('x')
    assert len(ed.events) == 500 and ed.events[-1]['seq'] == ed.seq
    assert CE.Engine(stub_detect, stub_render, lambda p, a: None, lambda i: 'x', live=False).debug(0)['engine']['state'] == 'listening'
print('debug view: %d events, kinds %s' % (len(seqs), sorted(kinds)))

# 19. live engine: sound fed, then no more sound -> idle within 5 s and no new blocks; heard() writes the last N seconds (right length) and logs its path
import time
with tempfile.TemporaryDirectory() as tmp:
    wrote = {}
    el = CE.Engine(stub_detect, stub_render, lambda p, a: wrote.__setitem__(os.path.basename(p), len(a)), lambda i: f'b{i}.wav', live=True, session_path=os.path.join(tmp, 'e.jsonl'))
    rd = np.random.default_rng(4)
    for k in range(6): el.feed((rd.standard_normal(int(2.5 * CE.SR)) * 0.05).astype(np.float32), 2.5 * k)
    assert el.state in ('drone', 'free', 'locked'), el.state
    t_stop = time.time()
    while el.state != 'idle' and time.time() - t_stop < 8: time.sleep(0.1)
    t_idle = time.time() - t_stop
    assert el.state == 'idle' and t_idle <= 5.0, (el.state, t_idle)
    time.sleep(1.0); n_blocks = len(el.blocks); n_ids = el.block_id; time.sleep(2.0)
    assert len(el.blocks) == n_blocks and el.block_id == n_ids, 'blocks were planned after the sound stopped'
    assert not any(b.get('section') == 'ending' for b in el.blocks), 'idle must not play an ending chord'
    h = el.heard(10, tmp); assert h['seconds'] == 10.0 and os.path.basename(h['path']).startswith('heard-') and wrote[os.path.basename(h['path'])] == 10 * CE.SR, (h, wrote)
    assert len(h['notes_per_5s']) == 2 and sum(q['notes'] for q in h['notes_per_5s']) == h['notes'] > 0, h
    h2 = el.heard(60, tmp); assert h2['seconds'] == 15.0, h2          # only 15 s were fed
    el.session_f.close(); assert any(json.loads(x).get('path') == h['path'] for x in open(os.path.join(tmp, 'e.jsonl')) if '"heard_saved"' in x)
    el.feed((rd.standard_normal(int(2.5 * CE.SR)) * 0.05).astype(np.float32), 15.0); assert el.state != 'idle', el.state      # sound again: it carries on
print('live idle: idle after %.1f s without sound, no new blocks, no ending; heard() wrote %.0f s of audio' % (t_idle, h['seconds']))

# 21. phrase lock never ends while the box plays (owner's run, Dec 3 19:04: "ended" at 97.9 s while notes kept coming). A tune that never repeats,
#     heard thinly like the phone mic (60% of the beats, gaps up to 3.5 s), at a steady level for 120 s: never "ended", the blocks cover every moment
#     from the first phrase block to 120 s (no gap > 1 s); then the box stops (silence): it ends within QUIET_S + a piece. A stop while notes keep
#     coming comes back by itself to the phrase; "asked to end" stays ended.
rng5 = np.random.default_rng(5)
thin = [{'t': 0.5 * i + 0.1, 'end': 0.5 * i + 0.45, 'midi': int(rng5.choice(SC)), 'amp': 0.9 if i % 3 == 0 else 0.55} for i in range(240) if rng5.random() < 0.6]
assert max(b['t'] - a['t'] for a, b in zip(thin, thin[1:])) >= 3.0          # the test has real holes in what is heard
def mk_thin():
    box = {}
    def det(seg):
        e = box['e']; t_end = e.t_now; w0 = t_end - len(seg) / CE.SR
        return [{'t': n['t'] - w0, 'end': n['end'] - w0, 'midi': n['midi'], 'amp': n['amp']} for n in thin if w0 <= n['t'] < t_end]
    box['e'] = CE.Engine(det, render, lambda p, a: None, lambda i: 'x', live=False); return box['e']
rd5 = np.random.default_rng(6); noise = lambda: (rd5.standard_normal(int(2.5 * CE.SR)) * 0.05).astype(np.float32)
e5 = mk_thin(); t = 0.0; seen5 = []
while t + 2.5 <= 120: st = e5.feed(noise(), t); t += 2.5; seen5.append(st['state'])
assert 'ended' not in seen5 and seen5[-1] == 'phrase', (seen5, st['log'])
mb5 = sorted([b for b in e5.blocks if b.get('kind') == 'music' and not b.get('dropped')], key=lambda b: b['start'])
p0 = min(b['start'] for b in mb5 if b.get('phrase')); covered = p0; worst5 = 0.0
for b in mb5:
    if b['start'] + b['dur'] <= p0: continue
    worst5 = max(worst5, b['start'] - covered); covered = max(covered, b['start'] + b['dur'])
worst5 = max(worst5, 120.0 - covered)
assert worst5 <= 1.0, (worst5, covered)
last_note = thin[-1]['t']
while t + 2.5 <= 140 and e5.state != 'ended': e5.feed(np.zeros(int(2.5 * CE.SR), np.float32), t); t += 2.5
end5 = t - last_note
assert e5.state == 'ended' and end5 <= CE.QUIET_S + 2.5 + 0.5, (e5.state, t, last_note)
assert any(b.get('section') == 'ending' for b in e5.blocks)
e6 = mk_thin(); t = 0.0
while t + 2.5 <= 60: e6.feed(noise(), t); t += 2.5
assert e6.state == 'phrase'
e6.stop(e6.t_now - 1.0, 'the box stopped'); n6 = len(e6.blocks); seen6 = []
for _ in range(4): st = e6.feed(noise(), t); t += 2.5; seen6.append(st['state'])
assert seen6[-1] == 'phrase' and seen6.index('phrase') <= 1 and e6.stopped_at is None and e6.resumed_n == 1, (seen6, st['log'])
assert any(b.get('kind') == 'music' and b.get('phrase') for b in e6.blocks[n6:]), 'no new blocks after coming back'
e6.set({'end': True}); assert e6.state == 'ended'
for _ in range(3): e6.feed(noise(), t); t += 2.5
assert e6.state == 'ended', 'asked to end must stay ended'
print(f"phrase, heard thinly for 120 s: never ended, longest gap {worst5:.2f} s, phrase at {e5.phrase_at:.1f} s; ended {end5:.1f} s after the last note when the box stopped; "
      f"a false stop came back after {seen6.index('phrase') + 1} piece(s)")
# board-wizard task 14 (R9): the drone and the final chord leave out the muted roles (the feel's mute and the overrides' mute, as arrange gets them)
noop = lambda *a, **k: None
ends = []      # the lines the ending chord is rendered with
rec_render = lambda lines, dur, tail, fade_out=False, reverb=0.42, **kw: ((ends.append(lines) if fade_out else None), (np.zeros(10, np.float32), {'tracks': [{'role': r} for r in lines]}))[1]
def drone_eng(feel=None, mute=None):
    d = CE.Engine(noop, rec_render, noop, lambda i: f'/tmp/concert_engine_test_mute_{i}.wav', live=False, feel=feel)
    d.key = (9, 'minor'); d.beat = {'period': 0.5, 'phase': 0.0, 'fit': 1.0}; d.notes = []
    if mute is not None: d.set({'mute': mute})
    return d
def shape(lines): return {r: [[(n['midi'], round(n['t'], 3), round(n['amp'], 3)) for n in ln] for ln in ls] for r, ls in lines.items()}
# nothing muted: the drone is what the engine gave before this task (read from the unchanged code, A minor, beat 0.5 s, 3 s)
assert shape(drone_eng().drone_lines(0.0, 3.0)) == {'strings': [[(57, 0.0, 0.3)], [(64, 0.0, 0.27)]]}
assert shape(drone_eng({'harmony': 'dark'}).drone_lines(0.0, 3.0)) == {'strings': [[(57, 0.0, 0.4)], [(64, 0.0, 0.36)]], 'bass': [[(45, 0.0, 0.5)]]}
assert shape(drone_eng({'harmony': 'bright'}).drone_lines(0.0, 3.0)) == {'strings': [[(69, 0.0, 0.3)], [(76, 0.0, 0.27)]], 'flute': [[(81, 0.0, 0.24)]]}
assert shape(drone_eng({'style': 'waltz'}).drone_lines(0.0, 3.0)) == {'strings': [[(64, t, 0.27) for t in (0.5, 1.0, 2.0, 2.5)], [(72, t, 0.27) for t in (0.5, 1.0, 2.0, 2.5)]], 'bass': [[(45, 0.0, 0.33), (45, 1.5, 0.33)]]}
assert list(drone_eng({'harmony': 'dark'}).drone_lines(0.0, 3.0)) == ['strings', 'bass']
print('mute, nothing muted: the drone lines are as before (4 feels)')
# override mute and feel mute: no strings in the drone, the rest stays
for d in (drone_eng({'harmony': 'dark'}, ['strings']), drone_eng({'harmony': 'dark', 'mute': ['strings']})):
    dl = d.drone_lines(0.0, 3.0); assert 'strings' not in dl and shape(dl) == {'bass': [[(45, 0.0, 0.5)]]}, dl
    d.make_drone(0.0, 3.0); assert d.blocks[-1]['roles'] == ['bass'], d.blocks[-1]
print('mute strings (override, then feel): the drone has only', list(dl))
# every drone role muted: no lines, make_drone emits no block, and plan() in the drone state carries on without lines
for feel in ({}, {'harmony': 'dark'}, {'harmony': 'bright'}, {'style': 'waltz'}):
    d = drone_eng(feel, ['strings', 'bass', 'flute'])
    assert d.drone_lines(0.0, 3.0) == {}, feel
    n0 = d.block_id; d.make_drone(0.0, 3.0); assert d.blocks == [] and d.block_id == n0, d.blocks
d.state = 'drone'; d.plan(0.0); assert d.blocks == [] and d.plan_end is not None and d.plan_end >= 4.5, (d.blocks, d.plan_end)
print('mute strings, bass, flute: no drone lines, no drone block; plan() goes on to %.1f s with nothing to play' % d.plan_end)
# the ending: a locked engine on the C F G C loop (section 3); nothing muted = the chord as before; mute strings + inner = neither;
# changing the mute prepares it again (through plan); every ending role muted = emit_ending emits nothing
def locked_eng(mute=None):
    e = CE.Engine(noop, rec_render, noop, lambda i: f'/tmp/concert_engine_test_end_{i}.wav', live=False)
    e.A, e.tmpl, e.lbeat, e.loop, e.state = A, tm, {'period': 0.5, 'phase': 0.0}, {'L': 6.0, 'match': 1.0, 'at': 0.0}, 'locked'
    e.clock = {'t': 0.0, 'th': 0.0, 's': 1.0, 'ds': 0.0}
    if mute is not None: e.set({'mute': mute})
    return e
del ends[:]; e = locked_eng(); e.plan(0.0)
assert len(ends) == 1 and {r: [[n['midi'] for n in ln] for ln in ls] for r, ls in ends[0].items()} == {'strings': [[60], [64], [67]], 'bass': [[48]], 'flute': [[84]], 'inner': [[64]]}, ends
e.plan(0.0); assert len(ends) == 1, 'the ending was prepared again with nothing changed'
e.set({'mute': ['strings', 'inner']}); e.plan(0.0)
assert len(ends) == 2 and set(ends[-1]) == {'bass', 'flute'}, [list(x) for x in ends]
e.stop(e.t_now, 'the box stopped'); eb = [b for b in e.blocks if b.get('section') == 'ending']
assert len(eb) == 1 and sorted(t['role'] for t in eb[0]['tracks']) == ['bass', 'flute'], eb
print('mute strings + inner: the ending has', sorted(ends[-1]), '(prepared again when the mute changed)')
del ends[:]; e = locked_eng(['strings', 'bass', 'flute', 'inner']); e.plan(0.0)
assert ends == [] and e.ending is not None and e.ending['audio'] is None, (ends, e.ending)
e.plan(0.0); assert ends == []
e.stop(e.t_now, 'the box stopped'); assert not any(b.get('section') == 'ending' for b in e.blocks) and e.blocks[-1]['kind'] == 'cancel', e.blocks[-1]
e2 = locked_eng(['strings', 'bass']); e2.feel = CE.norm_feel({'mute': ['flute', 'inner']}); e2.plan(0.0)
assert e2.ending['audio'] is None and ends == [], 'the feel mute and the override mute together leave the ending empty'
print('every ending role muted (override, or feel + override): nothing rendered, the box stops with no ending block')
print('ok')
