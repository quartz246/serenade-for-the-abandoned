# violin-worker: the detected tune played by a violin. DDSP (Google Magenta) "solo violin" model, trained on real violin
# recordings; it gets a pitch line and a loudness line and plays exactly those, so it cannot invent notes.
#   POST /violin {"melody": [{"t", "end", "midi", "amp"}], "seconds": 10.5, "out": "/abs/path.wav"} -> {"ms", "seconds", "notes"}
# Run: systemd-run --user --unit=violin-worker -p MemoryMax=6G ~/venvs/ddsp/bin/python -u tools/violin-worker.py  (127.0.0.1:8198, GPU 1)
import os, sys, json, time, pickle, threading, warnings
os.environ.setdefault('CUDA_VISIBLE_DEVICES', os.environ.get('VIOLIN_GPU', '1'))   # the RTX 3060
os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '2'); warnings.filterwarnings('ignore')
import numpy as np, soundfile as sf, gin, tensorflow as tf, ddsp, ddsp.training
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
for g in tf.config.list_physical_devices('GPU'): tf.config.experimental.set_memory_growth(g, True)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS_DIR = os.path.join(ROOT, 'data/models')
SR, FR = 16000, 250                         # the models' audio rate and control frames per second
INSTRUMENTS = {'violin': 'solo_violin', 'flute': 'solo_flute', 'flute2': 'solo_flute2', 'trumpet': 'solo_trumpet', 'sax': 'solo_tenor_saxophone'}
MODELS, STATSS = {}, {}
for name, d in INSTRUMENTS.items():
    ck = os.path.join(MODELS_DIR, d)
    if not os.path.isdir(ck): continue
    gin.clear_config()
    with gin.unlock_config():
        gin.parse_config_file(os.path.join(ck, 'operative_config-0.gin'), skip_unknown=True)
        gin.bind_parameter('F0LoudnessPreprocessor.compute_loudness', False)   # we give the loudness line ourselves
    m = ddsp.training.models.Autoencoder()
    m.restore(os.path.join(ck, [f[:-6] for f in os.listdir(ck) if f.endswith('.index')][0]))
    MODELS[name] = m; STATSS[name] = pickle.load(open(os.path.join(ck, 'dataset_statistics.pkl'), 'rb'))
MODEL, STATS = MODELS['violin'], STATSS['violin']
LOCK = threading.Lock()

def controls(melody, seconds, stats=None):
    """the tune as a bowed line: each note held until the next one starts (legato), a short slide between notes,
    a gentle vibrato after the attack, loudness that swells in and follows each note's strength"""
    n = int(seconds * FR) + 1; t = np.arange(n) / FR
    midi = np.full(n, np.nan); loud = np.full(n, -80.0)
    mel = sorted(melody, key=lambda x: x['t'])
    for i, m in enumerate(mel):
        a = int(m['t'] * FR); b = int((mel[i + 1]['t'] if i + 1 < len(mel) else min(seconds, m['end'] + 1.0)) * FR)
        if b <= a: continue
        midi[a:b] = m['midi']
        k = np.arange(b - a) / FR
        # the violin was trained on notes around -43 dB (peaks about -34): stay in that range or it plays noise
        lo, hi = -42.0, -34.0   # measured: every instrument (violin, sax, flute, flute2, trumpet) sings clearly in this range; their own stats left 3 of them near silent
        db = lo - 1 + (hi - lo) * 0.8 * min(1.0, m.get('amp', 0.5) / 0.7)   # stronger notes, a firmer bow, in the instrument's trained range
        loud[a:b] = db + 4 * np.minimum(1, k / 0.06) - 2 * np.minimum(1, k / 0.6)
    # fill gaps by holding the last note (the bow stays on the string), ease out at the end
    last = np.nan
    for i in range(n):
        if np.isnan(midi[i]): midi[i] = last
        else: last = midi[i]
    first = np.nanmin(np.where(~np.isnan(midi))[0]) if np.any(~np.isnan(midi)) else 0
    midi[:first] = midi[first] if np.any(~np.isnan(midi)) else 69
    midi = np.nan_to_num(midi, nan=69.0)
    # a 40 ms slide between notes, then vibrato (5.5 Hz, +-0.15 semitone) that grows in after each change
    slide = np.convolve(np.pad(midi, (5, 5), mode='edge'), np.ones(11) / 11, mode='valid')
    since = np.zeros(n); c = 0
    for i in range(1, n): c = 0 if abs(midi[i] - midi[i - 1]) > 0.5 else c + 1; since[i] = c / FR
    vib = 0.15 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, since / 0.35)
    f0 = 440 * 2 ** ((slide + vib - 69) / 12)
    loud = np.convolve(np.pad(loud, (6, 6), mode='edge'), np.ones(13) / 13, mode='valid')
    fade = np.minimum(1, (seconds - t) / 0.8); loud = np.where(fade < 1, loud - 30 * (1 - np.clip(fade, 0, 1)), loud)
    return f0.astype(np.float32), loud.astype(np.float32)

def synth(feats, instrument):
    """the model plays 4 s windows (1000 frames); windows overlap by 0.5 s and are crossfaded"""
    MODEL = MODELS[instrument]
    W, HOP, XF = 1000, 875, 125; F = feats['f0_hz'].shape[1]; spf = SR // FR
    total = np.zeros(F * spf + W * spf, np.float32); wsum = np.zeros_like(total)
    with LOCK:
        for a in range(0, max(1, F - XF), HOP):
            seg = {k: v[:, a:a + W] for k, v in feats.items()}
            m = seg['f0_hz'].shape[1]
            if m < W: seg = {k: np.pad(v, ((0, 0), (0, W - m)), mode='edge') for k, v in seg.items()}
            seg['audio'] = np.zeros((1, W * spf), np.float32)
            y = MODEL.get_audio_from_outputs(MODEL(seg, training=False)).numpy()[0][:m * spf]
            w = np.ones(len(y), np.float32); x = XF * spf
            if a > 0: w[:x] = np.linspace(0, 1, x)
            if a + W < F: w[-x:] = np.linspace(1, 0, x)
            total[a * spf:a * spf + len(y)] += y * w; wsum[a * spf:a * spf + len(y)] += w
    return (total / np.maximum(wsum, 1e-3))[:F * spf]

