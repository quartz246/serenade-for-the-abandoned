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
CK = os.path.join(ROOT, 'data/models/solo_violin')
SR, FR = 16000, 250                         # the model's audio rate and control frames per second
gin.clear_config()
with gin.unlock_config():
    gin.parse_config_file(os.path.join(CK, 'operative_config-0.gin'), skip_unknown=True)
    gin.bind_parameter('F0LoudnessPreprocessor.compute_loudness', False)   # we give the loudness line ourselves
STATS = pickle.load(open(os.path.join(CK, 'dataset_statistics.pkl'), 'rb'))
MODEL = ddsp.training.models.Autoencoder()
MODEL.restore(os.path.join(CK, 'ckpt-40000'))
LOCK = threading.Lock()

def controls(melody, seconds):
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
        db = -44 + 8 * min(1.0, m.get('amp', 0.5) / 0.7)               # stronger notes, a firmer bow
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

def play(melody, seconds):
    f0, ld = controls(melody, seconds)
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

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        try:
            b = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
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
