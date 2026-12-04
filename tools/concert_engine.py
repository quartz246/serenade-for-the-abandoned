"""The concert engine: it listens to a music box while it plays and has the boards play along with it, in step.

  ears     the box's notes, heard by basic-pitch (tools/notes-worker.py) in a rolling window as the audio arrives
  beat     the beat period and phase that the note onsets line up on best; the bar (3 or 4 beats) from where the accents fall
  loop     a music box repeats its tune exactly: the lag at which the notes repeat (per pitch class) is the loop length
  clock    template time -> stream time, refit from every matched note (so the boards slow down with the spring)
  arrange  each loop like a small orchestra, the chords fitted per bar to what the box plays: a string section (3 voices,
           voice-led), bass, the violin singing the long notes of the tune, a flute counter-melody, an inner voice and a
           trumpet; it builds up loop by loop (soft -> melody -> counter -> tutti -> breath -> grand ...), waltz texture in 3/4
  render   each block (a loop, or part of one) is rendered on the GPU by the DDSP instruments before it is due
  end      when the box stops, the boards stop with it on a held final chord (rendered ahead, so it is instant)

Before the loop is known (the first time through), the boards hold a soft drone on the beat, so the concert starts early.
Kiro agents (or anything) read status() and steer with set(): section, intensity, style, mute, end.
rehearse() runs this exact engine in simulated real time on a recording (optionally with the spring running down)."""
import collections, json, math, os, threading, time
import numpy as np

SR = 16000
NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
# the bass (the tenor sax) is nearly silent below midi 45 (measured: 43 is 13 dB under 50): its notes stay at 45 or above
# role -> (DDSP instrument, board, colour, pan, mix gain)
ROLES = {'strings': ('violin', 3, '#ff9f1c', 0.0, 0.5), 'violin': ('violin', 4, '#3dff8a', -0.35, 1.0), 'bass': ('sax', 2, '#ff4d6d', 0.1, 0.85),
         'flute': ('flute', 5, '#2ec4ff', 0.45, 0.65), 'trumpet': ('trumpet', 1, '#ffd27a', -0.15, 0.45), 'inner': ('flute2', 6, '#f8bbd0', 0.6, 0.5)}
SECTIONS = {'drone': (['strings'], 0.3, 'legato'), 'soft': (['strings', 'bass'], 0.42, 'legato'), 'melody': (['strings', 'bass', 'violin'], 0.52, 'legato'),
            'counter': (['strings', 'bass', 'violin', 'flute'], 0.62, 'waltz'), 'tutti': (['strings', 'bass', 'violin', 'flute', 'inner', 'trumpet'], 0.8, 'legato'),
            'breath': (['strings', 'violin', 'flute'], 0.48, 'legato'), 'grand': (['strings', 'bass', 'violin', 'flute', 'inner', 'trumpet'], 0.92, 'waltz')}
FORM, AFTER = ['soft', 'melody', 'counter', 'tutti', 'breath', 'grand'], ['tutti', 'breath', 'grand']
KEEP_S = 120            # the engine keeps this many seconds of what it was fed (and the notes heard in them), for /engine/heard
PHRASE_S = 25.0         # task 20: this many seconds of music, then the first window becomes a provisional loop ("phrase lock")
IDLE_S = 4.0            # no piece of sound for this long (wall time): the live engine stops planning and goes idle
QUIET_S, QUIET_MAX_S = 4.0, 8.0   # task 21, phrase lock: the box stopped = no note for QUIET_S and a low level, or no note for QUIET_MAX_S
PREROLL = 0.03          # a bowed/blown note speaks a little after it starts: start the boards' notes this much early
def pre(role): return 0.0 if role == 'perc' else PREROLL      # a drum hit speaks at once

# ---------------------------------------------------------------- concert styles (task 17, R13) ---------------------------
# genre -> the feel's defaults (form, wet level, motion), the hall (seconds of impulse response, reverb time, smoothing taps), the block's
# tail, the chord vocabulary and the percussion. classical is today's concert, bit for bit.
GENRES = {
    'classical': {'form': list(FORM), 'reverb': 0.42, 'motion': 'still', 'hall': (2.2, 1.8, 6), 'tail': 1.8, 'perc': False},
    'jazz': {'form': ['soft', 'melody', 'counter', 'tutti', 'breath', 'counter'], 'reverb': 0.28, 'motion': 'lively', 'hall': (0.9, 0.6, 3), 'tail': 1.8, 'perc': True},
    'pop': {'form': ['soft', 'counter', 'tutti', 'grand', 'breath', 'tutti'], 'reverb': 0.25, 'motion': 'lively', 'hall': (0.7, 0.8, 2), 'tail': 1.8, 'perc': True},
    'ambient': {'form': ['soft', 'breath', 'melody', 'breath', 'soft', 'melody'], 'reverb': 0.7, 'motion': 'still', 'hall': (6.5, 5.5, 9), 'tail': 5.0, 'perc': False},
    'cinematic': {'form': ['soft', 'melody', 'tutti', 'grand', 'breath', 'grand'], 'reverb': 0.55, 'motion': 'still', 'hall': (3.5, 3.0, 6), 'tail': 3.0, 'perc': True},
}
ROLES['perc'] = ('perc', 1, '#ffd27a', 0.0, 0.7)       # synthesized in code (no instrument model); its lamp is board 1
LEAD_INST = {'jazz': 'sax'}                              # the tune's instrument by genre (the sax leads in jazz)

LEAD_PICK = {}                                           # the owner's pick of instrument per role (= per board), Engine.set instruments; wins over the genre's
INSTRUMENTS = ('violin', 'flute', 'flute2', 'trumpet', 'sax', 'synth', 'musicbox', 'hum', 'oo', 'haunt', 'ghostbrass')
def role_instrument(role, genre='classical'):
    if LEAD_PICK.get(role) in INSTRUMENTS: return LEAD_PICK[role]
    return LEAD_INST.get(genre, ROLES[role][0]) if role == 'violin' else ROLES[role][0]

def make_ir(sec, rt, smooth, rng, sr=SR):
    """a hall's impulse response (stereo noise with an exponential decay, softened by `smooth` taps)"""
    n = int(sec * sr); t = np.arange(n) / sr; d = np.exp(-6.9 * t / rt)
    ir = rng.standard_normal((n, 2)).astype(np.float32) * d[:, None]
    for c in range(2): ir[:, c] = np.convolve(ir[:, c], np.ones(smooth) / smooth, mode='same')
    ir[:int(0.012 * sr)] = 0; return ir / np.sqrt((ir ** 2).sum(0, keepdims=True))

def rt_of(ir, sr=SR):
    """the time (s) the decay curve of an impulse response (Schroeder integral) takes to fall 30 dB, x2: a reverb tail length (T60 from T30)"""
    e = np.cumsum((ir ** 2).sum(1)[::-1])[::-1]; db = 10 * np.log10(e / e[0] + 1e-12)
    return float(2 * np.argmax(db <= -30) / sr)

# percussion: synthesized in code, no samples and no models. A hit is {'t', 'end', 'kind', 'amp'[, 'midi']}; kinds below.
_NOISE = np.random.default_rng(11).standard_normal(SR * 2).astype(np.float32)
def _hp(x, k=1):
    for _ in range(k): x = np.concatenate([[0], np.diff(x)]).astype(np.float32)
    return x

def synth_hit(kind, midi=None, sr=SR):
    """one drum hit as a mono float array (peak about 1): kick, snare, hat, ride, brush, timp"""
    def env(n, tau): return np.exp(-np.arange(n) / sr / tau).astype(np.float32)
    if kind == 'kick':
        n = int(0.35 * sr); t = np.arange(n) / sr; f = 45 + 80 * np.exp(-t / 0.035); ph = 2 * np.pi * np.cumsum(f) / sr
        return (np.sin(ph) * env(n, 0.09)).astype(np.float32)
    if kind == 'snare':
        n = int(0.25 * sr); t = np.arange(n) / sr; nz = _hp(_NOISE[:n]); nz = nz / (np.abs(nz).max() + 1e-9)
        return ((0.8 * nz + 0.5 * np.sin(2 * np.pi * 190 * t)) * env(n, 0.06)).astype(np.float32)
    if kind == 'hat':
        n = int(0.09 * sr); nz = _hp(_NOISE[5000:5000 + n], 2); return (nz / (np.abs(nz).max() + 1e-9) * env(n, 0.022)).astype(np.float32)
    if kind == 'ride':
        n = int(0.6 * sr); t = np.arange(n) / sr; nz = _hp(_NOISE[9000:9000 + n], 2); nz = nz / (np.abs(nz).max() + 1e-9)
        ring = sum(np.sin(2 * np.pi * f * t) for f in (2300, 3150, 4100, 5200)) / 4
        return ((0.35 * nz + 0.65 * ring) * env(n, 0.16)).astype(np.float32)
    if kind == 'brush':
        n = int(0.22 * sr); t = np.arange(n) / sr; nz = _hp(_NOISE[20000:20000 + n], 1); nz = nz / (np.abs(nz).max() + 1e-9)
        return (nz * np.minimum(1, t / 0.03) * env(n, 0.09)).astype(np.float32)
    if kind == 'timp':
        n = int(1.4 * sr); t = np.arange(n) / sr; f0 = 440 * 2 ** (((midi if midi is not None else 38) - 69) / 12)
        f = f0 * (1 + 0.25 * np.exp(-t / 0.05)); ph = 2 * np.pi * np.cumsum(f) / sr
        return ((np.sin(ph) + 0.35 * np.sin(1.5 * ph) + 0.12 * np.sin(2.2 * ph)) * env(n, 0.55) * np.minimum(1, t / 0.004)).astype(np.float32) / 1.3
    raise ValueError(kind)

HIT_LEVEL = {'kick': 0.30, 'snare': 0.20, 'hat': 0.10, 'ride': 0.30, 'brush': 0.30, 'timp': 0.40}
def perc_track(hits, n, sr=SR):
    """all of a block's hits placed into one mono track of n samples"""
    y = np.zeros(n, np.float32)
    for h in hits:
        s = int(round(h['t'] * sr))
        if s >= n or s < -sr: continue
        w = synth_hit(h['kind'], h.get('midi'), sr) * HIT_LEVEL[h['kind']] * float(np.clip(h.get('amp', 0.7), 0, 1.2))
        a = max(0, -s); e = min(len(w), n - s)
        if e > a: y[s + a:s + e] += w[a:e]
    return y

def drum_hits(genre, section, bars, roots, p, I, th0, th1):
    """the drum pattern for template times [th0, th1) on the bar and beat grid (bars: (a, b) pairs; p: the beat; roots: the bar's chord root, a pitch
    class, for the timpani). pop: kick on 1+3 (4/4; 1 and the 'and' of 2 in 3/4), snare on 2+4 (the 3rd beat in 3/4), hats on eighths.
    jazz: ride (quarters and the swung skip) and brushes. cinematic: low timpani on the downbeats, a build into the loop's end in tutti/grand.
    classical and ambient: none."""
    hits = []
    def add(t, kind, amp, midi=None):
        if th0 - 1e-6 <= t < th1: hits.append({'t': t, 'end': t + 0.1, 'kind': kind, 'amp': float(amp), **({'midi': midi} if midi is not None else {})})
    g = 0.55 + 0.45 * I
    for j, (a, b) in enumerate(bars):
        nb = max(1, int(round((b - a) / p)))
        if genre == 'pop':
            kicks, snares = ((0, 2), (1, 3)) if nb >= 4 else ((0, 1.5), (2,))
            for k in kicks: add(a + k * p, 'kick', g)
            for k in snares: add(a + k * p, 'snare', 0.8 * g)
            st = p / 2 if p / 2 >= 0.2 else p
            for i in range(int((b - a) / st + 0.01)): add(a + i * st, 'hat', (0.9 if abs((i * st) / p - round(i * st / p)) < 1e-6 else 0.5) * g)
        elif genre == 'jazz':
            for k in range(nb):
                add(a + k * p, 'ride', 0.9 * g if k % 2 == 0 else 0.7 * g)
                if k % 2 == 1: add(a + (k + 2 / 3) * p, 'ride', 0.55 * g)      # the swung skip beat
            for k in range(1, nb, 2): add(a + k * p, 'brush', 0.8 * g)
        elif genre == 'cinematic':
            mid = int(near_tone([roots[j]], 36, 50, 41))
            peak = section in ('tutti', 'grand')
            if peak or section == 'counter' or (section == 'melody' and j % 2 == 0) or j == 0:
                add(a, 'timp', 1.0 if section == 'grand' else 0.8 * g, mid)
            if peak and j == len(bars) - 1:                 # the build: a hit on every beat of the loop's last bar, louder each time
                for k in range(nb): add(a + k * p, 'timp', (0.55 + 0.4 * (k + 1) / nb) * g, mid)
            if section == 'grand' and nb >= 3: add(a + (nb - 1) * p, 'snare', 0.5 * g)
    return hits

def seventh_chord(scale, i, mode):
    """the seventh chord on scale degree i as pitch classes [root, third, fifth, seventh] and its name suffix (maj7, m7, 7), or None (half-diminished)"""
    T = [scale[i], scale[(i + 2) % 7], scale[(i + 4) % 7], scale[(i + 6) % 7]]
    if mode == 'minor' and i == 4: T = [scale[4], (scale[6] + 1) % 12, scale[1], scale[3]]      # the dominant seventh in a minor key
    r = lambda x: (T[x] - T[0]) % 12
    q = {(4, 11): 'maj7', (3, 10): 'm7', (4, 10): '7'}.get((r(1), r(3))) if r(2) == 7 else None
    return (T, q) if q else None