def play(melody, seconds, instrument='violin'):
    MODEL, STATS = MODELS[instrument], STATSS[instrument]
    f0, ld = controls(melody, seconds, STATS)
    # move the pitch and loudness into the range the violin was trained on (the colab's 'auto adjust')
    mean_pitch = STATS.get('mean_pitch', None)
    feats = {'f0_hz': f0[None, :], 'loudness_db': ld[None, :], 'f0_confidence': np.ones_like(f0)[None, :]}
    if mean_pitch is not None:
        p = 69 + 12 * np.log2(f0 / 440); shift = np.round((float(mean_pitch) - np.mean(p)) / 12)   # whole octaves only: same notes
        feats['f0_hz'] = (440 * 2 ** ((p + 12 * shift - 69) / 12))[None, :].astype(np.float32)
    else: shift = 0
    audio = synth(feats, instrument)
    return audio, int(shift)

# ---------- the concert: each board plays one instrument; they join one per loop of the box ----------
MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]; MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
BOARDS = [  # board, organ, instrument (None = the music box itself), part, colour, pan
    (3, 'light', None, 'box', '#ff9f1c', 0.0), (4, 'voice', 'violin', 'tune', '#3dff8a', -0.3), (2, 'heart', 'sax', 'bass', '#ff4d6d', 0.2),
    (5, 'eyes', 'flute', 'tune', '#2ec4ff', 0.45), (1, 'lights', 'trumpet', 'harmony', '#ffd27a', -0.5), (6, 'ears', 'flute2', 'middle', '#f8bbd0', 0.6)]

def key_of(mel):
    pc = np.zeros(12)
    for m in mel: pc[m['midi'] % 12] += max(0.05, m['end'] - m['t'])
    best = (-9, 0, 'major')
    for k in range(12):
        for prof, mode in ((MAJ, 'major'), (MIN, 'minor')):
            sc = [(x + k) % 12 for x in ([0, 2, 4, 5, 7, 9, 11] if mode == 'major' else [0, 2, 3, 5, 7, 8, 10])]
            out = sum(pc[i] for i in range(12) if i not in sc) / (pc.sum() + 1e-9)    # a music box comb is tuned to one scale
            r = np.corrcoef(pc, np.roll(prof, k))[0, 1] - 4 * out
            if r > best[0]: best = (r, k, mode)
    return best[1], best[2]

def parts_for(mel, tonic, mode):
    scale = [(x + tonic) % 12 for x in ([0, 2, 4, 5, 7, 9, 11] if mode == 'major' else [0, 2, 3, 5, 7, 8, 10])]
    deg = lambda m: min(range(7), key=lambda i: min((m - scale[i]) % 12, (scale[i] - m) % 12))
    ladder = [n for n in range(128) if n % 12 in scale]
    def step(m, k):   # move k steps along the scale (k<0 down)
        i = min(range(len(ladder)), key=lambda j: abs(ladder[j] - m)); return ladder[max(0, min(len(ladder) - 1, i + k))]
    def chord(m):     # the simple harmony under a tune note: I, V or IV, whichever holds it
        d = deg(m)
        return 0 if d in (0, 2, 4) else 4 if d in (1, 6) else 3
    out = {'tune': mel, 'harmony': [], 'bass': [], 'middle': []}
    for m in mel:
        r = chord(m['midi']); root = scale[r]; third = scale[(r + 2) % 7]
        out['harmony'].append({**m, 'midi': step(m['midi'], -2)})
        out['bass'].append({**m, 'midi': 36 + root + (12 if root < 4 else 0)})
        out['middle'].append({**m, 'midi': 60 + third})
    for k in ('bass', 'middle'):   # hold a repeated note instead of re-bowing it
        merged = []
        for n in out[k]:
            if merged and merged[-1]['midi'] == n['midi']: merged[-1]['end'] = n['end']
            else: merged.append(dict(n))
        out[k] = merged
    return out

def tile(y, L, loops, x):   # one loop of a part repeated `loops` times, crossfaded by x samples
    n = int(L * SR); seg = np.zeros(n + x, np.float32); seg[:min(len(y), n + x)] = y[:n + x]
    out = np.zeros(n * loops + x, np.float32); w = np.ones(n + x, np.float32); w[:x] = np.linspace(0, 1, x); w[-x:] = np.linspace(1, 0, x)
    for i in range(loops): out[i * n:i * n + n + x] += seg * (w if i else np.concatenate([np.ones(x), w[x:]]))
    return out[:n * loops]

