# notes-worker: the boards' musical ears. Spotify basic-pitch (a model trained to turn recorded music into notes), ONNX, local.
#   POST /notes {"path": "/.../clip.wav"} -> {"notes": [{"t": start_s, "end": end_s, "midi": 74, "amp": 0.6}, ...]}
# Run: systemd-run --user --unit=notes-worker -p MemoryMax=3G ~/venvs/bpitch/bin/python -u tools/notes-worker.py   (127.0.0.1:8196)
import json, logging, os, threading, warnings
warnings.filterwarnings('ignore'); logging.disable(logging.WARNING)
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from basic_pitch.inference import predict, Model
from basic_pitch import ICASSP_2022_MODEL_PATH

MODEL = Model(ICASSP_2022_MODEL_PATH)
LOCK = threading.Lock()
ONSET, FRAME, MINLEN = float(os.environ.get('NOTES_ONSET', '0.5')), float(os.environ.get('NOTES_FRAME', '0.3')), float(os.environ.get('NOTES_MINLEN', '58'))

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
            with LOCK:
                _, _, ev = predict(body['path'], MODEL, onset_threshold=ONSET, frame_threshold=FRAME, minimum_note_length=MINLEN)
            notes = sorted(({'t': round(float(s), 3), 'end': round(float(e), 3), 'midi': int(p), 'amp': round(float(a), 3)} for s, e, p, a, _ in ev), key=lambda n: n['t'])
            b = json.dumps({'notes': notes}).encode(); self.send_response(200)
        except Exception as e:
            b = json.dumps({'error': str(e)}).encode(); self.send_response(500)
        self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        b = b'{"ok":true}'; self.send_response(200); self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(b)

if __name__ == '__main__':
    print('notes-worker ready on 127.0.0.1:8196', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8196), H).serve_forever()