def walking_bass(bars, cp, p, lo, hi, prev, I, th0, th1, rng=None, variety=0.0):
    """quarter notes, one per beat: the chord's root on the first beat, chord tones between, and on the last beat a chromatic approach (a half step
    above or below) to the next bar's root"""
    line = []
    for j, (a, b) in enumerate(bars):
        nb = max(1, int(round((b - a) / p))); pcs = cp[j]; nxt = cp[(j + 1) % len(bars)]
        cur = near_tone([pcs[0]], lo, hi, prev); notes = [cur]
        tones = [pcs[x] for x in (1, 2, 3) if x < len(pcs)] + [pcs[0]]
        for k in range(1, nb - 1):
            ts = tones[(k - 1) % len(tones):] + tones[:(k - 1) % len(tones)]
            if rng is not None and rng.random() < variety: ts = list(rng.permutation(ts))
            cur = near_tone(list(ts), lo, hi, cur); notes.append(cur)
        if nb >= 2:
            tgt = near_tone([nxt[0]], lo, hi, notes[-1]); ap = tgt + 1 if notes[-1] > tgt else tgt - 1
            notes.append(ap if lo - 1 <= ap <= hi + 1 else tgt)
        prev = notes[-1]
        for k, m in enumerate(notes):
            s0, s1 = max(a + k * p, th0), min(a + k * p + 0.92 * p, th1)
            if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': int(m), 'amp': 0.5 + 0.45 * I + (0.05 if k == 0 else 0), 'legato': False})
    return line

def sect_for(j): return FORM[j] if j < len(FORM) else AFTER[(j - len(FORM)) % len(AFTER)]

# ---------------------------------------------------------------- the feel (design: Feel) ----------------------------------
def norm_feel(feel):
    """a feel (any dict, every key optional) -> the settings the engine uses; unknown keys are dropped, values are clamped, missing keys
    mean today's behaviour (variety 0 = the same arrangement every time)"""
    f = feel if isinstance(feel, dict) else {}
    def num(k, lo, hi, d):
        try: return float(min(hi, max(lo, float(f[k]))))
        except (KeyError, TypeError, ValueError): return d
    def pick(k, ok, d): return f[k] if f.get(k) in ok else d
    form = [x for x in f.get('form', []) if x in SECTIONS] if isinstance(f.get('form'), list) else []
    mute = [x for x in f.get('mute', []) if x in ROLES] if isinstance(f.get('mute'), list) else []
    genre = pick('genre', tuple(GENRES), 'classical'); G = GENRES[genre]
    try: seed = int(f.get('seed', 0)) % (2 ** 31)
    except (TypeError, ValueError): seed = 0
    return {'form': form or list(G['form']), 'mute': mute, 'intensity': num('intensity', 0.4, 1.3, 1.0), 'style': pick('style', ('auto', 'waltz', 'legato'), 'auto'),
            'harmony': pick('harmony', ('auto', 'bright', 'dark'), 'auto'), 'reverb': num('reverb', 0.15, 0.8, G['reverb']), 'drone': bool(f.get('drone', True)),
            'variety': num('variety', 0.0, 1.0, 0.0), 'motion': pick('motion', ('still', 'flowing', 'lively'), G['motion']), 'seed': seed, 'genre': genre}

def feel_lean(f):
    """-1 dark (low register), 0 neutral, +1 bright (high register): from the harmony when it says, else from intensity and motion"""
    if f['harmony'] == 'dark': return -1
    if f['harmony'] == 'bright': return 1
    if f.get('genre') == 'cinematic': return -1                    # low strings
    if f['intensity'] <= 0.7: return -1
    if f['intensity'] >= 1.1 or f['motion'] == 'lively': return 1
    return 0

def form_order(form, variety, seed):
    """the sections in order: with probability variety two neighbouring sections after the first swap (the first never moves)"""
    order = list(form)
    if variety > 0 and len(order) >= 3:
        rng = np.random.default_rng(seed * 7919)
        if rng.random() < variety: i = int(rng.integers(1, len(order) - 1)); order[i], order[i + 1] = order[i + 1], order[i]
    return order

# ---------------------------------------------------------------- music analysis (pure functions, template time) ---------
def onset_clusters(notes, tol=0.03):
    out = []
    for n in sorted(notes, key=lambda n: n['t']):
        if out and n['t'] - out[-1][0] < tol: out[-1][1] += n['amp'] * (1.4 if n['midi'] < 72 else 1.0)
        else: out.append([n['t'], n['amp'] * (1.4 if n['midi'] < 72 else 1.0)])
    return out

def find_beat(notes):
    """the period (0.28-1.0 s) whose grid the onsets line up on best; octave errors resolved toward ~0.55 s"""
    oc = onset_clusters(notes)
    if len(oc) < 8: return None
    t = np.array([o[0] for o in oc]); w = np.array([o[1] for o in oc])
    ps = np.arange(0.28, 1.0, 0.0005)
    R = np.abs((w[None, :] * np.exp(2j * np.pi * t[None, :] / ps[:, None])).sum(1)) / w.sum()
    best = ps[np.argmax(R)]; rb = R.max()
    cands = [(p, R[np.argmin(np.abs(ps - p))]) for p in (best, best * 2, best / 2, best * 3) if 0.28 <= p < 1.0]
    good = [c for c in cands if c[1] >= 0.6 * rb]
    inband = [c for c in good if 0.4 <= c[0] <= 0.85]
    p = max(inband, key=lambda c: c[1])[0] if inband else min(good, key=lambda c: abs(c[0] - 0.55))[0]
    ph = np.angle((w * np.exp(2j * np.pi * t / p)).sum()) / (2 * np.pi) * p
    return {'period': float(p), 'phase': float(ph % p), 'fit': float(rb)}

def key_of(notes):
    pc = np.zeros(12)
    for n in notes: pc[n['midi'] % 12] += n['amp'] * min(1.0, max(0.1, n['end'] - n['t']))
    best = (-9, 0, 'major')
    for k in range(12):
        for prof, mode in ((MAJ, 'major'), (MIN, 'minor')):
            sc = [(x + k) % 12 for x in ([0, 2, 4, 5, 7, 9, 11] if mode == 'major' else [0, 2, 3, 5, 7, 8, 10])]
            out = sum(pc[i] for i in range(12) if i not in sc) / (pc.sum() + 1e-9)
            r = np.corrcoef(pc, np.roll(prof, k))[0, 1] - 4 * out
            if r > best[0]: best = (r, k, mode)
    return best[1], best[2]

def find_loop(notes, t_from, t_to, lo=3.0, hi=60.0):
    """the lag at which the notes repeat, per pitch class (50 Hz onset trains, smoothed, normalised cross-correlation)"""
    fr = 50; N = int((t_to - t_from) * fr) + 1
    if N < int(2 * lo * fr): return None
    X = np.zeros((12, N))
    for n in notes:
        i = int(round((n['t'] - t_from) * fr))
        if 0 <= i < N: X[n['midi'] % 12, i] += n['amp']
    g = np.exp(-0.5 * (np.arange(-4, 5) / 1.5) ** 2); X = np.array([np.convolve(x, g, mode='same') for x in X])
    M = 1 << int(np.ceil(np.log2(2 * N)))
    F = np.fft.rfft(X, M, axis=1); cc = np.fft.irfft(F * np.conj(F), M, axis=1)[:, :N].sum(0)   # sum_t x[t] x[t-l] over pcs
    e = np.cumsum((X ** 2).sum(0)); tot = e[-1]
    best = None; scores = np.zeros(N)
    for l in range(int(lo * fr), min(int(hi * fr), N - int(max(2.5, 0.35 * lo) * fr))):
        ov = N - l
        if ov < max(int(0.35 * l), int(2.5 * fr)): continue
        a = tot - e[l - 1]; b = e[ov - 1]                       # energy of x[l:], x[:ov]
        scores[l] = cc[l] / math.sqrt(a * b + 1e-9)
    if scores.max() <= 0: return None
    top = scores.max(); l = next(i for i in range(len(scores)) if scores[i] >= 0.92 * top and scores[i] == scores[max(0, i - 3):i + 4].max())
    # refine to 2 ms with note matching
    on = [(n['t'], n['midi'] % 12, n['amp']) for n in notes if t_from <= n['t'] <= t_to]
    def match(L):
        s = 0.0; c = 0.0
        for t, p, a in on:
            if t - L < t_from: continue
            c += a; d = min((abs(t - L - u) for u, q, _ in on if q == p and abs(t - L - u) < 0.1), default=None)
            if d is not None: s += a * math.exp(-0.5 * (d / 0.035) ** 2)
        return s / (c + 1e-9), c
    L0 = l / fr; cands = np.arange(L0 - 0.04, L0 + 0.041, 0.002); ms = [match(L)[0] for L in cands]
    L = float(cands[int(np.argmax(ms))]); m, mass = match(L)
    return {'L': L, 'score': float(top), 'match': float(m), 'evidence': float(t_to - t_from - L)}

def analyse(tmpl, L, beat, harmony='auto', genre='classical'):
    """the template loop -> beats, meter, bars, key, chords per bar, the melody line"""
    p = beat['period']; oc = onset_clusters(tmpl)
    t = np.array([o[0] for o in oc]); w = np.array([o[1] for o in oc])
    ph = (np.angle((w * np.exp(2j * np.pi * t / p)).sum()) / (2 * np.pi) * p) % p if len(t) else 0.0
    beats = list(np.arange(ph, L - 0.05, p))
    strength = [sum(o[1] for o in oc if abs(o[0] - b) < 0.07) for b in beats]
    meter, down, bestv = 3, 0, -1
    for m in (3, 4):
        for off in range(m):
            acc = [s for j, s in enumerate(strength) if (j - off) % m == 0]; rest = [s for j, s in enumerate(strength) if (j - off) % m]
            if not acc or not rest: continue
            v = (np.mean(acc) + 1e-6) / (np.mean(rest) + 1e-6) * (1.0 if m == 3 else 0.9)
            if v > bestv: bestv, meter, down = v, m, off
    bar_starts = [beats[j] for j in range(len(beats)) if (j - down) % meter == 0]
    edges = ([0.0] if not bar_starts or bar_starts[0] > 0.15 else []) + bar_starts + [L]
    bars = [(edges[i], edges[i + 1]) for i in range(len(edges) - 1) if edges[i + 1] - edges[i] > 0.1]
    pulse = p
    if bars and np.mean([b - a for a, b in bars]) < 1.2:          # very short bars (a fast 3/4 or 6/8): one chord per two bars
        merged = []
        for i in range(0, len(bars), 2): merged.append((bars[i][0], bars[i + 1][1] if i + 1 < len(bars) else bars[i][1]))
        bars = merged; pulse = 2 * p
    tonic, mode = key_of(tmpl)
    scale = [(x + tonic) % 12 for x in ([0, 2, 4, 5, 7, 9, 11] if mode == 'major' else [0, 2, 3, 5, 7, 8, 10])]
    tri = {i: [scale[i], scale[(i + 2) % 7], scale[(i + 4) % 7]] for i in range(7)}
    if mode == 'minor': tri[4] = [scale[4], (scale[6] + 1) % 12, scale[1]]          # the dominant is major in a minor key
    ok = [i for i in tri if (tri[i][2] - tri[i][0]) % 12 == 7]
    cand = {i: tri[i] for i in ok}; qual = {}
    if genre == 'jazz':                                                     # seventh chords: maj7, m7, 7
        cand = {}
        for i in range(7):
            sv = seventh_chord(scale, i, mode)
            if sv: cand[i] = sv[0]; qual[i] = sv[1]
    if genre == 'cinematic' and harmony == 'auto': harmony = 'dark'         # leans minor
    POP = {0: 4, 4: 5, 5: 3, 3: 0}; II_V = {1: 4, 4: 0, 5: 1, 2: 5}         # I-V-vi-IV, and ii-V-I (vi-ii, iii-vi)
    chords, prev, wvs = [], 0, []
    for a, b in bars:
        wv = np.zeros(12)
        for n in tmpl:
            ov = min(b, n['end'] + 0.5, n['t'] + 1.2) - max(a, n['t'])
            if ov > 0: wv[n['midi'] % 12] += ov * n['amp']
        W = wv.sum()
        wvs.append(wv)
        if W <= 0: chords.append(prev); continue
        def sc(i):
            T = cand[i]; held = sum(wv[q] for q in T); clash = sum(wv[q] for q in range(12) if q not in T and any((q - x) % 12 in (1, 11) for x in T))
            minor = (T[1] - T[0]) % 12 == 3
            bias = 0.12 * W * ((1 if minor else -1) if harmony == 'dark' else (-1 if minor else 1) if harmony == 'bright' else 0)   # the feel's lean toward minor or major chords
            gb = 0.0
            if genre == 'pop': gb = W * (0.22 * (POP.get(prev) == i) + 0.08 * (i in POP))
            elif genre == 'jazz': gb = W * 0.14 * (II_V.get(prev) == i)
            return held - 1.2 * clash + W * (0.1 * (i == prev) + 0.06 * (i in (0, 3, 4)) + 0.1 * (wv[T[0]] > 0)) + bias + gb
        prev = max(cand, key=sc); chords.append(prev)
    # the melody: the top note of each onset, then its long notes and the notes on beats (the box keeps the fast ones)
    tops = []
    for o, _ in oc:
        at = [n for n in tmpl if abs(n['t'] - o) < 0.03]
        if at: tops.append(max(at, key=lambda n: n['midi']))
    mel = []
    for i, n in enumerate(tops):
        nxt = tops[i + 1]['t'] if i + 1 < len(tops) else L
        if min((abs(n['t'] - b) for b in beats), default=9) < 0.09 or nxt - n['t'] >= 0.75 * p: mel.append(n)
    cps, cvs, cns = [], [], []                        # per bar: the chord's tones (root first), the three tones the strings voice, the name
    for j, i in enumerate(chords):
        T = tri[i]; minor = (T[1] - T[0]) % 12 == 3; nm = NAMES[T[0]]
        if genre == 'jazz' and i in cand: T4 = cand[i]; cps.append(T4); cvs.append(T4[1:4]); cns.append(nm + qual[i])
        elif genre == 'ambient':
            wv = wvs[j] if j < len(wvs) else np.zeros(12); sec2 = scale[(i + 1) % 7]
            if wv[sec2] > wv[T[1]]: cps.append([T[0], sec2, T[2]]); cvs.append([T[0], sec2, T[2]]); cns.append(nm + 'sus2')
            else: cps.append([T[0], T[1], T[2], sec2]); cvs.append([T[1], T[2], sec2]); cns.append(nm + ('m' if minor else '') + 'add9')
        else: cps.append(T); cvs.append(T); cns.append(nm + ('m' if minor else ''))
    return {'beat': p, 'pulse': pulse, 'phase': float(ph), 'beats': [float(b) for b in beats], 'meter': meter, 'bars': bars, 'tonic': tonic, 'mode': mode, 'scale': scale,
            'tri': tri, 'chords': chords, 'melody': mel, 'L': L, 'cpcs': cps, 'cvoi': cvs, 'cnames': cns, 'genre': genre}

