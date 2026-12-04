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
# task 17: concert styles. genre is a feel key; classical is the default and today's sound
assert CE.norm_feel({})['genre'] == 'classical' and CE.norm_feel({'genre': 'disco'})['genre'] == 'classical'
assert [CE.norm_feel({'genre': g})['genre'] for g in CE.GENRES] == list(CE.GENRES)
assert CE.norm_feel({'genre': 'ambient'})['reverb'] > CE.norm_feel({'genre': 'jazz'})['reverb'] and CE.norm_feel({'genre': 'ambient', 'reverb': 0.3})['reverb'] == 0.3
assert CE.analyse(TMPL, L, BEAT)['chords'] == CE.analyse(TMPL, L, BEAT, 'auto', 'classical')['chords']

# jazz chords: seventh chords only (maj7, m7, 7), the dominant is 7 (also in a minor key), chords are the fitting ones; classical has none
Aj = CE.analyse(TMPL, L, BEAT, 'auto', 'jazz'); Ac = CE.analyse(TMPL, L, BEAT)
assert all(n.endswith(('maj7', 'm7', '7')) for n in Aj['cnames']) and not any('7' in n for n in Ac['cnames']), (Aj['cnames'], Ac['cnames'])
assert all(len(x) == 4 for x in Aj['cpcs']) and all(len(x) == 3 for x in Ac['cpcs'])
assert [CE.seventh_chord([0, 2, 4, 5, 7, 9, 11], i, 'major')[1] if CE.seventh_chord([0, 2, 4, 5, 7, 9, 11], i, 'major') else None for i in range(7)] == ['maj7', 'm7', 'm7', 'maj7', '7', 'm7', None]
assert CE.seventh_chord([9, 11, 0, 2, 4, 5, 7], 4, 'minor')[1] == '7' and CE.seventh_chord([9, 11, 0, 2, 4, 5, 7], 6, 'minor')[1] == '7'     # E7 and G7 in A minor
# ii-V motion: when the bar fits both, the chord after a ii is the V (a bar of D F A C then G B D F: Dm7 -> G7)
IIV = [{'t': 0.0, 'end': 1.4, 'midi': m, 'amp': 0.8} for m in (62, 65, 69, 72)] + [{'t': 1.5, 'end': 2.9, 'midi': m, 'amp': 0.8} for m in (67, 71, 74, 77)] \
      + [{'t': 3.0, 'end': 4.4, 'midi': m, 'amp': 0.8} for m in (60, 64, 67, 71)]
Ai = CE.analyse(IIV, 4.5, BEAT, 'auto', 'jazz'); assert Ai['cnames'][:3] == ['Dm7', 'G7', 'Cmaj7'], Ai['cnames']
# pop favours I-V-vi-IV; ambient has sus2/add9 colours; cinematic leans minor
assert any(n.endswith(('sus2', 'add9')) for n in CE.analyse(TMPL, L, BEAT, 'auto', 'ambient')['cnames'])
amin = lambda A: sum(n.endswith('m') for n in A['cnames'])
assert amin(CE.analyse(TMPL, L, BEAT, 'auto', 'cinematic')) >= amin(Ac)

# walking bass: quarter notes (one per beat), the root first, chord tones between, a half-step approach to the next bar's root on the last beat
Pj = [[0, 4, 7, 11], [5, 9, 0, 4], [7, 11, 2, 5], [0, 4, 7, 11]]; bars4 = [(i * 2.0, i * 2.0 + 2.0) for i in range(4)]
wb = CE.walking_bass(bars4, Pj, 0.5, 40, 55, 48, 0.6, 0.0, 8.0)
assert len(wb) == 16 and all(abs((n['t'] % 0.5)) < 1e-9 for n in wb) and all(n['end'] - n['t'] > 0.4 for n in wb)
for j in range(4):
    bar = wb[4 * j:4 * j + 4]; assert bar[0]['midi'] % 12 == Pj[j][0] and all(n['midi'] % 12 in Pj[j] for n in bar[1:3]), j
    assert abs(bar[3]['midi'] - wb[4 * ((j + 1) % 4)]['midi']) == 1, j      # approach: a half step from the next bar's root
assert wb == CE.walking_bass(bars4, Pj, 0.5, 40, 55, 48, 0.6, 0.0, 8.0)
jz = CE.arrange(Aj, 'counter', None, None, None, 0, L, genre='jazz'); assert len(jz['bass'][0]) == sum(round((b - a) / 0.5) for a, b in Aj['bars'])

# drum patterns: on the bar and beat grid, by genre
bars44 = [(0.0, 2.0), (2.0, 4.0)]; roots = [0, 7]
def kinds(genre, section='counter', bars=bars44, p=0.5): 
    h = CE.drum_hits(genre, section, bars, roots, p, 0.6, 0.0, bars[-1][1]); return h, sorted((round(x['t'], 3), x['kind']) for x in h)