def concert(mel, seconds, original, out, loops=8):
    t0 = time.time(); L = float(seconds); tonic, mode = key_of(mel); P = parts_for(mel, tonic, mode)
    import av
    c = av.open(original); r = av.AudioResampler(format='fltp', layout='mono', rate=SR); bx = []
    for f in c.decode(audio=0):
        for g in r.resample(f): bx.append(g.to_ndarray()[0])
    box = np.concatenate(bx).astype(np.float32)[:int(L * SR)]
    box = np.pad(box, (0, int(L * SR) - len(box)))
    N = int(L * SR) * loops; x = int(0.08 * SR); mixL = np.zeros(N, np.float32); mixR = np.zeros(N, np.float32); env, tracks, ms = {}, [], {}
    fps = 10; nfr = int(N / SR * fps)
    for i, (b, organ, inst, part, color, pan) in enumerate(BOARDS):
        if inst is None: y = tile(box, L, loops, x); y = y / (np.sqrt((y ** 2).mean()) + 1e-9) * 0.12; enter = 0
        else:
            ti = time.time(); a, shift = play(P[part], L + 0.3, inst); ms[inst] = int((time.time() - ti) * 1000)
            y = tile(a, L, loops, x); y = y / (np.sqrt((y ** 2).mean()) + 1e-9) * 0.07; enter = i
            y[:int(enter * L * SR)] = 0; ramp = min(len(y) - int(enter * L * SR), int(1.5 * SR)); y[int(enter * L * SR):int(enter * L * SR) + ramp] *= np.linspace(0, 1, ramp)
        g = np.ones(N, np.float32); k = int(4 * SR); g[-k:] = np.linspace(1, 0, k); y = y * g
        th = (pan + 1) * np.pi / 4; mixL += y * np.cos(th); mixR += y * np.sin(th)
        e = np.array([np.sqrt((y[j * SR // fps:(j + 1) * SR // fps] ** 2).mean() + 1e-12) for j in range(nfr)]); e = e / (e.max() + 1e-9)
        env[b] = [round(float(v), 2) for v in e]
        tracks.append({'board': b, 'organ': organ, 'instrument': inst or 'music box', 'part': part, 'color': color, 'enter': round(enter * L, 2)})
    m = np.stack([mixL, mixR], 1); m = m / (np.abs(m).max() + 1e-9) * 0.9
    sf.write(out, m, SR, subtype='PCM_16')
    names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
    return {'ms': int((time.time() - t0) * 1000), 'gpu_ms': ms, 'seconds': round(N / SR, 2), 'loop': L, 'key': names[tonic] + ' ' + mode, 'fps': fps, 'tracks': tracks, 'env': env}

def segment(mel, seconds, count, out):
    """one heard window, played back by the first `count` boards' instruments (no box: the real box is playing)"""
    t0 = time.time(); L = float(seconds); tonic, mode = key_of(mel); P = parts_for(mel, tonic, mode)
    N = int(L * SR); mixL = np.zeros(N, np.float32); mixR = np.zeros(N, np.float32); env = {}; fps = 10; nfr = int(L * fps); playing = []
    for b, organ, inst, part, color, pan in [x for x in BOARDS if x[2]][:count]:
        a, _ = play(P[part], L, inst); y = np.zeros(N, np.float32); y[:min(N, len(a))] = a[:N]
        y = y / (np.sqrt((y ** 2).mean()) + 1e-9) * 0.07
        th = (pan + 1) * np.pi / 4; mixL += y * np.cos(th); mixR += y * np.sin(th)
        e = np.array([np.sqrt((y[j * SR // fps:(j + 1) * SR // fps] ** 2).mean() + 1e-12) for j in range(nfr)]); env[b] = [round(float(v), 2) for v in e / (e.max() + 1e-9)]
        playing.append({'board': b, 'organ': organ, 'instrument': inst, 'part': part, 'color': color})
    m = np.stack([mixL, mixR], 1); m = m / (np.abs(m).max() + 1e-9) * 0.9; sf.write(out, m, SR, subtype='PCM_16')
    names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
    return {'ms': int((time.time() - t0) * 1000), 'seconds': L, 'key': names[tonic] + ' ' + mode, 'fps': fps, 'tracks': playing, 'env': env}


# ---------- concert v2: chords fitted to what the box plays, voice-led parts, set mix levels, hall reverb ----------
from scipy.signal import fftconvolve
GAIN = {'violin': 1.0, 'sax': 0.8, 'flute': 0.6, 'trumpet': 0.5, 'flute2': 0.5}   # the tune leads; the others sit under it
JOIN = ['violin', 'sax', 'flute', 'trumpet', 'flute2']
ROLE = {'violin': 'tune', 'sax': 'bass', 'flute': 'descant', 'trumpet': 'harmony', 'flute2': 'middle'}
_rng = np.random.default_rng(7)
def _ir(sec=2.2, rt=1.8):
    n = int(sec * SR); t = np.arange(n) / SR; d = np.exp(-6.9 * t / rt)
    ir = _rng.standard_normal((n, 2)).astype(np.float32) * d[:, None]
    for c in range(2): ir[:, c] = np.convolve(ir[:, c], np.ones(6) / 6, mode='same')      # a soft, warm hall
    ir[:int(0.012 * SR)] = 0; return ir / np.sqrt((ir ** 2).sum(0, keepdims=True))
IR = _ir()

def chords_for(notes, mel, L, tonic, mode):
    """a chord every ~2 s (cut at a tune note), the diatonic triad that holds the most of what the box plays there"""
    scale = [(x + tonic) % 12 for x in ([0, 2, 4, 5, 7, 9, 11] if mode == 'major' else [0, 2, 3, 5, 7, 8, 10])]
    tri = [[scale[i], scale[(i + 2) % 7], scale[(i + 4) % 7]] for i in range(7)]
    ok = [i for i in range(7) if (tri[i][2] - tri[i][0]) % 12 == 7]           # major and minor triads only
    cuts = [0.0]
    for m in mel:
        if m['t'] - cuts[-1] >= 1.6 and L - m['t'] >= 1.0: cuts.append(m['t'])
    out, prev = [], None
    for k, a in enumerate(cuts):
        b = cuts[k + 1] if k + 1 < len(cuts) else L
        w = np.zeros(12)
        for n in notes:
            ov = min(b, n['end'] + 0.4) - max(a, n['t'])
            if ov > 0: w[n['midi'] % 12] += ov * n.get('amp', 0.5)
        def score(i):
            T = tri[i]; held = sum(w[p] for p in T); clash = sum(w[p] for p in range(12) if p not in T and any((p - x) % 12 in (1, 11) for x in T))
            return held - 1.5 * clash + (0.15 * w.sum() if i == prev else 0) + (0.05 * w.sum() if i in (0, 3, 4) else 0)
        i = max(ok, key=score); prev = i; out.append((a, b, tri[i]))
    return out

def lead(seq, start, lo, hi):
    """voice leading: each chord's tones, the nearest to the last note, kept in [lo, hi]"""
    last, out = start, []
    for a, b, pcs in seq:
        cands = [m for m in range(lo, hi + 1) if m % 12 in pcs]
        m = min(cands, key=lambda x: abs(x - last)) if cands else last; out.append({'t': a, 'end': b, 'midi': m, 'amp': 0.55}); last = m
    return out

def parts_v2(notes, mel, L):
    tonic, mode = key_of(mel); ch = chords_for(notes, mel, L, tonic, mode)
    at = lambda t: next((c for c in ch if c[0] <= t < c[1]), ch[-1])[2]
    harmony, descant = [], []
    for m in mel:
        pcs = at(m['t'])
        below = [x for x in range(m['midi'] - 9, m['midi'] - 2) if x % 12 in pcs]
        above = [x for x in range(m['midi'] + 3, m['midi'] + 10) if x % 12 in pcs]
        if below: harmony.append({**m, 'midi': max(below)})
        if above: descant.append({**m, 'midi': min(above), 'amp': m.get('amp', 0.5) * 0.8})
    return {'tune': mel, 'harmony': harmony, 'descant': descant,
            'bass': lead([(a, b, [p[0]]) for a, b, p in ch], 43, 36, 55),
            'middle': lead([(a, b, [p[1]]) for a, b, p in ch], 64, 57, 72)}, (tonic, mode, ch)

def phrase(notes, mel, L, count, tail=1.2):
    """one heard window played by the first `count` instruments: stems, mix with reverb, lights envelopes"""
    t0 = time.time(); P, (tonic, mode, ch) = parts_v2(notes, mel, L); N = int((L + tail) * SR); fps = 10
    mix = np.zeros((N, 2), np.float32); env, stems = {}, {}
    pans = {'violin': -0.25, 'sax': 0.15, 'flute': 0.45, 'trumpet': -0.5, 'flute2': 0.6}
    for inst in JOIN[:count]:
        part = P[ROLE[inst]]
        if not part: continue
        a, _ = play(part, L + tail, inst); y = np.zeros(N, np.float32); y[:min(N, len(a))] = a[:N]
        r = np.sqrt((y[:int(L * SR)] ** 2).mean()) + 1e-9; y = y / r * 0.06 * GAIN[inst]
        th = (pans[inst] + 1) * np.pi / 4; mix[:, 0] += y * np.cos(th); mix[:, 1] += y * np.sin(th)
        stems[inst] = y
    wet = np.stack([fftconvolve(mix[:, c], IR[:, c])[:N] for c in range(2)], 1)
    out = mix * 0.82 + wet * 0.38
    tot = np.sqrt((out[:int(L * SR)] ** 2).mean()) + 1e-9
    levels = {k: round(float(20 * np.log10(np.sqrt((v[:int(L * SR)] ** 2).mean()) / tot + 1e-9)), 1) for k, v in stems.items()}
    for b, organ, inst, part, color, pan in BOARDS:
        if inst in stems:
            v = stems[inst]; e = np.array([np.sqrt((v[j * SR // fps:(j + 1) * SR // fps] ** 2).mean() + 1e-12) for j in range(int((L + tail) * fps))]); env[b] = [round(float(x), 2) for x in e / (e.max() + 1e-9)]
    names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
    chords = [names[c[2][0]] + ('m' if (c[2][1] - c[2][0]) % 12 == 3 else '') for c in ch]
    return out, {'ms': int((time.time() - t0) * 1000), 'key': names[tonic] + ' ' + mode, 'chords': chords, 'levels': levels, 'env': env, 'fps': fps, 'count': count,
                 'tracks': [{'board': b, 'organ': o, 'instrument': i, 'part': ROLE[i], 'color': c} for b, o, i, _, c, _ in BOARDS if i in stems]}

def rehearse(windows, L, box, out, delay=3.0, tail=1.2):
    """the live concert as the room would hear it: the box keeps playing; each 8 s window heard is played by the boards one
    window later (plus a head start), on a fixed timeline; a window with no music repeats the last phrase, so nothing stops"""
    import av
    c = av.open(box); r = av.AudioResampler(format='fltp', layout='mono', rate=SR); bx = []
    for f in c.decode(audio=0):
        for g in r.resample(f): bx.append(g.to_ndarray()[0])
    bx = np.concatenate(bx).astype(np.float32)
    W = len(windows); total = (W + 1) * L + delay + tail + 1; N = int(total * SR)
    room = np.zeros((N, 2), np.float32); boards = np.zeros((N, 2), np.float32)
    loop = np.tile(bx, int(np.ceil(W * L * SR / len(bx))) + 1)[:int(W * L * SR)]
    room[:len(loop)] += (loop / (np.abs(loop).max() + 1e-9) * 0.5)[:, None]
    count, quiet, last, info = 0, 0, None, []
    for k, w in enumerate(windows):
        start = int(((k + 1) * L + delay) * SR)
        if w and len(w['melody']) >= 4:
            quiet = 0; count = min(5, count + 1)
            y, meta = phrase(w['notes'], w['melody'], L, count, tail); last = y; info.append({'window': k, 'count': count, 'chords': meta['chords'], 'levels': meta['levels'], 'ms': meta['ms']})
        else:
            quiet += 1
            if quiet >= 3: count = 0; last = None
            y = last; info.append({'window': k, 'fill': y is not None})
        if y is None: continue
        fade = np.ones(len(y), np.float32); x = int(0.25 * SR); fade[:x] = np.linspace(0, 1, x)
        seg = y * fade[:, None]; e = min(N, start + len(seg)); boards[start:e] += seg[:e - start]
    sil, run, worst, first = int(0.25 * SR), 0, 0.0, None
    for i in range(0, N - sil, sil):
        lv = np.sqrt((boards[i:i + sil] ** 2).mean())
        if lv > 1e-3 and first is None: first = i
        if first is not None and i < int(W * L * SR):
            run = run + 0.25 if lv < 2e-3 else 0; worst = max(worst, run)
    mix = room + boards * 1.1; mix = mix / (np.abs(mix).max() + 1e-9) * 0.9
    sf.write(out, mix, SR, subtype='PCM_16')
    return {'seconds': round(total, 1), 'windows': info, 'longest_gap_s': worst, 'first_board_at': round((first or 0) / SR, 1)}


# ---------- the concert engine's hands: arranged lines -> instruments -> a mixed, reverberant block ----------
import io, wave, urllib.request, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import concert_engine as CE

def controls2(notes, seconds):
    """explicit notes: each held to its end (or tied into the next when legato), rests are silence; attack, release,
    optional swell, a short slide between tied notes and vibrato that grows in on long notes"""
    n = int(seconds * FR) + 1; t = np.arange(n) / FR
    midi = np.full(n, np.nan); loud = np.full(n, -90.0)
    ns = sorted([x for x in notes if x['end'] > x['t']], key=lambda x: x['t'])
    for i, m in enumerate(ns):
        nxt = ns[i + 1]['t'] if i + 1 < len(ns) else None
        tie = m.get('legato', True) and nxt is not None and nxt - m['end'] < 0.25
        a = max(0, int(round(m['t'] * FR))); e = nxt if tie else m['end']; b = min(n, int(round(e * FR)))
        if b <= a: continue
        k = np.arange(b - a) / FR; dur = (b - a) / FR
        base = -52 + 20 * float(np.clip(m.get('amp', 0.6), 0, 1))
        att = np.minimum(1, k / (0.045 if m.get('legato', True) else 0.025))
        shape = base - 16 * (1 - att) - 1.5 * np.minimum(1, k / max(0.4, dur))
        if m.get('swell'): shape = shape + 3.5 * np.sin(np.pi * np.minimum(1, k / max(0.2, dur)))
        midi[a:b] = m['midi']; loud[a:b] = np.maximum(loud[a:b], shape)
        if not tie:
            r = min(n, b + int(0.12 * FR)); L = r - b
            if L > 0: loud[b:r] = np.maximum(loud[b:r], shape[-1] - np.linspace(0, 38, L)); midi[b:r] = m['midi']
    if np.all(np.isnan(midi)): midi[:] = 60
    idx = np.where(~np.isnan(midi))[0]; midi = np.interp(np.arange(n), idx, midi[idx])        # silence keeps the nearest pitch
    step = np.round(midi); slide = np.convolve(np.pad(step, (4, 4), mode='edge'), np.ones(9) / 9, mode='valid')
    since = np.zeros(n); c = 0
    for i in range(1, n): c = 0 if abs(step[i] - step[i - 1]) > 0.5 else c + 1; since[i] = c / FR
    vib = 0.13 * np.sin(2 * np.pi * 5.3 * t) * np.clip((since - 0.25) / 0.5, 0, 1)
    f0 = 440 * 2 ** ((slide + vib - 69) / 12)
    loud = np.convolve(np.pad(loud, (3, 3), mode='edge'), np.ones(7) / 7, mode='valid')
    return f0.astype(np.float32), loud.astype(np.float32)

def synth_lead(notes, seconds):
    """'synth': an analog-style lead made in code (two detuned saws, a soft low-pass that opens with each note, vibrato, ADSR)"""
    y = np.zeros(int((seconds + 0.5) * SR), np.float32)
    for n in notes:
        a = int(n['t'] * SR); e = int(min(n.get('end', n['t'] + 0.4), seconds) * SR)
        if e <= a: continue
        L = e - a + int(0.35 * SR); t = np.arange(L) / SR; f = 440 * 2 ** ((n['midi'] - 69) / 12) * (1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / 0.4))
        ph1 = np.cumsum(f) / SR; ph2 = np.cumsum(f * 1.006) / SR
        x = (2 * (ph1 % 1) - 1) + (2 * (ph2 % 1) - 1)
        from scipy.signal import lfilter                                                  # two low-passes: a bright attack fading into a soft body
        dark = lfilter([0.08], [1, -0.92], x); bright = lfilter([0.3], [1, -0.7], x); k = np.exp(-t / 0.3)
        out = (dark * (1 - k) + bright * k).astype(np.float32)
        dur = (e - a) / SR; env = np.minimum(1, t / 0.02) * np.where(t < dur, 0.8 + 0.2 * np.exp(-t / 0.2), 0.8 * np.exp(-(t - dur) / 0.12))
        sig = out * env * n.get('amp', 0.6)
        if a < 0: sig = sig[-a:]; a = 0                      # a note that started before this block
        m = min(len(sig), len(y) - a)
        if m > 0: y[a:a + m] += sig[:m]
    return y

TINE = [(1, 1, 1.7), (2.0, 0.22, 0.6), (5.4, 0.1, 0.16), (8.9, 0.04, 0.07)]     # the music box tine of the waltz demo (tools/choir-synth.mjs)
def musicbox(notes, seconds):
    y = np.zeros(int((seconds + 0.5) * SR), np.float32); L = int(2.4 * SR); t = np.arange(L) / SR
    for n in notes:
        f = 440 * 2 ** ((n['midi'] - 69) / 12); a = int(n['t'] * SR)
        sig = sum(am * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d) for r, am, d in TINE if f * r < SR / 2) * np.minimum(1, t / 0.003) * (0.4 + 0.6 * n.get('amp', 0.6))
        if a < 0: sig = sig[-a:]; a = 0
        m = min(len(sig), len(y) - a)
        if m > 0: y[a:a + m] += sig[:m].astype(np.float32)
    return y

VOWELS = {'hum': [(300, 1, 90), (870, 0.35, 120), (2250, 0.08, 200)], 'oo': [(330, 1, 80), (620, 0.45, 100), (2400, 0.05, 200)]}   # the demo's choir vowels
def voice(notes, seconds, vowel):
    """the waltz demo's humming / 'oo' voices: a soft buzz with vibrato through three vowel resonances"""
    from scipy.signal import lfilter
    y = np.zeros(int((seconds + 0.5) * SR), np.float32)
    for n in notes:
        a = int(n['t'] * SR); dur = max(0.15, min(n.get('end', n['t'] + 0.5), seconds) - n['t']); L = int((dur + 0.3) * SR); t = np.arange(L) / SR
        f = 440 * 2 ** ((n['midi'] - 69) / 12) * (1 + 0.005 * np.sin(2 * np.pi * 5 * t) * np.minimum(1, t / 0.5))
        ph = np.cumsum(f) / SR; src = (2 * (ph % 1) - 1) * 0.5
        out = np.zeros(L)
        for fc, am, bw in VOWELS[vowel]:
            r = np.exp(-np.pi * bw / SR); w = 2 * np.pi * fc / SR
            out += am * lfilter([1 - r], [1, -2 * r * np.cos(w), r * r], src)
        env = np.minimum(1, t / 0.12) * np.where(t < dur, 1.0, np.exp(-(t - dur) / 0.12))
        sig = (out * env * n.get('amp', 0.6)).astype(np.float32)
        if a < 0: sig = sig[-a:]; a = 0
        m = min(len(sig), len(y) - a)
        if m > 0: y[a:a + m] += sig[:m]
    return y

HAUNT_VOW = [(700, 1, 110), (1220, 0.6, 130), (2600, 0.2, 220), (300, 0.7, 90), (870, 0.25, 120)]   # the waltz video's choir: 'ah' with a hum underneath
def haunt(notes, seconds):
    """the waltz presentation video's haunting voice (tools/choir-synth.mjs choir): additive harmonics shaped by vowel resonances,
    gliding from note to note, slow swells, vibrato, a detuned twin and a little breath"""
    from scipy.signal import lfilter
    N = int((seconds + 1.0) * SR); tgt = np.full(N, np.nan); gate = np.zeros(N)
    for n in sorted(notes, key=lambda n: n['t']):
        a = max(0, int(n['t'] * SR)); e = min(N, int(min(n.get('end', n['t'] + 0.5), seconds) * SR))
        if e > a: tgt[a:e] = n['midi']; gate[a:e] = n.get('amp', 0.6)
    ok = ~np.isnan(tgt)
    if not ok.any(): return np.zeros(N, np.float32)
    idx = np.where(ok, np.arange(N), 0); np.maximum.accumulate(idx, out=idx); tgt = tgt[idx]; tgt[:np.argmax(ok)] = tgt[np.argmax(ok)]
    k = 1 - np.exp(-1 / (0.07 * SR)); m = lfilter([k], [1, -(1 - k)], tgt, zi=[tgt[0] * (1 - k)])[0]          # glide
    ka = 1 - np.exp(-1 / (0.22 * SR)); env = lfilter([ka], [1, -(1 - ka)], gate)                              # slow swell / fade
    t = np.arange(N) / SR; y = np.zeros(N)
    for det, w in ((1.0, 1.0), (2 ** (7 / 1200), 0.55)):
        f = 440 * 2 ** ((m - 69) / 12) * det * (1 + 0.006 * np.sin(2 * np.pi * (4.8 + det) * t)); ph = 2 * np.pi * np.cumsum(f) / SR
        amps = []; 
        for h in range(1, 17):
            g = 0.04 + sum(wv / (1 + ((h * f - Fq) / bw) ** 2) for Fq, wv, bw in HAUNT_VOW); amps.append(np.where(h * f < 7000, g / h, 0))
        A = np.array(amps); A /= np.sqrt((A ** 2).sum(0)) + 1e-9
        y += w * sum(A[h - 1] * np.sin(h * ph) for h in range(1, 17))
    br = lfilter([0.05], [1, -0.95], np.random.default_rng(3).standard_normal(N)) * 0.6
    return ((y + br) * env).astype(np.float32)

def ghostbrass(notes, seconds):
    """the owner's trumpets, haunted: the real trumpet model, then a slow drifting twin (chorus), a darker tone and echoes
    trailing behind it, like brass played by machines in an empty hall"""
    from scipy.signal import lfilter
    y = play2(notes, seconds, 'trumpet').astype(np.float64); N = len(y); t = np.arange(N) / SR
    d = (0.018 + 0.006 * np.sin(2 * np.pi * 0.31 * t)) * SR; twin = np.interp(np.arange(N) - d, np.arange(N), y, left=0)
    x = 0.8 * y + 0.55 * twin
    x = 0.6 * x + 0.4 * lfilter([0.25], [1, -0.75], x)                                   # take the edge off
    out = x.copy()
    for k, g in ((1, 0.38), (2, 0.2), (3, 0.1)):                                          # echoes 0.37 s apart
        s = int(0.37 * k * SR); out[s:] += g * lfilter([0.5], [1, -0.5], x)[:N - s]
    return (out * (1 + 0.12 * np.sin(2 * np.pi * 0.5 * t))).astype(np.float32)        # a slow, uneasy breathing

def play2(notes, seconds, instrument):
    if instrument == 'ghostbrass': return ghostbrass(notes, seconds)
    if instrument == 'haunt': return haunt(notes, seconds)
    if instrument == 'synth': return synth_lead(notes, seconds)
    if instrument == 'musicbox': return musicbox(notes, seconds)
    if instrument in VOWELS: return voice(notes, seconds, instrument)
    f0, ld = controls2(notes, seconds)
    return synth({'f0_hz': f0[None, :], 'loudness_db': ld[None, :], 'f0_confidence': np.ones_like(f0)[None, :]}, instrument)

CAL = {}
def calibrate():
    for inst, m in (('violin', 72), ('flute', 79), ('flute2', 74), ('trumpet', 67), ('sax', 50), ('synth', 72), ('musicbox', 79), ('hum', 60), ('oo', 64), ('haunt', 67), ('ghostbrass', 67)):
        if inst in MODELS or inst in ('synth', 'musicbox', 'hum', 'oo', 'haunt', 'ghostbrass'):
            y = play2([{'t': 0.1, 'end': 2.4, 'midi': m, 'amp': 0.6, 'legato': False}], 2.6, inst)
            CAL[inst] = 0.05 / (np.sqrt((y[int(0.3 * SR):int(2.3 * SR)] ** 2).mean()) + 1e-9)

HALLS = {'classical': IR}          # classical keeps today's hall; the other styles' halls are built on first use (concert_engine.GENRES: club, bright room, huge, big)
def hall(genre):
    if genre not in HALLS: sec, rt, sm = CE.GENRES[genre]['hall']; HALLS[genre] = CE.make_ir(sec, rt, sm, np.random.default_rng(7))
    return HALLS[genre]

FLOOR_DB = -10.0      # every playing role sits within this many dB of the mix (task 19: no role may be inaudible); perc is exempt (sparse hits)
FLOOR_MAX = 24.0      # at most this much boost (dB), so a role that barely sounds is not turned into noise

def render_block(lines, seconds, tail=1.8, fade_out=False, reverb=0.42, genre='classical'):
    N = int((seconds + tail) * SR); S = int(seconds * SR); parts = []; ir = hall(genre)
    for role, ls in lines.items():
        inst, board, color, pan, gain = CE.ROLES[role]; inst = CE.role_instrument(role, genre)
        if role == 'perc':                                  # percussion: synthesized in code, centre, straight into the mix (and the hall)
            parts.append((role, CE.perc_track([h for ln in ls for h in ln], N) * gain, 0.0)); continue
        for j, ln in enumerate(ls):
            if not ln: continue
            y = play2(ln, seconds + tail, inst)[:N]; y = np.pad(y, (0, N - len(y))) * CAL.get(inst, 1.0) * gain
            parts.append((role, y, max(-1, min(1, pan + (j - (len(ls) - 1) / 2) * 0.5))))      # a section spreads across the stage
    def mixdown(g):
        mix = np.zeros((N, 2), np.float32); stems = {}
        for role, y, pj in parts:
            y = y * g.get(role, 1.0); th = (pj + 1) * np.pi / 4; mix[:, 0] += y * np.cos(th); mix[:, 1] += y * np.sin(th); stems[role] = stems.get(role, 0) + y
        wet = np.stack([fftconvolve(mix[:, c], ir[:, c])[:N] for c in range(2)], 1)
        return mix * 0.85 + wet * reverb, stems
    rms = lambda x: float(np.sqrt((x[:S] ** 2).mean())) + 1e-9
    g = {}; out, stems = mixdown(g)
    for _ in range(2):          # lift the roles that sit under the floor (the DDSP voices differ a lot in loudness and in how long their notes are); the mix grows, so look twice
        tot = rms(out); low = {r: 20 * np.log10(rms(y) / tot) for r, y in stems.items() if r != 'perc'}
        up = {r: min(FLOOR_MAX, FLOOR_DB + 1.0 - l) for r, l in low.items() if -45 < l < FLOOR_DB}
        if not up: break
        for r, d in up.items(): g[r] = g.get(r, 1.0) * 10 ** (d / 20)
        out, stems = mixdown(g)
    if fade_out: f = np.ones(N, np.float32); k = int(2.5 * SR); f[-k:] = np.linspace(1, 0, k) ** 2; out *= f[:, None]
    out = np.tanh(out * 1.6) / 1.6                                              # a gentle limiter, never clips
    fps = 10; nfr = int((seconds + tail) * fps); env = {}
    tot = np.sqrt((out[:int(seconds * SR)] ** 2).mean()) + 1e-9; levels = {}
    for role, y in stems.items():
        b = CE.ROLES[role][1]; e = np.array([np.sqrt((y[j * SR // fps:(j + 1) * SR // fps] ** 2).mean() + 1e-12) for j in range(nfr)])
        e = np.clip(e / 0.06, 0, 1); env[b] = [round(float(v), 2) for v in (np.maximum(e, env[b]) if b in env else e)]; levels[role] = round(float(20 * np.log10(np.sqrt((y[:int(seconds * SR)] ** 2).mean()) / tot + 1e-9)), 1)
    tracks = [{'board': CE.ROLES[r][1], 'role': r, 'instrument': CE.ROLES[r][0], 'color': CE.ROLES[r][2]} for r in lines]
    return out.astype(np.float32), {'env': env, 'fps': fps, 'tracks': tracks, 'levels': levels, 'seconds': round(seconds + tail, 2)}

NOTES_URL = os.environ.get('NOTES_WORKER', 'http://127.0.0.1:8196')
LAB = os.path.join(ROOT, 'data/ears/lab')
def detect(pcm):
    fd, path = tempfile.mkstemp(suffix='.wav', dir=LAB); os.close(fd)
    try:
        sf.write(path, pcm, SR, subtype='PCM_16')
        r = json.loads(urllib.request.urlopen(urllib.request.Request(NOTES_URL + '/notes', data=json.dumps({'path': path}).encode(), method='POST'), timeout=30).read())
        return r.get('notes', [])
    finally:
        try: os.remove(path)
        except OSError: pass

def load16(path):
    import av
    c = av.open(path); r = av.AudioResampler(format='fltp', layout='mono', rate=SR); o = []
    for f in c.decode(audio=0):
        for g in r.resample(f): o.append(g.to_ndarray()[0])
    return np.concatenate(o).astype(np.float32)

def write_block(path, audio): sf.write(path, audio, SR, subtype='PCM_16')
SESSIONS = os.path.join(ROOT, 'data/ears/sessions')     # each engine's session log (R14): engine-<start>.jsonl, one JSON event per line
def make_engine(live=True, prefix='engine', feel=None):
    stamp = time.strftime('%Y%m%d-%H%M%S') + ('' if live else '-rehearse')
    return CE.Engine(detect, render_block, write_block, lambda i: os.path.join(LAB, f'{prefix}-{i % 40}.wav'), live=live, feel=feel, session_path=os.path.join(SESSIONS, f'engine-{stamp}.jsonl'))
ENGINE = None
STREAMS = {}; STREAM_LOCK = threading.Lock()   # streamed rehearsals by id (the last 4 are kept)

def start_stream(b):
    """a rehearsal in a thread that writes its 4 s pieces as they become final; see CE.rehearse"""
    import uuid
    rid = uuid.uuid4().hex[:10]; st = {'pieces': [], 'info': [], 'done': False}
    with STREAM_LOCK:
        STREAMS[rid] = st
        for old in list(STREAMS)[:-4]:
            for pth in STREAMS.pop(old)['pieces']:
                try: os.remove(os.path.join(LAB, pth))
                except OSError: pass
    def run():
        try:
            t0 = time.time()
            def on_piece(n, path, info=None):
                with STREAM_LOCK: st['pieces'].append(os.path.basename(path)); st['info'].append(info or {})
            def mk():
                e = make_engine(live=False, prefix='rehearse'); st['engine'] = e; return e      # the debug view reads this rehearsal's engine
            r = CE.rehearse(mk, b['box'], b['out'], lambda p, a, r=SR: sf.write(p, a, r, subtype='PCM_16'), load16,
                            lambda x: detect(x), seconds=float(b.get('seconds', 80)), rundown=bool(b.get('rundown', True)), feel=b.get('feel'), no_loop=bool(b.get('no_loop', False)),
                            piece_path=lambda n: os.path.join(LAB, f'rehearse-{rid}-{n}.wav'), on_piece=on_piece)
            r['ms'] = int((time.time() - t0) * 1000)
            with STREAM_LOCK: st['report'] = r; st['full'] = os.path.basename(b['out']); st['done'] = True
        except Exception as e:
            import traceback; traceback.print_exc()
            with STREAM_LOCK: st['error'] = f'{type(e).__name__}: {e}'; st['done'] = True
    threading.Thread(target=run, daemon=True).start()
    return rid

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        try:
            raw = self.rfile.read(int(self.headers.get('content-length', 0)))
            if self.path.startswith('/engine/'): return self.engine_post(raw)
            b = json.loads(raw or b'{}')
            if self.path == '/rehearse':
                r = rehearse(b['windows'], float(b['L']), b['box'], b['out']); o = json.dumps(r).encode(); self.send_response(200)
                self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o); return
            if self.path == '/phrase':
                y, meta = phrase(b['notes'], b['melody'], float(b['seconds']), int(b['count']))
                sf.write(b['out'], y / (np.abs(y).max() + 1e-9) * 0.9, SR, subtype='PCM_16'); o = json.dumps(meta).encode(); self.send_response(200)
                self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o); return
            if self.path == '/segment':
                r = segment(b['melody'], b['seconds'], int(b['count']), b['out']); o = json.dumps(r).encode(); self.send_response(200)
                self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o); return
            if self.path == '/concert':
                r = concert(b['melody'], b['seconds'], b['original'], b['out']); o = json.dumps(r).encode(); self.send_response(200)
                self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o); return
            t0 = time.time(); audio, shift = play(b['melody'], float(b['seconds'])); ms = int((time.time() - t0) * 1000)
            audio = audio / (np.abs(audio).max() + 1e-9) * 0.85
            sf.write(b['out'], audio, SR, subtype='PCM_16')
            r = {'ms': ms, 'seconds': round(len(audio) / SR, 2), 'notes': len(b['melody']), 'octaveShift': shift}; self.send_response(200)
        except Exception as e:
            r = {'error': f'{type(e).__name__}: {e}'}; self.send_response(500)
        o = json.dumps(r).encode(); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o)
    def send_json(self, code, r):
        o = json.dumps(r).encode(); self.send_response(code); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o)
    def engine_post(self, raw):
        global ENGINE
        from urllib.parse import urlparse, parse_qs
        u = urlparse(self.path); q = parse_qs(u.query); op = u.path[len('/engine/'):]
        try:
            if op == 'start': ENGINE = make_engine(live=True, feel=(json.loads(raw or b'{}') or {}).get('feel')); return self.send_json(200, ENGINE.status())
            if ENGINE is None: ENGINE = make_engine(live=True)
            if op == 'feed':
                x, sr = sf.read(io.BytesIO(raw), dtype='float32')
                if x.ndim > 1: x = x.mean(1)
                if sr != SR: import librosa; x = librosa.resample(x, orig_sr=sr, target_sr=SR)
                return self.send_json(200, ENGINE.feed(x, float(q.get('t', ['0'])[0])))
            if op == 'set': return self.send_json(200, ENGINE.set(json.loads(raw or b'{}')))
            if op == 'rehearse' and json.loads(raw or b'{}').get('stream'): return self.send_json(200, {'id': start_stream(json.loads(raw))})
            if op == 'rehearse':
                b = json.loads(raw or b'{}'); t0 = time.time()
                r = CE.rehearse(lambda: make_engine(live=False, prefix='rehearse'), b['box'], b['out'], lambda p, a, r=SR: sf.write(p, a, r, subtype='PCM_16'), load16,
                                lambda x: detect(x), seconds=float(b.get('seconds', 80)), rundown=bool(b.get('rundown', True)), feel=b.get('feel'), no_loop=bool(b.get('no_loop', False)))
                r['ms'] = int((time.time() - t0) * 1000); return self.send_json(200, r)
            return self.send_json(404, {'error': 'unknown op'})
        except Exception as e:
            import traceback; traceback.print_exc(); return self.send_json(500, {'error': f'{type(e).__name__}: {e}'})
    def do_GET(self):
        global ENGINE
        if self.path.startswith('/engine/'):
            from urllib.parse import urlparse, parse_qs
            u = urlparse(self.path); q = parse_qs(u.query); op = u.path[len('/engine/'):]
            if op == 'debug':       # what the engine and each board are doing; ?id= a streamed rehearsal's engine, else the live one; never starts an engine
                st = STREAMS.get((q.get('id') or [''])[0]) if q.get('id') else None; eng = (st or {}).get('engine') if q.get('id') else ENGINE
                if eng is None: return self.send_json(200, {'engine': None, 'events': [], 'seq': 0, 'boards': {}})
                return self.send_json(200, eng.debug(int(q.get('after', ['0'])[0])))
            if op == 'heard':       # the last N s the live engine was fed, as a WAV in data/ears/sessions, and its notes per 5 s; never starts an engine
                if ENGINE is None: return self.send_json(200, {'path': None, 'seconds': 0.0, 'notes_per_5s': [], 'notes': 0})
                return self.send_json(200, ENGINE.heard(float(q.get('seconds', ['30'])[0]), SESSIONS))
            if ENGINE is None: ENGINE = make_engine(live=True)
            if op == 'status': return self.send_json(200, ENGINE.status())
            if op == 'rehearse-status':
                st = STREAMS.get((q.get('id') or [''])[0])
                if st is None: return self.send_json(404, {'error': 'unknown rehearsal'})
                with STREAM_LOCK: return self.send_json(200, {'pieces': list(st['pieces']), 'lamps': list(st['info']), 'piece_seconds': 4, 'done': st['done'], **{k: st[k] for k in ('report', 'full', 'error') if k in st}})
            if op == 'blocks': return self.send_json(200, ENGINE.blocks_after(int(q.get('after', ['0'])[0])))
            return self.send_json(404, {'error': 'unknown op'})
        o = b'{"ok":true}'; self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o)

if __name__ == '__main__':
    play([{'t': 0, 'end': 0.5, 'midi': 69, 'amp': 0.5}], 1.0)   # warm up (first call builds the graph)
    calibrate(); print('levels calibrated', {k: round(v, 2) for k, v in CAL.items()}, flush=True)
    print('violin-worker ready on 127.0.0.1:8198', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8198), H).serve_forever()