def voicing_ranked(pcs, prev, lo, hi, n=3):
    """every voicing of the chord, the one that moves the least first"""
    import itertools
    opts = [[m for m in range(lo, hi + 1) if m % 12 == pc] for pc in pcs[:n]]
    found = []
    for combo in itertools.product(*opts):
        v = sorted(combo)
        if len(set(v)) < len(v): continue
        found.append((sum(abs(a - b) for a, b in zip(v, prev)) + sum(4 for a, b in zip(v, v[1:]) if b - a < 3), v))
    found.sort(key=lambda x: x[0])
    return [v for _, v in found] or [prev]

def voicing(pcs, prev, lo, hi, n=3): return voicing_ranked(pcs, prev, lo, hi, n)[0]

def near_tone(pcs, lo, hi, prev):
    """the tone of pcs (pitch classes, the wanted one first) in [lo, hi) nearest prev; the wanted pitch class if it fits, else any other
    tone of the chord in the range, else prev (never an empty min)"""
    for ps in ([pcs[0]], pcs):
        c = [x for x in range(lo, hi) if x % 12 in ps]
        if c: return min(c, key=lambda x: abs(x - prev))
    return prev

def arrange(A, section, style, intensity, mute, th0, th1, rng=None, variety=0.0, lean=0, motion='still', genre='classical'):
    """lines of notes for template times [th0, th1) (within one loop) -> {role: [lines: [notes {t, end, midi, amp, legato}]]}.
    rng (numpy Generator) + variety make the choices vary, repeatably; without rng the arrangement is always the same.
    lean -1/0/1: dark voicings sit lower, bright higher. motion still (today's), flowing (strings break the chord on the beats, the flute moves
    per beat) or lively (strings play eighth-note figures, the flute adds passing notes)."""
    roles, I, sstyle = SECTIONS[section]
    style = style or sstyle; I = max(0.15, min(1.0, intensity if intensity is not None else I))
    if A['meter'] != 3 and style == 'waltz': style = 'legato'
    if genre == 'ambient': roles = [r for r in roles if r not in ('violin', 'trumpet')]      # swells only: the box keeps the tune
    roles = [r for r in roles if r not in (mute or [])]
    p, L = A.get('pulse', A['beat']), A['L']; bars = A['bars']; chords = A['chords']; tri = A['tri']; scale = A['scale']
    cv = None
    if genre != 'classical' and A.get('cpcs') and len(A['cpcs']) == len(bars):
        cp = A['cpcs']; cv = A.get('cvoi') or cp; roots0 = [x[0] for x in cp]
        if genre == 'ambient':                      # one chord per two bars: long swells
            bars0 = bars; bars = [(bars0[i][0], bars0[min(i + 1, len(bars0) - 1)][1]) for i in range(0, len(bars0), 2)]; cp = cp[::2]; cv = cv[::2]
        tri = {j: cp[j] for j in range(len(cp))}; chords = list(range(len(cp)))
        if genre == 'ambient': style = 'legato'; motion = 'still'
    vtri = {j: cv[j] for j in range(len(cv))} if cv is not None else None
    ramp = lambda t: (0.08 * (t / L) if section in ('tutti', 'grand') else 0.0)
    clipn = lambda a, b: (max(a, th0), min(b, th1))
    out = {r: [] for r in roles}
    if 'strings' in roles and cv is not None and genre in ('jazz', 'pop', 'cinematic'):
        slo, shi = {-1: (55, 69), 0: (55, 76), 1: (62, 84)}[lean]; prev = [x + {-1: -3, 0: 0, 1: 7}[lean] for x in (60, 64, 67)]; lines = [[], [], []]
        for j, (a, b) in enumerate(bars):
            vs = voicing_ranked(cv[j], prev, slo, shi); v = vs[int(rng.integers(min(3, len(vs))))] if rng is not None and rng.random() < variety else vs[0]; prev = v
            nb = max(1, int(round((b - a) / p))); hits = []        # (time, length in beats, accent)
            if genre == 'jazz':                                    # comping: short stabs on beat 2 and the swung skip after it (the 'and' of 3 in 4/4)
                for tb in ((1.0, 2 + 2 / 3) if nb >= 4 else (1.0, 1 + 2 / 3)): hits.append((tb, 0.45, 0.0))
            else:                                                  # pop and cinematic: a steady pulse of eighths (beats when eighths would be under 0.2 s)
                st = 0.5 if p / 2 >= 0.2 else 1.0
                for i in range(int(nb / st + 0.01)): hits.append((i * st, 0.55 * st if genre == 'cinematic' else 0.45 * st, 0.08 if abs(i * st - round(i * st)) < 1e-6 else 0.0))
            for tb, ln_, acc in hits:
                s0, s1 = clipn(a + tb * p, min(b, a + (tb + ln_) * p))
                if s1 - s0 > 0.06:
                    for i in range(3): lines[i].append({'t': s0, 'end': s1, 'midi': v[i], 'amp': 0.26 + 0.42 * I + acc + ramp(s0), 'legato': False})
        out['strings'] = lines
    elif 'strings' in roles:
        slo, shi = {-1: (55, 69), 0: (55, 76), 1: (62, 84)}[lean]; prev = [x + {-1: -3, 0: 0, 1: 7}[lean] for x in (60, 64, 67)]; lines = [[], [], []]; bt = A['beat']
        for (a, b), c in zip(bars, chords):
            vs = voicing_ranked(vtri[c] if vtri else tri[c], prev, slo, shi)
            v = vs[int(rng.integers(min(3, len(vs))))] if rng is not None and rng.random() < variety else vs[0]; prev = v
            if motion != 'still':
                step = bt if motion == 'flowing' or bt < 0.4 else bt / 2; n_ = int((b - a) / step + 0.01)      # eighths, never faster than 0.2 s
                for k in range(n_):
                    s = a + k * step; i = (k % 3) if motion == 'flowing' else (0, 1, 2, 1)[k % 4]
                    s0, s1 = clipn(s, min(b, s + (2.0 * bt if motion == 'flowing' else 0.6 * step)))
                    if s1 - s0 > 0.06: lines[i].append({'t': s0, 'end': s1, 'midi': v[i], 'amp': 0.28 + 0.45 * I + ramp(s) + (0.06 if k % 3 == 0 else 0), 'legato': False})
            elif style == 'waltz':
                for k in (1, 2):
                    s = a + k * p
                    if s >= b - 0.05: continue
                    s0, s1 = clipn(s, s + 0.55 * p)
                    if s1 - s0 > 0.06:
                        for i in range(3): lines[i].append({'t': s0, 'end': s1, 'midi': v[i], 'amp': 0.3 + 0.45 * I + ramp(s), 'legato': False})
            else:
                s0, s1 = clipn(a, b)
                if s1 - s0 > 0.06:
                    for i in range(3): lines[i].append({'t': s0, 'end': s1, 'midi': v[i], 'amp': 0.28 + 0.45 * I + ramp(a), 'legato': True, 'swell': True})
        out['strings'] = lines
    if 'bass' in roles and cv is not None and genre in ('jazz', 'pop'):
        blo = (45, 58) if genre == 'jazz' else {-1: (45, 57), 0: (45, 57), 1: (46, 59)}[lean]
        if genre == 'jazz': out['bass'] = [walking_bass(bars, cp, p, blo[0], blo[1], 48, I, th0, th1, rng, variety)]
        else:                                                      # pop: the chord's root on every beat
            prev = 48; line = []
            for j, (a, b) in enumerate(bars):
                m = near_tone([cp[j][0]], blo[0], blo[1], prev); prev = m
                for k in range(max(1, int(round((b - a) / p)))):
                    s0, s1 = clipn(a + k * p, a + k * p + 0.8 * p)
                    if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.4 + 0.45 * I + (0.06 if k == 0 else 0), 'legato': False})
            out['bass'] = [line]
    elif 'bass' in roles:
        blo = {-1: (45, 57), 0: (45, 57), 1: (46, 59)}[lean]; prev = 48 + 4 * lean; line = []
        for j, ((a, b), c) in enumerate(zip(bars, chords)):
            root = tri[c][0]; m = near_tone(tri[c], blo[0], blo[1], prev); prev = m
            if style == 'waltz': s0, s1 = clipn(a, a + 0.9 * p); leg = False
            else: s0, s1 = clipn(a, b); leg = True
            if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.35 + 0.5 * I + ramp(a), 'legato': leg})
            # a passing note on the bar's last beat, toward the next root (legato style only)
            if style != 'waltz' and genre != 'ambient' and j + 1 < len(bars) and b - a > 2 * p and (rng is None or rng.random() < 0.5 + variety / 2):
                nr = tri[chords[j + 1]][0]; nm = near_tone([nr], blo[0], blo[1], m)
                if abs(nm - m) >= 3:
                    step = [x for x in range(min(m, nm) + 1, max(m, nm)) if x % 12 in scale]
                    if step:
                        pt = step[len(step) // 2]; s0, s1 = clipn(b - p, b)
                        if s1 - s0 > 0.06 and line: line[-1]['end'] = min(line[-1]['end'], s0); line.append({'t': s0, 'end': s1, 'midi': pt, 'amp': 0.3 + 0.45 * I, 'legato': True})
        out['bass'] = [line]
    mel = A['melody']
    if mel:
        med = float(np.median([n['midi'] for n in mel])); vshift = 12 * round(((67 if genre == 'jazz' else 76) - med) / 12) - (12 if lean < 0 and genre != 'jazz' else 0)      # dark: the melody an octave lower (the violin's warm low strings)
    if 'violin' in roles and mel:
        line = []; mids = [n['midi'] for n in mel]; mm = float(np.mean(mids))
        for i, n in enumerate(mel):
            nxt = mel[i + 1]['t'] if i + 1 < len(mel) else L
            s0, s1 = clipn(n['t'], min(nxt, n['t'] + 2.5 * p * A['meter']))
            if s1 - s0 > 0.05:
                last = (nxt - n['t']) > 1.6 * p
                line.append({'t': s0, 'end': s1, 'midi': n['midi'] + vshift, 'amp': max(0.2, min(1.0, 0.35 + 0.5 * I + 0.02 * (n['midi'] - mm) - (0.06 if last else 0) + ramp(n['t']))), 'legato': True})
        out['violin'] = [line]
    def bar_mel(a, b):
        ms = [n['midi'] + (vshift if mel else 0) for n in mel if a <= n['t'] < b]
        return (max(ms), min(ms)) if ms else None
    if 'flute' in roles:
        prev = 81 + 3 * lean; line = []; fhi = {-1: 88, 0: 92, 1: 96}[lean]; bt = A['beat']
        for (a, b), c in zip(bars, chords):
            bm = bar_mel(a, b); floor = bm[0] + 3 if bm else 74
            cands = [x for x in range(max(74, floor), fhi) if x % 12 in tri[c]] or [x for x in range(74, fhi) if x % 12 in tri[c]]
            near = sorted(cands, key=lambda x: abs(x - prev))
            m = near[1] if rng is not None and len(near) > 1 and rng.random() < variety / 2 else (near[0] if near else prev); prev = m
            if motion == 'still':
                s0, s1 = clipn(a, b)
                if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.3 + 0.45 * I + ramp(a), 'legato': True})
                continue
            step = bt if motion == 'flowing' or bt < 0.24 else bt / 2; n_ = max(1, int((b - a) / step + 0.01)); cur = m; nb = 0      # passing notes no faster than 0.12 s
            for k in range(n_):
                s = a + k * step + (step / 6 if genre == 'jazz' and k % 2 == 1 else 0.0); on = motion == 'flowing' or k % 2 == 0      # jazz: swung eighths
                if on:                                      # on the beat: a chord tone, the nearest one that is not the last note (every third time the next nearest)
                    if nb > 0:
                        alt = [x for x in sorted(cands, key=lambda x: abs(x - cur)) if x != cur]
                        if alt: cur = alt[1] if len(alt) > 1 and nb % 3 == 0 else alt[0]
                    nb += 1; note = cur
                else:                                       # between the beats: a passing scale note beside the last one (up, then down)
                    sc_ = [x for x in range(cur - 2, cur + 3) if x % 12 in scale and x != cur]
                    note = min(sc_, key=lambda x: (abs(x - cur), -(x - cur) * (1 if (k // 2) % 2 == 0 else -1))) if sc_ else cur
                s0, s1 = clipn(s, s + (0.95 * step if motion == 'flowing' else 0.7 * step))
                if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': note, 'amp': 0.3 + 0.42 * I + ramp(s) + (0.05 if on else 0), 'legato': motion == 'flowing'})
        out['flute'] = [line]
    if 'inner' in roles:
        prev = 70 + 5 * lean; line = []
        for (a, b), c in zip(bars, chords):
            pc = tri[c][1]; m = near_tone([pc] + list(tri[c]), 64 + 5 * lean, 80 + 5 * lean, prev); prev = m; s0, s1 = clipn(a, b)
            if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.28 + 0.4 * I + ramp(a), 'legato': True})
        out['inner'] = [line]
    if 'trumpet' in roles and cv is not None and genre == 'cinematic':      # a fanfare on each bar of the peak sections: root, fifth, then the octave held
        prev = 62; line = []
        for j, (a, b) in enumerate(bars):
            base = near_tone([cp[j][0]], 58, 71, prev); prev = base; nb = max(2, int(round((b - a) / p)))
            for k, (m, ln_) in enumerate(((base, 0.8), (base + 7, 0.8), (base + 12, nb - 2 - 0.1))):
                s0, s1 = clipn(a + k * p, a + (k + ln_) * p)
                if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.34 + 0.4 * I + ramp(a), 'legato': k == 2})
        out['trumpet'] = [line]
    elif 'trumpet' in roles:
        prev = 67 + 4 * lean; line = []
        for (a, b), c in zip(bars, chords):
            bm = bar_mel(a, b); top = bm[1] - 3 if bm else 72
            tlo, thi = 57 + 3 * lean, 75 + 5 * lean
            cands = [x for x in range(tlo, min(thi, top) + 1) if x % 12 in tri[c]] or [x for x in range(tlo, thi) if x % 12 in tri[c]]
            m = min(cands, key=lambda x: abs(x - prev)) if cands else prev; prev = m; s0, s1 = clipn(a, b)
            if s1 - s0 > 0.06: line.append({'t': s0, 'end': s1, 'midi': m, 'amp': 0.25 + 0.4 * I + ramp(a), 'legato': True})
        out['trumpet'] = [line]
    if GENRES[genre]['perc'] and cv is not None and 'perc' not in (mute or []):
        h = drum_hits(genre, section, bars, roots0, p, I, th0, th1)
        if h: out['perc'] = [h]
    return out