pop, pk = kinds('pop'); assert [t for t, k in pk if k == 'kick'] == [0.0, 1.0, 2.0, 3.0] and [t for t, k in pk if k == 'snare'] == [0.5, 1.5, 2.5, 3.5]   # kick 1+3, snare 2+4
assert [t for t, k in pk if k == 'hat'] == [round(0.25 * i, 3) for i in range(16)]                                                                      # hats on eighths
pop3, pk3 = kinds('pop', bars=[(0.0, 1.5), (1.5, 3.0)]); assert [t for t, k in pk3 if k == 'snare'] == [1.0, 2.5] and [t for t, k in pk3 if k == 'kick'][:2] == [0.0, 0.75]
jazz, jk = kinds('jazz'); assert {k for t, k in jk} == {'ride', 'brush'} and [t for t, k in jk if k == 'ride'][:5] == [0.0, 0.5, round(0.5 + 1 / 3, 3), 1.0, 1.5]   # quarters + the swung skip
cin, ck = kinds('cinematic', 'tutti'); assert {k for t, k in ck} == {'timp'} and [t for t, k in ck][:1] == [0.0] and len(ck) >= 2 + 4        # downbeats + the build in the last bar
assert all(h.get('midi') is not None and h['midi'] < 52 for h in cin)                                                                              # tuned low
assert kinds('classical')[0] == [] and kinds('ambient')[0] == []
assert [x for x in CE.drum_hits('pop', 'counter', bars44, roots, 0.5, 0.6, 1.0, 2.0)] and all(1.0 <= x['t'] < 2.0 for x in CE.drum_hits('pop', 'counter', bars44, roots, 0.5, 0.6, 1.0, 2.0))
# the hits are synthesized in code: low for kick/timp, high for hats; a track places them where they are due
def lf(w): P = np.abs(np.fft.rfft(w)) ** 2; f = np.fft.rfftfreq(len(w), 1 / CE.SR); return P[f < 150].sum() / P.sum()      # the share of the energy below 150 Hz
assert lf(CE.synth_hit('kick')) > 0.6 and lf(CE.synth_hit('timp', 38)) > 0.6 and lf(CE.synth_hit('hat')) < 0.05 and lf(CE.synth_hit('ride')) < 0.05 and lf(CE.synth_hit('snare')) < 0.3
tr = CE.perc_track([{'t': 1.0, 'end': 1.1, 'kind': 'kick', 'amp': 1.0}], 3 * CE.SR); assert np.abs(tr[:CE.SR]).max() == 0 and np.abs(tr[CE.SR:CE.SR + 800]).max() > 0.1
# the arrangement: genre adds the 'perc' line (jazz, pop, cinematic only); mute perc takes it away; classical's roles are unchanged
for g, has in (('classical', False), ('jazz', True), ('pop', True), ('ambient', False), ('cinematic', True)):
    Ag = CE.analyse(TMPL, L, BEAT, 'auto', g); o = CE.arrange(Ag, 'grand', None, None, None, 0, L, genre=g); assert ('perc' in o) == has, g
    if has: assert 'perc' not in CE.arrange(Ag, 'grand', None, None, ['perc'], 0, L, genre=g)
# ambient: the tune stays with the box (no violin, no trumpet), chords held for two bars: far fewer onsets than classical
Aa = CE.analyse(TMPL, L, BEAT, 'auto', 'ambient'); oa, oc = CE.arrange(Aa, 'grand', None, None, None, 0, L, genre='ambient'), CE.arrange(Ac, 'grand', None, None, None, 0, L)
assert 'violin' not in oa and 'trumpet' not in oa and sum(len(ln) for ls in oa.values() for ln in ls) * 3 < sum(len(ln) for ls in oc.values() for ln in ls)
# the halls: ambient's tail is the longest, jazz's the shortest; classical is today's hall
rts = {g: CE.rt_of(CE.make_ir(*CE.GENRES[g]['hall'], np.random.default_rng(7))) for g in CE.GENRES}
assert max(rts, key=rts.get) == 'ambient' and min(rts, key=rts.get) == 'jazz' and CE.GENRES['ambient']['tail'] == max(v['tail'] for v in CE.GENRES.values()), rts
assert CE.role_instrument('violin', 'jazz') == 'sax' and CE.role_instrument('violin') == 'violin' and CE.role_instrument('bass', 'jazz') == 'sax'
# the engine: a classical engine calls render as before (no genre argument), another genre names itself; analyse follows the feel's genre
calls = []; rec = lambda lines, dur, tail, fade_out=False, reverb=0.42, **kw: (calls.append((tail, kw)), (np.zeros(10, np.float32), {}))[1]
for g in ('classical', 'jazz'):
    eg = CE.Engine(noop, rec, noop, noop, live=False, feel={'genre': g}); eg.A, eg.tmpl, eg.lbeat, eg.loop, eg.state = CE.analyse(TMPL, L, BEAT, 'auto', g), TMPL, BEAT, {'L': L, 'match': 1.0, 'at': 0.0}, 'locked'
    eg.set_feel({'genre': g}); assert ('7' in ''.join(eg.status()['chords'])) == (g == 'jazz'), eg.status()['chords']; eg.prepare_ending()
assert calls[0] == (2.5, {}) and calls[1] == (2.5, {'genre': 'jazz'}), calls
print('ok')
