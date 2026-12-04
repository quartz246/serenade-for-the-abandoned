# play-along.py — the boards answer the music box: MusicGen-Melody follows the box's recorded melody, one part per board voice.
#   python tools/play-along.py <recording (m4a/wav/...)> <voices.json> <out dir> [seconds]
# voices.json: {"heart": "low warm cello pulse...", ...}  (written by Kiro). Runs on the GPU (EARS_GPU / PLAY_GPU, default 1 = RTX 3060).
import sys, os, json, time
import numpy as np, av, torch, soundfile as sf
from transformers import AutoProcessor, MusicgenMelodyForConditionalGeneration

SR = 32000
def load(path):
    c = av.open(path); r = av.AudioResampler(format='flt', layout='mono', rate=SR); out = []
    for f in c.decode(audio=0):
        for g in r.resample(f): out.append(g.to_ndarray().reshape(-1))
    for g in r.resample(None): out.append(g.to_ndarray().reshape(-1))
    return np.concatenate(out).astype(np.float32)

src, voices, outdir = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3]
secs = float(sys.argv[4]) if len(sys.argv) > 4 else 15
os.makedirs(outdir, exist_ok=True)
x = load(src); print(f'recording: {len(x) / SR:.1f} s', flush=True)
sf.write(os.path.join(outdir, 'box.wav'), x, SR)
dev = f"cuda:{os.environ.get('PLAY_GPU', '1')}"
t0 = time.time()
proc = AutoProcessor.from_pretrained('facebook/musicgen-melody')
model = MusicgenMelodyForConditionalGeneration.from_pretrained('facebook/musicgen-melody', torch_dtype=torch.float16).to(dev)
print(f'model loaded in {time.time() - t0:.0f} s', flush=True)
names = list(voices)
inp = proc(audio=[x] * len(names), sampling_rate=SR, text=[voices[n] for n in names], padding=True, return_tensors='pt').to(dev)
inp = {k: (v.half() if v.dtype == torch.float32 else v) for k, v in inp.items()}
t0 = time.time()
with torch.no_grad():
    audio = model.generate(**inp, do_sample=True, guidance_scale=3.0, max_new_tokens=int(secs * 50))
print(f'{len(names)} parts x {secs:.0f} s generated in {time.time() - t0:.0f} s', flush=True)
rate = model.config.audio_encoder.sampling_rate
for i, n in enumerate(names):
    sf.write(os.path.join(outdir, f'{n}.wav'), audio[i, 0].float().cpu().numpy(), rate)
print('wrote', ', '.join(f'{n}.wav' for n in names), flush=True)