# ---------------------------------------------------------------- the engine ----------------------------------------------
class _Log(list):
    """the engine's human log; every line is also an event of the debug view"""
    def __init__(self, eng): super().__init__(); self.eng = eng
    def append(self, item): super().append(item); self.eng.ev('log', at=round(float(item[0]), 2), msg=str(item[1]))

class Engine:
    def __init__(self, detect, render, write, block_path, live=True, feel=None, session_path=None):
        self.detect, self.render, self.write, self.block_path, self.live = detect, render, write, block_path, live
        # the debug view (R14): a ring of the last 500 events with a sequence number; also appended as JSON lines to session_path (when given)
        self.events = collections.deque(maxlen=500); self.seq = 0; self.elock = threading.Lock(); self.session_path = session_path; self.session_f = None
        self.mic_rms = None; self.detect_ms = None; self._state = None; self._seen_beat = None; self._seen_key = None
        self.feel = norm_feel(feel); self.order = form_order(self.feel['form'], self.feel['variety'], self.feel['seed'])
        self.lock = threading.RLock(); self.overrides = {}; self.block_id = 0; self.queue = []; self.qcv = threading.Condition()
        self.tick = 0.5 if live else 2.5     # how often the planner runs (live: timer; rehearsal: one feed)
        self.no_loop = False                # rehearsal option: never lock the loop (tests phrase lock / free mode)
        self.phrase_lock = True             # task 20: after PHRASE_S seconds of music without a loop, lock a provisional loop; False = free mode only
        self.rend = {}                      # render time estimate (ms): exponential average per number of instrument lines
        self.reset()
        if live:
            threading.Thread(target=self.renderer, daemon=True).start()
            threading.Thread(target=self.ticker, daemon=True).start()

    # ---- the event log (R14): never raises, never changes what the engine does ----
    def ev(self, kind, **data):
        try:
            with self.elock:
                self.seq += 1; e = {'seq': self.seq, 'time': round(time.time(), 3), 'st': round(float(self.t_now), 2) if hasattr(self, 't_now') else 0.0, 'kind': kind, **data}
                self.events.append(e)
                if self.session_path:
                    if self.session_f is None:
                        os.makedirs(os.path.dirname(self.session_path), exist_ok=True); self.session_f = open(self.session_path, 'a')
                    self.session_f.write(json.dumps(e, default=lambda o: o.item() if hasattr(o, 'item') else str(o)) + '\n'); self.session_f.flush()
        except Exception: pass

    @property
    def state(self): return self._state
    @state.setter
    def state(self, v):
        old = self._state; self._state = v
        if old is not None and old != v: self.ev('state', old=old, new=v)

    def reset(self):
        with self.lock:
            if hasattr(self, 'tpat'): del self.tpat
            self.queue = []; self.fit = None; self.trace = []
            self.audio = np.zeros(0, np.float32); self.a0 = None; self.notes = []; self.acc_until = None
            self.beat = None; self.key = None; self.loop = None; self.A = None; self.clock = None; self.matches = []
            self.blocks = []; self.plan_end = None; self.next_th = None; self.j = 0; self.state = 'listening'
            self.ending = None; self.stopped_at = None; self.last_note_t = None; self.log = _Log(self); self.t_now = 0.0; self.rendering = False
            self.s_hist = []; self.feed_wall = None; self.idle_from = None; self.dropped_n = 0; self.drone_at = None; self.fb = 0
            self.first_t = None; self.phrase_at = None; self.j_start = None
            self.note_rms = []; self.stop_why = None; self.resumed_n = 0      # task 21: the level of pieces that brought notes; why it ended; times it came back

    # ---- render time estimate: per number of lines (a line = one list of notes; strings count 3) ----
    @staticmethod
    def n_lines(lines): return sum(3 if role == 'strings' else len(ls) for role, ls in lines.items())

    def render_est(self, n):
        """estimated seconds to render a block of n lines"""
        if n in self.rend: return self.rend[n] / 1000.0
        if self.rend:                       # nearest known size, scaled by the number of lines
            m = min(self.rend, key=lambda x: abs(x - n)); return self.rend[m] * max(n, 1) / max(m, 1) / 1000.0
        return 1.0 + 0.6 * n                # nothing measured yet: a cautious guess

    def note_render(self, n, ms):
        self.rend[n] = ms if n not in self.rend else 0.6 * self.rend[n] + 0.4 * ms

    def ticker(self):
        """live: run the planner every 0.5 s, not only when a piece of sound arrives"""
        while True:
            time.sleep(0.5)
            try:
                with self.lock:
                    if self.state in ('drone', 'free', 'phrase', 'locked') and self.feed_wall is not None:
                        if time.time() - self.feed_wall > IDLE_S:      # the page stopped feeding: no more blocks, no ending chord (what is planned still plays)
                            self.idle_from = self.state; self.state = 'idle'; self.log.append((self.t_now, f'no sound fed for {IDLE_S:.0f} s: idle')); continue
                        self.plan(self.t_now + (time.time() - self.feed_wall))
            except Exception as e: self.log.append((self.t_now, 'planner timer: ' + str(e)))

    # ---- the box's clock: template time th (unwrapped: k*L + tau) <-> stream time t ----
    def t_of(self, th):
        c = self.clock; d = th - c['th']; return c['t'] + c['s'] * d + 0.5 * c['ds'] * d * d
    def th_of(self, t):
        c = self.clock; d = (t - c['t']) / c['s']
        for _ in range(3): d -= (self.t_of(c['th'] + d) - t) / max(0.3, c['s'] + c['ds'] * d)
        return c['th'] + d

    def feed(self, pcm, t_start):
        """a new piece of the box's sound (16 kHz mono float) that started at stream time t_start"""
        rms = float(np.sqrt(np.mean(np.square(pcm.astype(np.float64))))) if len(pcm) else 0.0
        with self.lock:
            if self.state == 'idle':                    # sound is arriving again: carry on where it was (the planner starts afresh)
                self.state = self.idle_from or 'listening'; self.plan_end = None; self.next_th = None
            if self.a0 is None: self.a0 = t_start
            gap = int(round((t_start - (self.a0 + len(self.audio) / SR)) * SR))
            if gap > 0: self.audio = np.concatenate([self.audio, np.zeros(gap, np.float32)])
            self.audio = np.concatenate([self.audio, pcm.astype(np.float32)])
            if len(self.audio) > KEEP_S * SR: cut = len(self.audio) - KEEP_S * SR; self.audio = self.audio[cut:]; self.a0 += cut / SR
            t_end = self.a0 + len(self.audio) / SR; self.t_now = t_end; self.feed_wall = time.time()
            w0 = max(self.a0, t_end - 5.0); seg = self.audio[int((w0 - self.a0) * SR):]
        d0 = time.time(); heard = self.detect(seg); det_ms = int((time.time() - d0) * 1000)      # the slow part, outside the lock
        with self.lock:
            if self.acc_until is None: self.acc_until = w0
            new = []
            for n in heard:
                t = w0 + n['t']
                if n['midi'] < 55 or n['amp'] < 0.3 or t < self.acc_until - 1e-3 or t >= t_end - 0.35: continue
                if any(abs(m['t'] - t) < 0.04 and m['midi'] == n['midi'] for m in self.notes[-40:]): continue
                new.append({'t': t, 'end': w0 + n['end'], 'midi': n['midi'], 'amp': n['amp']})
            self.acc_until = max(self.acc_until, t_end - 0.35)
            self.notes = [n for n in self.notes if n['t'] > t_end - KEEP_S] + new
            if new:
                self.last_note_t = max(n['t'] for n in new)
                if self.first_t is None: self.first_t = min(n['t'] for n in new)
            self.mic_rms = rms; self.detect_ms = det_ms
            if new: self.note_rms = (self.note_rms + [rms])[-20:]
            self.ev('feed', chunk_t=round(float(t_start), 2), chunk_s=round(len(pcm) / SR, 2), rms=round(rms, 4), heard=len(heard), new_notes=len(new),
                    notes_10s=sum(1 for n in self.notes if n['t'] > t_end - 10), detect_ms=det_ms)
            self.update(new, t_end)
            return self.status()

    def heard(self, seconds=30, directory=None):
        """the last `seconds` of what the engine was fed (at most KEEP_S) written as a WAV `heard-<time>.wav` in `directory` (default: the
        session log's folder), and the notes the engine heard in it per 5 s; the path goes into the session log"""
        with self.lock:
            if self.a0 is None or not len(self.audio): return {'path': None, 'seconds': 0.0, 'notes_per_5s': [], 'notes': 0}
            seconds = float(min(max(0.5, seconds), KEEP_S)); t_end = self.a0 + len(self.audio) / SR; n = min(len(self.audio), int(round(seconds * SR)))
            pcm = self.audio[len(self.audio) - n:].copy(); t0 = t_end - n / SR; notes = [dict(x) for x in self.notes if x['t'] >= t0]
        d = directory or (os.path.dirname(self.session_path) if self.session_path else None); path = None
        if d:
            os.makedirs(d, exist_ok=True); path = os.path.join(d, 'heard-' + time.strftime('%Y%m%d-%H%M%S') + '-%03d' % (int(time.time() * 1000) % 1000) + '.wav'); self.write(path, pcm)
        per = [{'from_s': round(t0 + 5 * i, 1), 'notes': sum(1 for x in notes if t0 + 5 * i <= x['t'] < t0 + 5 * (i + 1))} for i in range(int(math.ceil(n / SR / 5)))]
        self.ev('heard_saved', path=path, seconds=round(n / SR, 2), from_t=round(float(t0), 2), notes=len(notes), notes_per_5s=[q['notes'] for q in per])
        return {'path': path, 'seconds': round(n / SR, 2), 'from': round(float(t0), 2), 'notes': len(notes), 'notes_per_5s': per}

    def update(self, new, t_end):
        recent = [n for n in self.notes if n['t'] > t_end - 16]
        if self.state == 'ended' and self.stop_why == 'the box stopped' and self.loop is not None and self.stopped_at is not None:
            back = [n['t'] for n in self.notes if n['t'] > max(self.stopped_at + 1.0, t_end - 6.0)]
            if len(back) >= 3 and max(back) - min(back) >= 1.5: self.come_back(t_end, len(back))      # task 21: the box plays on
        if self.state in ('listening', 'drone', 'free', 'phrase'):
            quiet = self.last_note_t is None or t_end - self.last_note_t > 6
            if quiet and self.state != 'phrase':
                if self.state in ('drone', 'free'): self.state = 'listening'; self.log.append((t_end, 'the box went quiet before the loop was found'))
                return
            if not quiet:
                b = find_beat(recent)
                if b and b['fit'] > 0.3: self.beat = b
                if len(recent) >= 10: self.key = key_of(recent)
                if self.beat and (self._seen_beat is None or abs(self.beat['period'] / self._seen_beat - 1) > 0.03):
                    self._seen_beat = self.beat['period']; self.ev('beat', bpm=round(60 / self.beat['period'], 1), fit=round(float(self.beat['fit']), 2), period=round(float(self.beat['period']), 4))
                if self.key and self.key != self._seen_key: self._seen_key = self.key; self.ev('key', key=f"{NAMES[self.key[0]]} {self.key[1]}", notes=len(recent))
                if self.beat and self.key and self.state == 'listening' and len(recent) >= 10: self.state = 'drone'; self.drone_at = t_end; self.log.append((t_end, 'beat and key found: the drone starts'))
                hist = [n for n in self.notes if n['t'] >= t_end - 75]
                if hist and t_end - hist[0]['t'] >= 7 and not self.no_loop:
                    s0 = time.time(); lp = find_loop(hist, hist[0]['t'] - 0.05, self.acc_until)
                    good = bool(lp and lp['score'] > 0.5 and lp['match'] > 0.55 and lp['evidence'] >= max(3.0, 0.3 * lp['L']))
                    self.ev('loop_search', heard_s=round(float(t_end - hist[0]['t']), 1), notes=len(hist), best_s=lp and round(lp['L'], 3), score=lp and round(lp['score'], 2),
                            match=lp and round(lp['match'], 2), evidence=lp and round(lp['evidence'], 1), accepted=good, ms=int((time.time() - s0) * 1000))
                    if good: self.lock_loop(lp, hist, t_end)
                # task 20: 25 s of music, the beat known, enough notes, no loop yet: the first window becomes a provisional loop
                if self.state in ('drone', 'listening') and self.phrase_lock and self.beat and self.first_t is not None and t_end - self.first_t >= PHRASE_S and len(self.notes) >= 12:
                    self.lock_phrase(t_end)
                if self.state == 'drone' and self.drone_at is not None and t_end - self.drone_at >= 20 and self.beat and len(self.notes) >= 12 \
                        and (not self.phrase_lock or (self.first_t is not None and t_end - self.first_t >= PHRASE_S)):      # free mode: only when the phrase could not be built
                    self.state = 'free'; self.fb = 0; self.log.append((t_end, 'the loop is not found yet: free mode, the boards follow the beat and the bars')); self.trim_drone(t_end)
            if self.state == 'phrase': self.follow(new, t_end)
        elif self.state == 'locked':
            self.follow(new, t_end)
        if self.state in ('drone', 'free', 'phrase', 'locked'): self.plan(t_end)

    def drop_blocks(self, drop, why):
        """cancel planned blocks that are not due yet (the page cancels a dropped block by its id)"""
        for b in drop: b['dropped'] = True
        with self.qcv: self.queue = [j for j in self.queue if not j[0].get('dropped')]
        for b in drop: self.blocks.append({'id': self.next_id(), 'kind': 'cancel', 'drop': b['id']})
        self.ev('drop', blocks=[b['id'] for b in drop], first_start=round(float(drop[0]['start']), 2), why=why); self.dropped_n += len(drop)

    def trim_drone(self, t_now):
        """free mode has just been decided: the drone is planned several seconds ahead, which would keep the boards out until it runs out. Drop the
        drone blocks that start later than a free block could be ready (render estimate + 2.5 s) so that the first free block starts at the end of the
        last block that stays (on the next beat/bar), not after the whole drone queue"""
        roles = SECTIONS[self.sect(2)][0]; est = self.render_est(self.n_lines({r: [0] for r in roles}))
        drop = [b for b in self.blocks if b.get('kind') == 'music' and b.get('section') == 'drone' and not b.get('dropped') and b['start'] > t_now + est + 2.5]
        if not drop: return
        self.drop_blocks(drop, 'free mode: the first free block comes sooner')
        keep = [b for b in self.blocks if b.get('kind') == 'music' and not b.get('dropped')]
        self.plan_end = max((b['start'] + b['dur'] for b in keep), default=None)

    def lock_phrase(self, t_end):
        """task 20: the first PHRASE_S seconds of music, rounded to whole bars on the beat grid, as a provisional loop. The template is the notes heard in it;
        the clock follows the beat (phrase_clock); the violin plays the chord's top tone, not the melody. Returns False when no phrase can be built."""
        p = self.beat['period']; ph = self.beat['phase']; e = self.acc_until
        w0 = ph + math.ceil((self.first_t - 0.03 - ph) / p) * p; n1 = int((e - w0) / p) * p
        if n1 < 6 * p: return False
        tm = lambda a, b: [{**n, 't': n['t'] - a, 'end': n['end'] - a} for n in self.notes if a <= n['t'] < b]
        A1 = analyse(tm(w0, w0 + n1), n1, {'period': p, 'phase': 0.0}, self.feel['harmony'], self.feel['genre'])
        lens = [b - a for a, b in A1['bars']]
        if not lens: return False
        typ = float(np.median(lens)); full = [(a, b) for a, b in A1['bars'] if b - a > 0.8 * typ]
        if len(full) < 2: return False
        c0 = w0 + full[0][0]; L = full[-1][1] - full[0][0]
        tmpl = [n for n in tm(c0, c0 + L)]
        if len(tmpl) < 12: return False
        A = analyse(tmpl, L, {'period': p, 'phase': 0.0}, self.feel['harmony'], self.feel['genre']); tri = A['tri']
        A['melody'] = [{'t': a, 'end': b, 'midi': near_tone([tri[c][2]], 70, 84, 76), 'amp': 0.6} for (a, b), c in zip(A['bars'], A['chords'])]      # the violin: the chord's top tone, per bar
        A['phrase'] = True
        self.loop = {'L': L, 'c0': c0, 'score': 0.0, 'match': 0.0, 'at': t_end, 'phrase': True}
        self.A = A; self.tmpl = tmpl; self.lbeat = {'period': p, 'phase': 0.0}; self.clock = {'th': 0.0, 't': c0, 's': 1.0, 'ds': 0.0}
        if hasattr(self, 'tpat'): del self.tpat
        self.matches = []; self.fit = None; self.ending = None; self.phrase_at = t_end
        order = [self.sect(i) for i in range(len(self.order) + 3)]
        muted = set(self.feel['mute']) | set(self.overrides.get('mute') or [])
        play = [len([r for r in SECTIONS[x][0] if r not in muted]) for x in order]
        self.j_start = play.index(max(play))              # the form starts at its first fullest section: all the boards are in at once
        self.state = 'phrase'
        self.log.append((t_end, f"phrase lock: the first {t_end - self.first_t:.0f} s of music, {L:.2f} s = {len(full)} bars, {60 / p:.0f} bpm, {self.A['meter']}/4, {NAMES[A['tonic']]} {A['mode']}"))
        self.ev('phrase', L=round(float(L), 2), bars=len(full), notes=len(tmpl), c0=round(float(c0), 2), bpm=round(60 / p, 1), j_start=self.j_start)
        self.trim_drone(t_end)
        return True

    def phrase_clock(self, t_end):
        """phrase lock: the clock follows the beat. The template's beat grid is laid on the heard beat grid (speed = heard period / template period),
        moved only when it is off by more than 12 ms or the speed changed by more than 0.4% (no jitter)."""
        b = self.beat; A = self.A; c = self.clock
        if not b or self.last_note_t is None or t_end - self.last_note_t > 3: return
        p0 = A['beat']; s = b['period'] / p0
        if abs(s / c['s'] - 1) > 0.08: return                          # a jump to half or double speed: not believed
        k = round((self.th_of(t_end) - A['phase']) / p0); th_b = A['phase'] + k * p0; t_pred = self.t_of(th_b)
        t_b = b['phase'] + round((t_pred - b['phase']) / b['period']) * b['period']
        if abs(t_b - t_pred) > 0.012 or abs(s / c['s'] - 1) > 0.004:
            self.clock = {'th': th_b, 't': t_b, 's': s, 'ds': 0.0}
            self.ev('clock', speed=round(1 / s, 4), trend=0.0, fit=None, matched=0, notes=0, moved=True, phrase=True)

    def switch_to_real(self, t_end):
        """the real loop was found while the phrase plays: blocks that can still be replaced are dropped, the real play-along carries on where the
        last block that stays ends (the next block), the form goes on where it was"""
        self.j_start = self.j
        est = self.render_est(self.n_lines({'strings': [0], 'bass': [0], 'violin': [0], 'flute': [0], 'inner': [0], 'trumpet': [0]}))
        drop = [b for b in self.blocks if b.get('kind') == 'music' and not b.get('dropped') and b['start'] > t_end + est + 2.5]
        if drop: self.drop_blocks(drop, 'the real loop is found: it takes over at the next block')
        keep = [b for b in self.blocks if b.get('kind') == 'music' and not b.get('dropped')]
        self.plan_end = max((b['start'] + b['dur'] for b in keep), default=None); self.next_th = None

    def lock_loop(self, lp, hist, t_end):
        if self.state == 'phrase': self.switch_to_real(t_end)
        L = lp['L']; c0 = hist[0]['t'] - 0.02
        if self.beat: c0 = c0 - ((c0 - self.beat['phase']) % self.beat['period']) + (0 if (c0 - self.beat['phase']) % self.beat['period'] < 0.03 else self.beat['period'])
        while c0 + L > self.acc_until: c0 -= 0.05
        tmpl = [{'t': n['t'] - c0, 'end': n['end'] - c0, 'midi': n['midi'], 'amp': n['amp']} for n in hist if c0 <= n['t'] < c0 + L]
        beat = self.beat or find_beat(tmpl) or {'period': 0.5, 'phase': 0.0}
        self.loop = {'L': L, 'c0': c0, 'score': lp['score'], 'match': lp['match'], 'at': t_end}
        self.A = analyse(tmpl, L, beat, self.feel['harmony'], self.feel['genre']); self.tmpl = tmpl; self.lbeat = beat
        self.clock = {'th': 0.0, 't': c0, 's': 1.0, 'ds': 0.0}
        self.state = 'locked'; self.matches = []
        if hasattr(self, 'tpat'): del self.tpat
        self.follow([n for n in hist if n['t'] >= c0 + L], t_end)
        self.log.append((t_end, f"loop found: {L:.2f} s, {60 / self.A['beat']:.0f} bpm, {self.A['meter']}/4, {NAMES[self.A['tonic']]} {self.A['mode']}"))
        self.ending = None

    def follow(self, new, t_end):
        """where is the box in its tune, and how fast is it going: the recent notes (last 6 s) laid over the tune's pattern
        for a grid of speeds and offsets; the best fit moves the clock (smoothed). Works while the spring slows down."""
        L = self.loop['L']; rec = [n for n in self.notes if n['t'] > t_end - 9 and n['t'] < self.acc_until]
        if self.loop.get('phrase'): rec = []; self.phrase_clock(t_end)             # a provisional loop: the clock follows the beat, not the tune
        if len(rec) >= 5:
            if not hasattr(self, 'tpat'):
                fr = 100; n = int(L * fr) + 1; P = np.zeros((12, n))
                for m in self.tmpl: P[m['midi'] % 12, int(m['t'] * fr) % n] += m['amp']
                g = np.exp(-0.5 * (np.arange(-6, 7) / 2.5) ** 2)
                self.tpat = np.array([np.convolve(np.concatenate([x[-6:], x, x[:6]]), g, mode='same')[6:-6] for x in P]); self.tfr = fr
            ta = self.acc_until; tha = self.th_of(ta); sc = self.clock['s']
            lost = (self.fit or 0) < 0.27                                   # near the prediction, unless the last fit was poor
            ss = sc * (np.linspace(0.9, 1.1, 81) if lost else np.linspace(0.96, 1.04, 41)); ds = np.linspace(-0.35, 0.35, 71) if lost else np.linspace(-0.12, 0.12, 49)
            ti = np.array([n['t'] for n in rec]); pc = np.array([n['midi'] % 12 for n in rec]); am = np.array([n['amp'] for n in rec])
            th = tha + ds[None, :, None] + (ti[None, None, :] - ta) / ss[:, None, None]          # (S, D, n)
            idx = (np.mod(th, L) * self.tfr).astype(int) % self.tpat.shape[1]
            score = (self.tpat[pc[None, None, :], idx] * am).sum(-1)
            i, j = np.unravel_index(np.argmax(score), score.shape)
            fit = score[i, j] / (am.sum() * self.tpat.max() + 1e-9)
            if fit > 0.25:
                s_g, th_g = float(ss[i]), float(tha + ds[j])
                # precise pass: match each recent note to its tune note under the grid's answer, then least squares t = t_a + s (th - th_a)
                pairs = []
                for n, th_n in zip(rec, (th_g + (ti - ta) / s_g)):
                    k = math.floor(th_n / L); best = None
                    for kk in (k - 1, k, k + 1):
                        for m in self.tmpl:
                            if m['midi'] % 12 == n['midi'] % 12:
                                d = abs(kk * L + m['t'] - th_n)
                                if d < 0.07 and (best is None or d < best[0]): best = (d, kk * L + m['t'])
                    if best: pairs.append((best[1], n['t'], n['amp']))
                s_new, th_new, ds_trend = s_g, th_g, 0.0
                def lin(sel):
                    P = np.array(sel); x = P[:, 0] - P[-1, 0]; X = np.stack([np.ones_like(x), x], 1)
                    c_ = np.linalg.lstsq(X, P[:, 1], rcond=None)[0]; return float(c_[0]), float(c_[1]), float(P[-1, 0])
                long_ = [q for q in pairs if q[1] > ta - 9]; short = [q for q in pairs if q[1] > ta - 4.5]
                try:
                    if len(long_) >= 5:
                        aL, sL, thL = lin(long_); s_new = sL if abs(sL - s_g) < 0.06 * s_g else s_g
                        anchor = (thL, aL)
                        if len(short) >= 5 and np.ptp([q[0] for q in short]) > 2.5:
                            aS, sS, thS = lin(short)
                            if abs(sS - s_g) < 0.08 * s_g:
                                # a window's slope is the speed at its middle: the two windows give the speed's slope, and so the speed now
                                d_stream = (sS - sL) / 2.25
                                if abs(sS - sL) > 0.006: s_new = sS + d_stream * 2.25; ds_trend = float(np.clip(d_stream * s_new, -0.025, 0.025))
                                else: s_new = 0.5 * (sS + sL)
                                anchor = (thS, aS)
                        th_new = float(anchor[0] + (ta - anchor[1]) / s_new)
                        # the speed's trend straight from the curve of the 9 s window: t = a + b x + c x^2 / 2 (x = th - th_last);
                        # used when the curve is clear (|c| > 3 standard errors) and agrees with the grid
                        P = np.array(long_); x = P[:, 0] - P[-1, 0]
                        if len(long_) >= 8 and np.ptp(x) > 5.0:
                            X = np.stack([np.ones_like(x), x, 0.5 * x * x], 1); cq, res = np.linalg.lstsq(X, P[:, 1], rcond=None)[:2]
                            r = P[:, 1] - X @ cq; var = float(r @ r) / max(1, len(x) - 3); se = math.sqrt(var * np.linalg.inv(X.T @ X)[2, 2])
                            a_, b_, c_ = (float(v) for v in cq); xa = (ta - a_) / b_
                            for _ in range(2): xa -= (a_ + b_ * xa + 0.5 * c_ * xa * xa - ta) / (b_ + c_ * xa)
                            sq = b_ + c_ * xa
                            if abs(c_) > max(0.002, 3 * se) and abs(c_) < 0.03 and abs(sq - s_g) < 0.08 * s_g:
                                s_new, ds_trend, th_new = sq, c_, float(P[-1, 0] + xa)
                except np.linalg.LinAlgError: pass
                self.s_hist.append((ta, s_new, th_new)); self.s_hist = self.s_hist[-8:]
                self.clock = {'th': th_new, 't': ta, 's': s_new, 'ds': ds_trend}
                self.fit = float(fit); self.trace.append((round(ta, 1), round(s_new, 4), round(ds_trend, 4), round(float(fit), 2), len(pairs), round(th_new - tha, 3)))
                self.ev('clock', speed=round(1 / s_new, 4), trend=round(ds_trend, 4), fit=round(float(fit), 2), matched=len(pairs), notes=len(rec), moved=True)
            else: self.ev('clock', speed=round(1 / sc, 4), trend=round(self.clock.get('ds', 0), 4), fit=round(float(fit), 2), matched=0, notes=len(rec), moved=False)
        if self.loop.get('phrase'):
            # task 21: a provisional loop is not the box's tune, so its notes being due says nothing: the box stopped only when nothing is heard
            q = t_end - self.last_note_t if self.last_note_t is not None else 0.0
            if q >= QUIET_S and (q >= QUIET_MAX_S or self.level_low()): self.stop(self.last_note_t + 0.5 * self.A['beat'] * self.clock['s'], 'the box stopped')
        # the box stopped: template notes were due and none came
        elif self.last_note_t is not None and t_end - self.last_note_t > max(1.6, 3.5 * self.A['beat'] * self.clock['s']):
            due = 0; th1 = self.th_of(t_end - 0.4); th0 = self.th_of(self.last_note_t + 0.2)
            for k in range(math.floor(th0 / L), math.floor(th1 / L) + 1):
                due += sum(1 for m in self.tmpl if th0 < k * L + m['t'] < th1)
            if due >= 2: self.stop(self.last_note_t + 0.5 * self.A['beat'] * self.clock['s'], 'the box stopped')

    def level_low(self):
        """the last 2 s fed are under a quarter of the level of the pieces that brought notes (False when no such level is known)"""
        seg = self.audio[-int(2.0 * SR):]
        if not len(seg) or not self.note_rms: return False
        return float(np.sqrt(np.mean(np.square(seg.astype(np.float64))))) < 0.25 * float(np.median(self.note_rms))

    def come_back(self, t_end, n):
        """task 21: ended, but notes keep coming: play along again at once (the phrase or the real loop), the clock re-found, the form goes on"""
        was = self.stopped_at; self.state = 'phrase' if self.loop.get('phrase') else 'locked'
        self.stopped_at = None; self.stop_why = None; self.plan_end = None; self.next_th = None; self.fit = None; self.matches = []
        self.j_start = self.j; self.resumed_n += 1
        self.log.append((t_end, f'notes keep coming ({n} in the last 6 s): the box plays on, the boards come back'))
        self.ev('resume', stopped_at=round(float(was), 2), notes=n, state=self.state)

    def stop(self, t_stop, why):
        if self.state == 'ended': return
        self.state = 'ended'; self.stopped_at = t_stop; self.stop_why = why; self.log.append((t_stop, why)); self.ev('stop', why=why, at=round(float(t_stop), 2))
        for b in self.blocks:
            if b.get('kind') == 'music' and b['start'] + b['dur'] > t_stop: b['cut'] = t_stop
        self.blocks.append({'id': self.next_id(), 'kind': 'cancel', 'at': t_stop})
        self.emit_ending(t_stop)

    def next_id(self): self.block_id += 1; return self.block_id
    def tail(self): return GENRES[self.feel['genre']]['tail']
    def gkw(self): return {} if self.feel['genre'] == 'classical' else {'genre': self.feel['genre']}      # classical calls render exactly as before

    # ---- planning: blocks a little ahead of the box ----
    def plan(self, t_now):
        if self.state == 'drone':
            p = self.beat['period']; n = max(6, int(math.ceil(3.2 / p)))
            lead = self.render_est(self.n_lines(self.drone_lines(0.0, n * p))) + 2.5      # a drone block: its number of lines depends on the feel
            if self.plan_end is None or self.plan_end < t_now + lead - 0.6:
                s = t_now + lead; self.plan_end = s + ((self.beat['phase'] - s) % p)
            while self.feel['drone'] and self.plan_end - t_now < max(4.5, lead + self.tick + 3.0):
                self.make_drone(self.plan_end, n * p); self.plan_end += n * p
        elif self.state == 'free': self.plan_free(t_now)
        elif self.state in ('locked', 'phrase'):
            L = self.loop['L']
            if self.next_th is not None: self.replan(t_now)
            if self.next_th is None:          # carry straight on from the drone (no gap), or start as soon as a block can be ready
                lead = self.render_est(self.n_lines({'strings': [0], 'bass': [0], 'violin': [0], 'flute': [0], 'inner': [0], 'trumpet': [0]})) + 2.5
                start_t = self.plan_end if self.plan_end is not None and self.plan_end > t_now + lead - 0.6 else t_now + lead
                self.next_th = self.th_of(start_t); self.j = self.j_start or 0
            for _ in range(4):
                th0 = self.next_th; k = math.floor(th0 / L + 1e-6); th1 = (k + 1) * L
                changing = abs(self.clock.get('ds', 0)) > 0.0015 or abs(self.clock['s'] - 1) > 0.015
                if changing:                                                    # the speed is moving: 2 s blocks, cut on a beat, just in time
                    cut = self.beat_after(th0 - k * L + 2.0) + k * L
                else:                                                           # steady: half a loop at a time, cut on a bar
                    cut = self.bar_after(th0 - k * L + min(L / 2, 6.0)) + k * L
                if cut - th0 > 0.8: th1 = min(th1, cut)
                ahead = 2.2 if changing else max(3.5, 0.5 * (th1 - th0) * self.clock['s'])
                parts = self.block_parts(th0, th1)
                ahead = max(ahead, self.render_est(self.n_lines(parts)) + 2.5 + self.tick)      # plan early enough that it is ready render estimate + 2.5 s before its start, even if the planner next runs a tick later
                if changing and not self.live: ahead = 1.3 * self.render_est(self.n_lines(parts)) + 1.0 + self.tick   # rehearsal while the speed moves: as near as its late rule allows (live keeps the phone's 2.5 s; its 0.5 s tick still makes its horizon nearer than this)
                if self.t_of(th0) - t_now >= ahead: break
                self.make_block(th0, th1, parts); self.next_th = th1
                if abs(th1 - (k + 1) * L) < 1e-6: self.j += 1
            if self.ending is None or self.ending['key'] != self.ending_key(): self.prepare_ending()

    # ---- free mode: the loop is not known (yet); blocks of 4 bars on the beat clock, chords from the last 4 bars heard ----
    def free_A(self, start):
        """the next free block from `start` (stream s, snapped to the nearest beat) -> (start, A) with A in block time: 4 bars of the
        meter that analyse finds in the recent notes, the chords fitted to the last 4 bars heard (analyse of those bars, in order),
        and for the violin a long note on each chord's top tone in place of a melody"""
        p = self.beat['period']; ph = self.beat['phase']; e = self.acc_until if self.acc_until is not None else self.t_now
        start = ph + round((start - ph) / p) * p
        w0 = ph + math.ceil((e - 14 - ph) / p) * p; n1 = int((e - w0) / p) * p
        tm = lambda a, b: [{**n, 't': n['t'] - a, 'end': n['end'] - a} for n in self.notes if a <= n['t'] < b]
        A1 = analyse(tm(w0, w0 + n1), n1, {'period': p, 'phase': 0.0}, self.feel['harmony'], self.feel['genre']) if n1 > 4 * p else None
        m = A1['meter'] if A1 else 3; pulse = A1['pulse'] if A1 else p; bar = m * pulse; D = w0
        if A1:
            full = [a for a, b in A1['bars'] if a > 0.15 and b - a > 0.8 * bar]
            if full: D = w0 + full[-1]
        w_end = D + math.floor((e - D) / bar) * bar; ch = []
        for nb in (4, 8):
            ws = w_end - nb * bar; tmpl = tm(ws, w_end)
            if len(tmpl) >= 6 or nb == 8:
                A2 = analyse(tmpl, nb * bar, {'period': p, 'phase': 0.0}, self.feel['harmony'], self.feel['genre']) if tmpl else None; break
        ch = (A2['chords'][-4:] if A2 and A2['chords'] else [0]); ncp = len(A2['chords']) if A2 and A2['chords'] else 0
        pick4 = lambda key, dflt: ([A2[key][len(A2[key]) - len(ch):][i % len(ch)] for i in range(4)] if ncp and A2.get(key) else dflt)
        if A2 is None: A2 = A1 or analyse([], 4 * bar, {'period': p, 'phase': 0.0}, self.feel['harmony'], self.feel['genre'])
        chords = [ch[i % len(ch)] for i in range(4)]
        tri0 = A2['tri']; cps = pick4('cpcs', [tri0[c] for c in chords]); cvs = pick4('cvoi', cps); cns = pick4('cnames', [NAMES[tri0[c][0]] + ('m' if (tri0[c][1] - tri0[c][0]) % 12 == 3 else '') for c in chords])
        g0 = D + math.ceil((start - 0.25 * p - D) / bar) * bar                 # the first bar line (nearly) at or after the start
        lead = g0 - start if g0 - start > 0.25 * p else 0.0                    # a short first bar up to the bar line, if the start is not on one
        edges = [0.0] + ([lead] if lead else []) + [lead + (i + 1) * bar for i in range(4)]
        bars = [(edges[i], edges[i + 1]) for i in range(len(edges) - 1)]; chs = ([chords[0]] if lead else []) + chords
        tri = A2['tri']; mel = [{'t': a, 'end': b, 'midi': near_tone([tri[c][2]], 70, 84, 76), 'amp': 0.6} for (a, b), c in zip(bars, chs)]
        A = {'beat': p, 'pulse': pulse, 'phase': 0.0, 'beats': [], 'meter': m, 'bars': bars, 'tonic': A2['tonic'], 'mode': A2['mode'], 'scale': A2['scale'], 'tri': tri,
             'chords': chs, 'melody': mel, 'L': edges[-1], 'genre': self.feel['genre'], 'cpcs': ([cps[0]] if lead else []) + cps, 'cvoi': ([cvs[0]] if lead else []) + cvs,
             'cnames': ([cns[0]] if lead else []) + cns}
        return start, A

    def free_parts(self, A):
        o = self.overrides; sec = self.section(); f = self.feel; v = f['variety']
        style = o.get('style') or (None if f['style'] == 'auto' else f['style'])
        if style is None and v > 0 and np.random.default_rng([f['seed'] * 7919 + self.j, 7]).random() < 0.3 * v: style = 'legato' if SECTIONS[sec][2] == 'waltz' else 'waltz'
        inten = o['intensity'] if 'intensity' in o else (SECTIONS[sec][1] + o.get('intensity_offset', 0)) * f['intensity']
        rng = np.random.default_rng(f['seed'] * 7919 + self.block_id + 1) if v > 0 else None
        return arrange(A, sec, style, inten, list(f['mute']) + list(o.get('mute') or []), 0.0, A['L'], rng, v, feel_lean(f), f['motion'], f['genre'])

    def plan_free(self, t_now):
        p = self.beat['period']; n = max(6, int(math.ceil(3.2 / p)))
        for _ in range(4):
            self.j = 2 + self.fb // 2          # the drone was the opening: the form goes on from its third section, two blocks each
            start = self.plan_end
            if start is None or start < t_now + 1.5:        # nothing planned, or too late to be carried on: as soon as a block can be ready
                start = t_now + self.render_est(self.n_lines({'strings': [0], 'bass': [0]})) + 2.5
            start, A = self.free_A(start); parts = self.free_parts(A); est = self.render_est(self.n_lines(parts))
            if self.fb == 0 and self.plan_end is not None and self.feel['drone'] and start - t_now < est + 2.5 and self.plan_end - t_now < est + 2.5:
                self.make_drone(self.plan_end, n * p); self.plan_end += n * p; continue      # the first free block would be late: the drone carries on
            if self.fb and start - t_now >= max(3.5, 0.5 * A['L'], est + 2.5 + self.tick): break      # (the first free block is never held back: the boards join as soon as it can be ready)
            lines = {r: [[{**x, 't': x['t'] - pre(r), 'end': x['end'] - pre(r)} for x in ln] for ln in ls] for r, ls in parts.items()}
            self.emit(lines, start, A['L'], self.section()); self.plan_end = start + A['L']; self.fb += 1
            self.blocks[-1]['free'] = True

    def beat_after(self, tau):
        for b in self.A['beats']:
            if b >= tau: return b
        return self.A['L']

    def bar_after(self, tau):
        for a, b in self.A['bars']:
            if a >= tau: return a
        return self.A['L']

    def sect(self, j):
        """the section of loop j under the feel's form; after the form, its last three go round (variety: the next one is picked at random)"""
        f = self.feel
        if j < len(self.order): return self.order[j]
        tail = f['form'][-3:]
        if f['variety'] > 0 and np.random.default_rng(f['seed'] * 7919 + j).random() < f['variety']: return tail[int(np.random.default_rng([f['seed'] * 7919 + j, 3]).integers(len(tail)))]
        return tail[(j - len(f['form'])) % len(tail)]

    def section(self):
        return self.overrides.get('section') or self.sect(self.j)

    def set_feel(self, feel):
        """change the feel; the chords are re-fitted at once when the loop is already found"""
        with self.lock:
            self.feel = norm_feel(feel); f = self.feel; self.order = form_order(f['form'], f['variety'], f['seed'])
            if self.A is not None: self.A = analyse(self.tmpl, self.loop['L'], self.lbeat, f['harmony'], f['genre'])
            self.ending = None                                          # re-rendered with the new reverb
            self.ev('feel', feel=f)
            return self.status()

    def drone_lines(self, start, dur):
        """what the boards hold while the tune is being learned, by the feel: dark = low strings + bass, bright = high strings + flute,
        loudness from the feel's intensity, and with waltz (or a lively motion) a pulse on the beats"""
        f = self.feel; lean = feel_lean(f); tonic = self.key[0]; p = self.beat['period']
        I = min(0.95, (0.3 + 0.2 * min(1.0, (start - (self.notes[0]['t'] if self.notes else start)) / 20)) * (f['intensity'] if f['intensity'] > 1 else 1 + 0.6 * (f['intensity'] - 1)))   # quiet feels stay audible
        near = lambda lo, hi, c: min((x for x in range(lo, hi) if x % 12 == tonic), key=lambda x: abs(x - c))
        root = {-1: near(55, 67, 55), 0: near(52, 64, 57), 1: near(63, 76, 69)}[lean]
        if lean < 0: I = min(0.95, I + 0.1)                     # the violin's low strings speak softly: a little more bow
        waltz = f['style'] == 'waltz' or (f['style'] == 'auto' and f['motion'] == 'lively')
        nb = int(dur / p + 0.01)
        if waltz:      # the waltz texture: the low (or high) note on 1, the strings' chord on 2 and 3
            lines = {'strings': [[{'t': k * p, 'end': k * p + 0.55 * p, 'midi': m, 'amp': min(0.95, I * 0.9), 'legato': False} for k in range(nb) if k % 3]
                                 for m in (root + 7, root + 12 + (3 if self.key[1] == 'minor' else 4))]}
        else:
            lines = {'strings': [[{'t': 0.0, 'end': dur, 'midi': root, 'amp': I, 'legato': True, 'swell': True}],
                                 [{'t': 0.0, 'end': dur, 'midi': root + 7, 'amp': I * 0.9, 'legato': True, 'swell': True}]]}
        pulse = lambda midi, amp: [{'t': k * p, 'end': k * p + 0.9 * p, 'midi': midi, 'amp': min(0.95, amp), 'legato': False} for k in range(nb) if k % 3 == 0]
        hold = lambda midi, amp: [{'t': 0.0, 'end': dur, 'midi': midi, 'amp': amp, 'legato': True}]
        bass, flute = near(45, 57, 46 if lean < 0 else 48), near(74, 92, 81)
        if lean < 0: lines['bass'] = [pulse(bass, I * 1.3) if waltz else hold(bass, I * 1.25)]
        elif lean > 0: lines['flute'] = [pulse(flute, I) if waltz else hold(flute, I * 0.8)]
        elif waltz: lines['bass'] = [pulse(bass, I * 1.1)]
        mute = self.muted_roles(); return {r: ls for r, ls in lines.items() if r not in mute}      # a board left out of the concert sits out the drone too

    def make_drone(self, start, dur):
        lines = self.drone_lines(start, dur)
        if lines: self.emit(lines, start, dur, 'drone')      # every drone role muted: no block, the drone is silent while the tune is learned

    def block_parts(self, th0, th1):
        L = self.loop['L']; k = math.floor(th0 / L + 1e-6); a, b = th0 - k * L, th1 - k * L
        o = self.overrides; sec = self.section(); f = self.feel; v = f['variety']
        style = o.get('style') or (None if f['style'] == 'auto' else f['style'])
        if style is None and v > 0 and np.random.default_rng([f['seed'] * 7919 + self.j, 7]).random() < 0.3 * v: style = 'legato' if SECTIONS[sec][2] == 'waltz' else 'waltz'   # one flip per section's loop
        inten = o['intensity'] if 'intensity' in o else (SECTIONS[sec][1] + o.get('intensity_offset', 0)) * f['intensity']
        rng = np.random.default_rng(f['seed'] * 7919 + self.block_id + 1) if v > 0 else None          # this block's number
        return arrange(self.A, sec, style, inten, list(f['mute']) + list(o.get('mute') or []), a, b, rng, v, feel_lean(f), f['motion'], f['genre'])

    def make_block(self, th0, th1, parts=None):
        L = self.loop['L']; k = math.floor(th0 / L + 1e-6); sec = self.section()
        if parts is None: parts = self.block_parts(th0, th1)
        t0 = self.t_of(th0); dur = self.t_of(th1) - t0
        lines = {}
        for role, ls in parts.items():   # template time -> stream time (follows the clock, incl. its slowing), relative to the block
            lines[role] = [[{**n, 't': self.t_of(k * L + n['t']) - t0 - pre(role), 'end': self.t_of(k * L + n['end']) - t0 - pre(role)} for n in ln] for ln in ls]
        self.emit(lines, t0, dur, sec, th=(th0, th1))
        ft = [k * L + n['t'] for ls in parts.values() for ln in ls for n in ln]
        if ft:                              # its first and last note: template time, and stream time relative to the block as planned
            self.blocks[-1]['marks'] = [(th, self.t_of(th) - t0) for th in (min(ft), max(ft))]

    def replan(self, t_now):
        """the clock has moved since blocks were planned: a block not yet due whose first note is now more than 40 ms off is
        dropped with every block planned after it (cancel emitted per block); planning restarts at the first dropped block"""
        # a replacement planned now must be ready in time: live, render estimate + 2.5 s for the phone (R7); in the
        # rehearsal, render estimate + 1.0 s (its late rule), with 30% spare on the estimate
        need = lambda b: 1.3 * self.render_est(b.get('n_lines', 8)) + (2.5 if self.live else 1.0)
        first = None
        for b in self.blocks:
            if b.get('kind') != 'music' or b.get('dropped') or b.get('th') is None or 'marks' not in b: continue
            if b['start'] <= t_now + need(b): continue                                         # too near to be replaced in time
            if first is None and max(abs(self.t_of(th) - (b['start'] + t)) for th, t in b['marks']) > 0.04: first = b
            if first is not None: b['dropped'] = True
        if first is None: return
        drop = [b for b in self.blocks if b.get('dropped') and b['id'] >= first['id'] and b.get('kind') == 'music']
        with self.qcv: self.queue = [j for j in self.queue if not j[0].get('dropped')]
        for b in drop: self.blocks.append({'id': self.next_id(), 'kind': 'cancel', 'drop': b['id']})
        self.ev('drop', blocks=[b['id'] for b in drop], first_start=round(float(first['start']), 2), why='the clock moved more than 40 ms')
        self.dropped_n += len(drop); self.next_th = first['th'][0]; self.j = first['j']

    def muted_roles(self):
        """the muted roles exactly as the planner gives them to arrange: the feel's and the overrides'"""
        return set(self.feel['mute']) | set(self.overrides.get('mute') or [])

    def ending_key(self): return (self.A['tonic'], self.A['mode'], frozenset(self.muted_roles()))      # the ending is prepared again when the key or the muted roles change

    def prepare_ending(self):
        A = self.A; T = A['tri'][0]; v = voicing(T, [60, 64, 67], 55, 76); root = min((x for x in range(45, 57) if x % 12 == T[0]), key=lambda x: abs(x - 48))
        top = min((x for x in range(74, 90) if x % 12 == T[0]), key=lambda x: abs(x - 81)); d = 5.0
        lines = {'strings': [[{'t': 0, 'end': d, 'midi': m, 'amp': 0.6, 'legato': True, 'swell': True}] for m in v],
                 'bass': [[{'t': 0, 'end': d, 'midi': root, 'amp': 0.65, 'legato': True}]], 'flute': [[{'t': 0, 'end': d - 0.5, 'midi': top, 'amp': 0.55, 'legato': True}]],
                 'inner': [[{'t': 0, 'end': d, 'midi': min((x for x in range(64, 80) if x % 12 == T[1]), key=lambda x: abs(x - 70)), 'amp': 0.5, 'legato': True}]]}
        mute = self.muted_roles(); lines = {r: ls for r, ls in lines.items() if r not in mute}
        if not lines: self.ending = {'key': self.ending_key(), 'audio': None, 'meta': {}, 'dur': 0.0}; return      # every ending role muted: nothing to render, an empty ending
        audio, meta = self.render(lines, d, max(2.5, self.tail()), fade_out=True, reverb=self.feel['reverb'], **self.gkw())
        self.ending = {'key': self.ending_key(), 'audio': audio, 'meta': meta, 'dur': d}

    def emit_ending(self, t):
        if not self.ending or self.ending['audio'] is None: return
        bid = self.next_id(); path = self.block_path(bid); self.write(path, self.ending['audio'])
        self.blocks.append({'id': bid, 'kind': 'music', 'start': t, 'dur': self.ending['dur'], 'path': path, 'section': 'ending', 'ready': time.time(), **self.ending['meta']})
        self.ev('plan', block=bid, section='ending', roles=[k['role'] for k in self.ending['meta'].get('tracks', [])], start=round(float(t), 2), dur=round(float(self.ending['dur']), 2), lead=0.0, n_lines=0, free=False)

    def emit(self, lines, start, dur, section, th=None):
        bid = self.next_id(); blk = {'id': bid, 'kind': 'music', 'start': float(start), 'dur': float(dur), 'section': section, 'th': th, 'j': self.j, 'phrase': self.state == 'phrase', 'roles': list(lines.keys()), 'n_lines': self.n_lines(lines), 'planned_at': self.t_now,
                                     'notes': {r: [[(round(start + n['t'], 3), n['midi']) for n in ln] for ln in ls] for r, ls in lines.items() if r != 'perc'}}
        self.blocks.append(blk)
        self.ev('plan', block=bid, section=section, roles=blk['roles'], start=round(float(start), 2), dur=round(float(dur), 2), lead=round(float(start) - self.t_now, 2), n_lines=blk['n_lines'], free=(self.state == 'free'))
        job = (blk, lines, dur, bid)
        if self.live:
            with self.qcv: self.queue.append(job); self.qcv.notify()
        else: self.work(job)

    def work(self, job):
        blk, lines, dur, bid = job; t0 = time.time()
        audio, meta = self.render(lines, dur, self.tail(), reverb=self.feel['reverb'], **self.gkw())
        path = self.block_path(bid); self.write(path, audio)
        blk.update(meta); blk['path'] = path; blk['render_ms'] = int((time.time() - t0) * 1000); blk['ready'] = time.time()
        self.ev('render', block=bid, ms=blk['render_ms'], levels=meta.get('levels'), n_lines=blk['n_lines'])
        with self.lock: self.note_render(blk['n_lines'], blk['render_ms'])

    def renderer(self):
        while True:
            with self.qcv:
                while not self.queue: self.qcv.wait()
                job = self.queue.pop(0)
            if job[0].get('dropped'): continue
            try: self.work(job)
            except Exception as e: job[0]['error'] = str(e); job[0]['path'] = None; self.ev('render_error', block=job[3], error=str(e))

    def set(self, o):
        with self.lock:
            for k, v in (o or {}).items():
                if k == 'end' and v and self.state in ('locked', 'drone', 'free', 'phrase'): self.stop(self.t_now + 0.3, 'asked to end')
                elif v is None: self.overrides.pop(k, None)
                elif k in ('section', 'style', 'intensity', 'intensity_offset', 'mute'): self.overrides[k] = v
                elif k == 'instruments' and isinstance(v, dict):
                    for r, inst in v.items():
                        if r in ROLES and inst in INSTRUMENTS: LEAD_PICK[r] = inst
                        elif r in ROLES: LEAD_PICK.pop(r, None)
                elif k == 'genre' and v in GENRES: self.set_feel({**(self.feel or {}), 'genre': v, 'form': GENRES[v]['form'], 'reverb': GENRES[v]['reverb'], 'motion': GENRES[v]['motion']})
            self.ev('steer', set=o)
            return self.status()

    def status(self):
        A = self.A
        return {'state': self.state, 'now': round(self.t_now, 2), 'heard_notes': len(self.notes),
                'beat': self.beat and {'bpm': round(60 / self.beat['period'], 1), 'fit': round(self.beat['fit'], 2)},
                'key': self.key and f"{NAMES[self.key[0]]} {self.key[1]}",
                'phrase': self.loop and self.loop.get('phrase') and {'seconds': round(self.loop['L'], 3), 'at': round(self.loop['at'], 1)},
                'loop': (self.loop and not self.loop.get('phrase')) and {'seconds': round(self.loop['L'], 3), 'match': round(self.loop['match'], 2), 'found_at': round(self.loop['at'], 1)} or None,
                'meter': A and A['meter'], 'chords': A and (A.get('cnames') or [NAMES[A['tri'][c][0]] + ('m' if (A['tri'][c][1] - A['tri'][c][0]) % 12 == 3 else '') for c in A['chords']]),
                'tempo': self.clock and round(1 / self.clock['s'], 3), 'follow_fit': self.fit and round(self.fit, 2), 'section': self.section() if self.state in ('locked', 'free', 'phrase') else self.state,
                'loop_count': self.j, 'overrides': self.overrides, 'feel': self.feel, 'blocks': len([b for b in self.blocks if b.get('kind') == 'music']),
                'log': [f'{t:.1f}s {m}' for t, m in self.log[-8:]]}

    # ---- the debug view (R14): what each board is doing, what the engine is doing, and the events since `after` ----
    def now(self):
        """stream time now: the last piece's end, plus the wall time since it arrived when live"""
        return self.t_now + ((time.time() - self.feed_wall) if self.live and self.feed_wall is not None and self.state in ('drone', 'free', 'phrase', 'locked', 'ended') else 0.0)

    def debug(self, after=0):
        now = self.now(); blocks = [b for b in list(self.blocks) if b.get('kind') == 'music' and not b.get('dropped')]
        muted = set(self.feel['mute']) | set(self.overrides.get('mute') or []); genre = self.feel['genre']; boards = {}
        by_board = {}
        for role, (_, bd, color, _, _) in ROLES.items():
            if role == 'perc' and not GENRES[genre]['perc']: continue
            by_board.setdefault(bd, []).append(role)
        for bd, roles in sorted(by_board.items()):
            role = roles[0]; mine = [b for b in blocks if any(r in (b.get('roles') or [k['role'] for k in b.get('tracks', [])]) for r in roles)]; level = 0.0; state = 'silent'; section = None; playing = None
            for b in mine:
                end = b['start'] + b['dur'] + 1.0 if 'cut' not in b else b['cut'] + 0.5
                if 'path' not in b or b['start'] > now: state = 'waiting' if state != 'playing' else state; continue
                if b['start'] <= now < end:
                    env = (b.get('env') or {}).get(bd) or []; fps = b.get('fps') or 10; i = int((now - b['start']) * fps)
                    lv = float(env[i]) if 0 <= i < len(env) else 0.0; level = max(level, lv); state = 'playing'; section = b['section']; playing = b['id']
            last = mine[-1] if mine else None
            boards[str(bd)] = {'board': bd, 'role': role, 'roles': roles, 'instrument': role_instrument(role, genre), 'colour': ROLES[role][2], 'state': state, 'muted': any(r in muted for r in roles),
                               'level': round(level, 2), 'section': section or (last and last['section']), 'playing_block': playing, 'last_block': last and last['id'], 'last_render_ms': last and last.get('render_ms')}
        recent = sum(1 for n in list(self.notes) if n['t'] > self.t_now - 10)
        engine = {**self.status(), 'now': round(now, 2), 'notes_last_10s': recent, 'mic_rms': self.mic_rms, 'detect_ms': self.detect_ms, 'live': self.live, 'queued_blocks': len(self.queue),
                  'render_est_ms': {str(k): int(v) for k, v in self.rend.items()}, 'dropped': self.dropped_n, 'session': self.session_path}
        ev = [e for e in list(self.events) if e['seq'] > after]
        return {'engine': engine, 'events': ev, 'seq': self.seq, 'boards': boards}

    def blocks_after(self, after):
        with self.lock:
            out = []
            for b in self.blocks:
                if b['id'] <= after: continue
                if b.get('dropped') and b.get('kind') == 'music': continue
                if b.get('kind') == 'music' and 'path' not in b: break           # still rendering: keep order
                if b.get('kind') == 'music' and not b.get('path'): continue
                out.append({k: v for k, v in b.items() if k not in ('notes', 'th', 'marks', 'j')})
            return out

