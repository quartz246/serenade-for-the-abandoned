# 1-bit audio for a Galileo's serial jack: a waveform -> sigma-delta bitstream packed into UART frames
# (start bit 0, 8 data bits LSB first, stop bit 1). Played with: cat file > /dev/ttyS1 at the same baud.
#   python3 tools/uart-audio.py OUT.bin [baud]      (writes an original 8-bar A-minor music-box waltz)
import sys, numpy as np
out = sys.argv[1]; BAUD = int(sys.argv[2]) if len(sys.argv) > 2 else 115200
LOUD = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0   # >1: compress so notes ring louder (tanh drive)
SR = BAUD  # one sample per bit
def hz(n): return 440.0 * 2 ** ((n - 69) / 12)
N = dict(E2=40, A2=45, C3=48, D3=50, E3=52, E4=64, Gs4=68, A4=69, B4=71, C5=72, D5=74, E5=76, F5=77, G5=79, A5=81)
_ = None
# 8 bars of 3/4 in eighth notes (6 per bar); _ = hold
MEL = ['A4',_,'C5','E5',_,'A5',  'G5',_,'E5','C5',_,'E5',  'F5',_,'D5','B4',_,'D5',  'E5',_,_,_,_,_,
       'A4','C5','E5','A5','G5','E5',  'F5','E5','D5','C5','B4','A4',  'B4',_,'Gs4','E4',_,'Gs4',  'A4',_,_,_,_,_]
BASS = ['A2', 'C3', 'D3', 'E3', 'A2', 'D3', 'E2', 'A2']
STEP = 0.30
total = len(MEL) * STEP + 1.5
t = np.arange(int(total * SR)) / SR
y = np.zeros_like(t)
def bell(start, note, amp, decay):
    i0 = int(start * SR); n = int(min(2.2, total - start) * SR); tt = np.arange(n) / SR; f = hz(N[note])
    env = np.exp(-tt * decay) * np.minimum(1, tt / 0.004)
    y[i0:i0 + n] += amp * env * (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(2 * np.pi * 2 * f * tt) + 0.12 * np.sin(2 * np.pi * 3.01 * f * tt))
for i, n in enumerate(MEL):
    if n: bell(i * STEP, n, 0.55, 3.2 / max(1.0, LOUD ** 0.5))
for b, n in enumerate(BASS):
    bell(b * 6 * STEP, n, 0.45, 2.0)
y /= np.max(np.abs(y))
if LOUD > 1: y = np.tanh(LOUD * y) / np.tanh(LOUD)
y *= 0.9
# second-order sigma-delta to bits, honouring the fixed start (0) and stop (1) bit of every 10-bit frame
L = len(y) - len(y) % 10
bits = np.empty(L, dtype=np.uint8)
e1 = e2 = 0.0
yv = y[:L].tolist()
for i in range(L):
    pos = i % 10
    v = yv[i]
    u = v - (e1 * 2 - e2)                 # noise shaping
    if pos == 0: q = -1.0
    elif pos == 9: q = 1.0
    else: q = 1.0 if u >= 0 else -1.0
    err = q - u
    e2 = e1; e1 = err
    bits[i] = 1 if q > 0 else 0
frames = bits.reshape(-1, 10)[:, 1:9]
data = (frames * (1 << np.arange(8))).sum(axis=1).astype(np.uint8)
open(out, 'wb').write(data.tobytes())
print(f'{out}: {len(data)} bytes, {len(data) * 10 / BAUD:.1f} s at {BAUD} baud')
