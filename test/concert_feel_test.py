"""Feel + variety in the concert engine (spec concert-engine, task 12). Plain asserts; no models, no network.
Run: ~/venvs/ddsp/bin/python test/concert_feel_test.py"""
import os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
import concert_engine as CE

# a synthetic template: 8 bars of 3 beats of 0.5 s (L = 12 s) in C major, each bar held on notes that fit a major and a minor chord
BAR = [[69, 72, 76], [67, 71, 74], [65, 69, 72], [67, 71, 74], [64, 67, 71], [69, 72, 76], [62, 65, 69], [67, 71, 74]]
def template():
    notes = []
    for i, ms in enumerate(BAR):
        for k, m in enumerate(ms): notes.append({'t': i * 1.5 + k * 0.5, 'end': i * 1.5 + k * 0.5 + 0.9, 'midi': m, 'amp': 0.8})
    return notes
TMPL, L, BEAT = template(), 12.0, {'period': 0.5, 'phase': 0.0}

def minor_count(harmony):
    A = CE.analyse(TMPL, L, BEAT, harmony); return sum(1 for c in A['chords'] if (A['tri'][c][1] - A['tri'][c][0]) % 12 == 3), A

def amps(out): return [n['amp'] for ls in out.values() for ln in ls for n in ln]

# harmony: dark gives more minor chords than bright
dark, A = minor_count('dark'); bright, _ = minor_count('bright'); auto, _ = minor_count('auto')
assert dark > bright, (dark, bright)
assert CE.analyse(TMPL, L, BEAT)['chords'] == CE.analyse(TMPL, L, BEAT, 'auto')['chords']      # no harmony = today's choice

# mute: the role is gone from arrange's output (and the others stay)
full = CE.arrange(A, 'tutti', None, None, None, 0, L)
cut = CE.arrange(A, 'tutti', None, None, ['trumpet', 'flute'], 0, L)
assert 'trumpet' in full and 'flute' in full and 'trumpet' not in cut and 'flute' not in cut and 'violin' in cut

# seeded variety: same seed = same arrangement, another seed differs (variety 1)
def arr(seed, block, variety=1.0, section='counter'):
    return CE.arrange(A, section, None, None, None, 0, L, np.random.default_rng(seed * 7919 + block), variety)
assert arr(5, 3) == arr(5, 3)
assert any(arr(1, b, 1.0, s) != arr(2, b, 1.0, s) for b in range(1, 6) for s in ('melody', 'counter', 'grand'))
assert CE.arrange(A, 'counter', None, None, None, 0, L) == CE.arrange(A, 'counter', None, None, None, 0, L)
# the form: the first section never moves; with variety 1 some seed reorders it; the same seed gives the same order
base = list(CE.FORM)
orders = [CE.form_order(base, 1.0, s) for s in range(12)]
assert all(o[0] == base[0] and sorted(o) == sorted(base) for o in orders) and any(o != base for o in orders)
assert CE.form_order(base, 1.0, 4) == CE.form_order(base, 1.0, 4) and CE.form_order(base, 0.0, 4) == base

# intensity scales the note amps
lo, hi = amps(CE.arrange(A, 'melody', None, 0.4, None, 0, L)), amps(CE.arrange(A, 'melody', None, 0.8, None, 0, L))
assert np.mean(hi) > np.mean(lo) + 0.1, (np.mean(lo), np.mean(hi))

# the engine: feel normalised, shown in status, set_feel re-analyses a found loop, empty feel = today's engine
noop = lambda *a, **k: None
e = CE.Engine(noop, noop, noop, noop, live=False)
assert e.feel['variety'] == 0 and e.feel['mute'] == [] and e.feel['drone'] and e.feel['reverb'] == 0.42 and e.feel['form'] == base
e.A, e.tmpl, e.lbeat, e.loop, e.state = CE.analyse(TMPL, L, BEAT), TMPL, BEAT, {'L': L, 'match': 1.0, 'at': 0.0}, 'locked'
before = e.status()['chords']; assert e.status()['feel']['harmony'] == 'auto'
st = e.set_feel({'harmony': 'dark', 'mute': ['trumpet', 'kazoo'], 'intensity': 9, 'reverb': 0.1, 'drone': False, 'variety': 1, 'seed': 7, 'style': 'bogus'})
f = st['feel']; assert (f['harmony'], f['mute'], f['intensity'], f['reverb'], f['drone'], f['seed'], f['style']) == ('dark', ['trumpet'], 1.3, 0.15, False, 7, 'auto')
assert sum(c.endswith('m') for c in st['chords']) >= sum(c.endswith('m') for c in before)
e.block_id = 4; parts = e.block_parts(0, L); assert 'trumpet' not in parts
assert [e.sect(j) for j in range(14)] == [e.sect(j) for j in range(14)]
assert set(e.sect(j) for j in range(6, 40)) <= set(base[-3:])