# ---------------------------------------------------------------- rehearsal: the engine in simulated real time ------------
def box_stream(path, seconds, rundown, load):
    """the recording repeated for `seconds`; with rundown the speed then falls smoothly from 1.0 to 0.75 over three more
    loops (like a spring running out, pitch unchanged), then silence"""
    import librosa
    x = load(path); n_loops = int(math.ceil(seconds / (len(x) / SR)))
    s = np.tile(x, n_loops).astype(np.float32); rates = [1.0] * n_loops
    if rundown:
        tail = np.tile(x, 3); out = []; step = int(1.0 * SR); xf = int(0.03 * SR); n = len(tail)
        for i in range(0, n, step):
            rate = 1.0 - 0.25 * (i / n); y = librosa.effects.time_stretch(tail[i:i + step + xf], rate=rate).astype(np.float32)
            if out:
                k = min(xf, len(y), len(out[-1])); fade = np.linspace(0, 1, k)
                out[-1][-k:] = out[-1][-k:] * (1 - fade) + y[:k] * fade; y = y[k:]
            out.append(y)
        s = np.concatenate([s] + out + [np.zeros(int(6 * SR), np.float32)]); rates += ['1.00->0.75']
    return s, rates

def rehearse(make_engine, path, out, write_room, load, detect_all, seconds=80, rundown=True, chunk=2.5, out_sr=32000, feel=None, piece_path=None, on_piece=None, piece_s=4, no_loop=False):
    """piece_path(n) + on_piece(n, path): stream mode. The room mix is written in final pieces of piece_s seconds as soon as it
    is final (up to t - 3 s after a feed that ends at t); the full file is the pieces joined (same sound, same levels)"""
    box, rates = box_stream(path, seconds, rundown, load)
    eng = make_engine(); eng.no_loop = bool(no_loop)
    if feel is not None: eng.set_feel(feel)
    eng.tick = chunk; t = 0.0; feeds = []; total = len(box) / SR
    import soundfile as sf
    from scipy.signal import resample_poly
    up = out_sr // SR; N = int((total + 8) * SR)
    stream = piece_path is not None; pcs = []; peak = [0.0]; cache = {}
    if stream:
        bx_up = resample_poly(box, up, 1).astype(np.float32); bx_up = bx_up / (np.abs(bx_up).max() + 1e-9) * 0.55
    def block_y(b):
        if b['id'] not in cache:
            y, _ = sf.read(b['path'], dtype='float32'); cache[b['id']] = np.stack([y, y], 1) if y.ndim == 1 else y
        return cache[b['id']]
    def piece_lamps(n):
        """per-board loudness for piece n's time span at 10 fps: the max over the blocks that sound in it, 0 where nothing plays"""
        fps = 10; nfr = int(piece_s * fps); t_a = n * piece_s; env = {}; tracks = {}
        for b in eng.blocks:
            if b.get('kind') != 'music' or b.get('dropped') or 'path' not in b or not b.get('env'): continue
            bf = b.get('fps') or fps; end = b['start'] + max(len(e) for e in b['env'].values()) / bf
            if b.get('cut') is not None: end = min(end, b['cut'] + 0.5)
            if b['start'] >= t_a + piece_s or end <= t_a: continue
            for k in b.get('tracks', []): tracks[k['board']] = k.get('color')
            for bd, e in b['env'].items():
                row = env.setdefault(int(bd), [0.0] * nfr)
                for j in range(nfr):
                    t = t_a + j / fps
                    if t < b['start'] or t >= end: continue
                    i = int((t - b['start']) * bf)
                    if i < len(e): row[j] = max(row[j], e[i])
        return {'env': {str(k): v for k, v in env.items()}, 'fps': fps, 'tracks': [{'board': k, 'color': c} for k, c in tracks.items()]}
    def write_piece(n):
        a, e = n * piece_s * SR, min(N, (n + 1) * piece_s * SR); m = int(0.1 * SR); a0 = max(0, a - m); e0 = min(N, e + m)
        bd = np.zeros((e0 - a0, 2), np.float32)
        for b in eng.blocks:
            if b.get('kind') != 'music' or b.get('dropped') or 'path' not in b: continue
            y = block_y(b); s0 = int(b['start'] * SR)
            if 'cut' in b:
                c = int((b['cut'] - b['start']) * SR); f = int(0.5 * SR)
                if c <= 0: continue
                y = y[:c + f].copy(); y[c:c + f] *= np.linspace(1, 0, len(y[c:c + f]))[:, None]
            lo, hi = max(s0, a0), min(s0 + len(y), e0)
            if s0 >= 0 and hi > lo: bd[lo - a0:hi - a0] += y[lo - s0:hi - s0]
        r = resample_poly(bd, up, 1, axis=0).astype(np.float32)[(a - a0) * up:(a - a0) * up + (e - a) * up]
        bs = bx_up[a * up:e * up]; r[:len(bs)] += bs[:, None]
        peak[0] = max(peak[0], float(np.abs(r).max())); r = np.clip(r / max(1.0, peak[0] / 0.95), -1, 1)
        write_room(piece_path(n), r, out_sr); pcs.append(r)
        if on_piece: on_piece(n, piece_path(n), piece_lamps(n))
    while t + chunk <= total + 1e-6:
        a = time.time(); eng.feed(box[int(t * SR):int((t + chunk) * SR)], t); feeds.append(time.time() - a); t += chunk
        while stream and (len(pcs) + 1) * piece_s <= t - 3.0 and (len(pcs) + 1) * piece_s * SR <= N: write_piece(len(pcs))
    # assemble what the room hears: the box + every block that was ready in time (cut where the box stopped)
    N = int((total + 8) * SR); boards = np.zeros((N, 2), np.float32); used = []
    late = 0
    for b in eng.blocks:
        if b.get('kind') != 'music' or b.get('dropped') or 'path' not in b: continue
        y = block_y(b) if stream else sf.read(b['path'], dtype='float32')[0]
        if y.ndim == 1: y = np.stack([y, y], 1)
        if 'cut' in b:
            c = int((b['cut'] - b['start']) * SR); f = int(0.5 * SR)
            if c <= 0: continue
            y = y[:c + f].copy(); y[c:c + f] *= np.linspace(1, 0, len(y[c:c + f]))[:, None]
        s = int(b['start'] * SR); e = min(N, s + len(y))
        if s < 0 or s >= N: continue
        boards[s:e] += y[:e - s]; used.append(b)
        if b.get('planned_at') is not None and b['planned_at'] + b.get('render_ms', 0) / 1000.0 > b['start'] - 1.0: late += 1
    if stream:
        while len(pcs) * piece_s * SR < N: write_piece(len(pcs))
        write_room(out, np.concatenate(pcs), out_sr)
    else:
        room = resample_poly(boards, up, 1, axis=0).astype(np.float32)
        bx = resample_poly(box, up, 1).astype(np.float32); room[:len(bx)] += (bx / (np.abs(bx).max() + 1e-9) * 0.55)[:, None]
        write_room(out, room / max(1.0, np.abs(room).max() / 0.95), out_sr)
    # how in step: the violin's notes against the box's notes (heard on the whole recording at once)
    truth = detect_all(box); tr = sorted(n['t'] for n in truth)
    tpc = {}
    for n in truth: tpc.setdefault(n['midi'] % 12, []).append(n['t'])
    def near(lst, x): return min((abs(x - u) for u in lst), default=9)
    def snear(lst, x):
        if not lst: return 9
        u = min(lst, key=lambda u: abs(x - u)); return x - u
    vio, allon, per = [], [], []
    for b in used:
        bv = []
        for role, ls in b.get('notes', {}).items():
            for ln in ls:
                for (ts, m) in ln:
                    if b.get('cut') and ts > b['cut']: continue
                    d = near(tr, ts + PREROLL)
                    allon.append(d)
                    if role == 'violin': sd = snear(tpc.get(m % 12, []), ts + PREROLL); vio.append(abs(sd)); bv.append(sd)
        if bv: per.append({'start': round(b['start'], 1), 'section': b['section'], 'violin_within_50ms': round(float(np.mean([abs(x) <= 0.05 for x in bv])), 2), 'median_signed_ms': round(float(np.median(bv)) * 1000, 1)})
    gap, run, first = 0.0, 0.0, None; step = int(0.25 * SR)
    box_end = eng.stopped_at or total
    for i in range(0, int(box_end * SR) - step, step):
        lv = np.sqrt((boards[i:i + step] ** 2).mean())
        if lv > 2e-3 and first is None: first = i / SR
        if first is not None: run = run + 0.25 if lv < 2e-3 else 0.0; gap = max(gap, run)
    return {'seconds': round(total, 1), 'box_rates': rates, 'status': eng.status(), 'trace': eng.trace,
            'blocks': [{'start': round(b['start'], 2), 'dur': round(b['dur'], 2), 'section': b['section'], 'render_ms': b.get('render_ms'), 'roles': b.get('roles'), 'levels': b.get('levels'), 'free': bool(b.get('free')), 'phrase': bool(b.get('phrase')), 'n_lines': b.get('n_lines'), 'planned_at': b.get('planned_at') and round(b['planned_at'], 1)} for b in used],
            'phrase_lock_at': eng.phrase_at and round(eng.phrase_at, 1), 'first_block_by_role': {r: round(min(b['start'] for b in used if r in (b.get('roles') or [])), 1) for r in sorted({r for b in used for r in (b.get('roles') or [])})},
            'first_board_at': first and round(first, 1), 'longest_gap_s': gap, 'late_blocks': late, 'dropped_blocks': eng.dropped_n, 'stopped_at': eng.stopped_at and round(eng.stopped_at, 2),
            'in_step': {'violin_notes': len(vio), 'violin_within_50ms': round(float(np.mean([d <= 0.05 for d in vio])) if vio else 0, 3),
                        'violin_median_ms': round(float(np.median(vio)) * 1000, 1) if vio else None,
                        'all_onsets_within_60ms_of_a_box_note': round(float(np.mean([d <= 0.06 for d in allon])) if allon else 0, 3)},
            'feed_ms_mean': round(1000 * float(np.mean(feeds)), 1), 'per_block': per}
