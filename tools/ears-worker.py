# The ears worker: what the phone's mic heard, as words and as notes. Local only (127.0.0.1:8194), runs on the RTX 3060.
#   POST /hear {"path": "/.../clip.wav"}  ->  {rms, speech: {text, noSpeech} | null, music: {notes: [{t, midi, amp}], tonal}}
# Speech: faster-whisper small.en. Notes: spectral-flux onsets, then the strongest partial just after each onset.
# Run: systemd-run --user --unit=ears-worker -p MemoryMax=4G ~/venvs/ears/bin/python tools/ears-worker.py
import json, sys, wave, os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import numpy as np

SR = 16000
MODEL = None
LOCK = threading.Lock()

def model():
    global MODEL
    if MODEL is None:
        from faster_whisper import WhisperModel
        MODEL = WhisperModel(os.environ.get('EARS_MODEL', 'small.en'), device='cuda', device_index=int(os.environ.get('EARS_GPU', '1')), compute_type='int8_float16')
    return MODEL

def load(path):
    w = wave.open(path)
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    return x

def notes(x):
    """Onsets by spectral flux; pitch = strongest peak 250-4200 Hz in the 100 ms after each onset."""
    n, hop = 1024, 256
    if len(x) < n * 2: return [], 0.0
    win = np.hanning(n)
    frames = np.lib.stride_tricks.sliding_window_view(x, n)[::hop] * win
    S = np.abs(np.fft.rfft(frames, axis=1))
    fr = np.fft.rfftfreq(n, 1 / SR)
    band = (fr > 250) & (fr < 4200)
    Sb = np.log1p(S[:, band] * 20)
    flux = np.maximum(0, np.diff(Sb, axis=0)).sum(axis=1)
    flux = np.concatenate([[0], flux])
    if flux.max() <= 0: return [], 0.0
    thr = np.median(flux) + 2.5 * (np.median(np.abs(flux - np.median(flux))) + 1e-9)
    thr = max(thr, 0.08 * flux.max())
    on = [i for i in range(1, len(flux) - 1) if flux[i] > thr and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]]
    keep, last = [], -99
    for i in on:                                   # at most one onset per 70 ms
        if i - last >= 4: keep.append(i); last = i
    out = []
    big = 8192
    for i in keep:
        a = i * hop; seg = x[a:a + 1600]
        if len(seg) < 800 or float(np.sqrt((seg ** 2).mean())) < float(os.environ.get('EARS_NOTE_RMS', '0.003')): continue   # too quiet to be a note
        spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), big))
        f2 = np.fft.rfftfreq(big, 1 / SR)
        m = (f2 > 250) & (f2 < 4200)
        k = np.argmax(spec[m]); f = f2[m][k]; amp = float(spec[m][k])
        # prefer the fundamental if a peak sits near f/2 with >= 40% of the amplitude
        h = (f2 > f / 2 * 0.97) & (f2 < f / 2 * 1.03) & (f2 > 250)
        if h.any() and spec[h].max() > 0.4 * amp: f = f2[h][np.argmax(spec[h])]
        midi = int(round(69 + 12 * np.log2(f / 440)))
        out.append({'t': round(a / SR, 3), 'midi': midi, 'amp': round(amp, 2)})
    # tonal: how peaky the spectrum is (music box ~ high, speech/noise ~ low)
    peak = S[:, band].max(axis=1) / (S[:, band].mean(axis=1) + 1e-9)
    return out, float(np.median(peak))

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
            x = load(body['path'])
            rms = float(np.sqrt((x ** 2).mean())) if len(x) else 0.0
            ns, tonal = notes(x)
            speech = None
            if rms > float(body.get('speechRms', 0.004)) and body.get('speech', True):
                with LOCK:
                    segs, info = model().transcribe(x, language='en', beam_size=1, vad_filter=True, condition_on_previous_text=False)
                    segs = list(segs)
                text = ' '.join(s.text.strip() for s in segs).strip()
                nsp = min([s.no_speech_prob for s in segs], default=1.0)
                speech = {'text': text, 'noSpeech': round(nsp, 3)}
            out = {'rms': round(rms, 4), 'speech': speech, 'music': {'notes': ns, 'tonal': round(tonal, 2)}}
            b = json.dumps(out).encode(); self.send_response(200)
        except Exception as e:
            b = json.dumps({'error': str(e)}).encode(); self.send_response(500)
        self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        b = b'{"ok":true}'; self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b)

if __name__ == '__main__':
    model()                                         # load (and download once) before taking requests
    print('ears-worker ready on 127.0.0.1:8194', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8194), H).serve_forever()
