# Hiss-free voice for the Galileo serial jack: pure square-wave notes (no sigma-delta noise).
# Each note is a square wave whose pulse narrows over the note (sounds like a fade); a short gap separates notes.
#   python3 tools/uart-square.py OUT.bin [baud]
import sys, numpy as np
out = sys.argv[1]; BAUD = int(sys.argv[2]) if len(sys.argv) > 2 else 115200
def hz(n): return 440.0 * 2 ** ((n - 69) / 12)
N = dict(E4=64, Gs4=68, A4=69, B4=71, C5=72, D5=74, E5=76, F5=77, G5=79, A5=81)
_ = None
MEL = ['A4',_,'C5','E5',_,'A5',  'G5',_,'E5','C5',_,'E5',  'F5',_,'D5','B4',_,'D5',  'E5',_,_,_,_,_,
       'A4','C5','E5','A5','G5','E5',  'F5','E5','D5','C5','B4','A4',  'B4',_,'Gs4','E4',_,'Gs4',  'A4',_,_,_,_,_]
STEP, GAP = 0.30, 0.025
notes = []  # (start, dur, note)
for i, n in enumerate(MEL):
    if n:
        j = i + 1
        while j < len(MEL) and MEL[j] is None: j += 1
        notes.append((i * STEP, (j - i) * STEP, n))
total = len(MEL) * STEP + 0.5
nb = int(total * BAUD); nb -= nb % 10
bits = np.ones(nb, dtype=np.uint8)               # idle = 1
for st, du, n in notes:
    i0 = int(st * BAUD); i1 = min(nb, int((st + du - GAP) * BAUD)); f = hz(N[n])
    k = np.arange(i1 - i0); t = k / BAUD
    phase = (t * f) % 1.0
    duty = 0.5 - 0.42 * np.minimum(1, t / max(du, 0.3))   # 50 % -> 8 % pulse over the note
    bits[i0:i1] = (phase < duty).astype(np.uint8)
fr = bits.reshape(-1, 10)
data = (fr[:, 1:9] * (1 << np.arange(8))).sum(axis=1).astype(np.uint8)   # start/stop bits are the UART's
open(out, 'wb').write(data.tobytes())
print(f'{out}: {len(data)} bytes, {len(data) * 10 / BAUD:.1f} s at {BAUD} baud, {len(notes)} notes')