# task 15: motion, register, and the drone follow the feel
def stats(out, role):
    ns = [n for ln in out.get(role, []) for n in ln]; return len(set(round(n['t'], 3) for n in ns)), (np.mean([n['midi'] for n in ns]) if ns else 0)   # onsets (a chord is one)
still, flow, lively = [CE.arrange(A, 'counter', 'legato', 0.6, None, 0, L, motion=m) for m in ('still', 'flowing', 'lively')]
assert stats(still, 'strings')[0] < stats(flow, 'strings')[0] < stats(lively, 'strings')[0], [stats(o, 'strings')[0] for o in (still, flow, lively)]
assert stats(still, 'flute')[0] < stats(flow, 'flute')[0] < stats(lively, 'flute')[0], [stats(o, 'flute')[0] for o in (still, flow, lively)]
assert CE.arrange(A, 'counter', None, None, None, 0, L) == CE.arrange(A, 'counter', None, None, None, 0, L, lean=0, motion='still')
dk, br = CE.arrange(A, 'counter', 'legato', 0.6, None, 0, L, lean=-1), CE.arrange(A, 'counter', 'legato', 0.6, None, 0, L, lean=1)
for r in ('strings', 'bass', 'flute'): assert stats(dk, r)[1] < stats(br, r)[1], r
assert CE.norm_feel({'motion': 'lively'})['motion'] == 'lively' and CE.norm_feel({'motion': 'x'})['motion'] == 'still'
assert (CE.feel_lean(CE.norm_feel({'harmony': 'dark'})), CE.feel_lean(CE.norm_feel({'harmony': 'bright'})), CE.feel_lean(CE.norm_feel({}))) == (-1, 1, 0)
def drone(feel):
    d = CE.Engine(noop, noop, noop, noop, live=False, feel=feel); d.key = (0, 'major'); d.beat = {'period': 0.5, 'phase': 0.0}; d.notes = []
    return d.drone_lines(0.0, 3.0)
dd, db, d0 = drone({'harmony': 'dark', 'intensity': 0.6}), drone({'harmony': 'bright', 'intensity': 1.2, 'motion': 'lively'}), drone({})
assert 'bass' in dd and 'flute' not in dd and 'flute' in db and 'bass' not in db and set(d0) == {'strings'}
assert dd['strings'][0][0]['midi'] < db['strings'][0][0]['midi']
assert drone({'harmony': 'dark', 'intensity': 0.6})['strings'][0][0]['amp'] < drone({'harmony': 'dark', 'intensity': 1.2})['strings'][0][0]['amp']   # the opening's loudness follows the feel
assert len(db['flute'][0]) > 1 and len(dd['bass'][0]) == 1       # lively: a pulse on the beats; dark and still: a held note
dw = drone({'style': 'waltz'}); assert len(dw['bass'][0]) == 2 and all(round(n['t'] / 0.5) % 3 for n in dw['strings'][0]) and len(dw['strings'][0]) == 4   # 1: bass, 2 and 3: the chord

# regression: arrange never fails on an empty candidate list (min() arg is an empty sequence), whatever the harmony
FEEL = {'form': ['soft', 'melody', 'breath', 'counter', 'breath'], 'mute': ['trumpet'], 'intensity': 0.5, 'style': 'legato', 'motion': 'still'}
for harmony in ('auto', 'dark', 'bright'):
    Ah = CE.analyse(TMPL, L, BEAT, harmony); lean = {'auto': 0, 'dark': -1, 'bright': 1}[harmony]
    for sec in list(CE.SECTIONS):
        for style in ('legato', 'waltz'):
            for mute in (FEEL['mute'], None):
                CE.arrange(Ah, sec, style, FEEL['intensity'], mute, 0, L, lean=lean, motion=FEEL['motion'])
                CE.arrange(Ah, sec, style, FEEL['intensity'], mute, 0, L, np.random.default_rng(3), 1.0, lean, 'lively')
print('ok')
