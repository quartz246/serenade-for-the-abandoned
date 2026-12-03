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
    # the model plays 4 s windows (1000 frames); windows overlap by 0.5 s and are crossfaded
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
    audio = (total / np.maximum(wsum, 1e-3))[:F * spf]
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

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        try:
            b = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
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
    def do_GET(self):
        o = b'{"ok":true}'; self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(o)

if __name__ == '__main__':
    play([{'t': 0, 'end': 0.5, 'midi': 69, 'amp': 0.5}], 1.0)   # warm up (first call builds the graph)
    print('violin-worker ready on 127.0.0.1:8198', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8198), H).serve_forever()
