"""Task 15 measurement: the same seed with two feels (from the concert-feel agent) through the tune lab, source "box", rundown false.
Compares the first 30 s of the full rehearsal files: loudness (dB RMS), spectral centroid (Hz), onset density (per s); then two
rehearsals of one feel without a seed. Streamed, as the page plays it (a plain rehearsal scales the whole file by its later peak). Run: ~/venvs/musicgen/bin/python tools/measure_feel.py   (the lab on :8197 must be up)"""
import json, shutil, sys, time, urllib.request, os
import numpy as np, librosa
LAB = 'http://127.0.0.1:8197/'; OUT = '/tmp/feelm'; os.makedirs(OUT, exist_ok=True)
def post(path, body, timeout=400):
    r = urllib.request.Request(LAB + path, json.dumps(body).encode(), {'Content-Type': 'application/json'}); return json.load(urllib.request.urlopen(r, timeout=timeout))
def get_file(url, dest):
    with urllib.request.urlopen(LAB + url) as r, open(dest, 'wb') as f: shutil.copyfileobj(r, f)
def run(tag, feel, seed=None):
    body = {'source': 'box', 'rundown': False, 'feel': feel}
    if seed is not None: body['seed'] = seed
    body['stream'] = True; r = post('api/rehearse', body); seed = r['seed']
    while True:                                       # streamed (as the page plays it): poll until the full file and report are there
        time.sleep(1.0); s = json.load(urllib.request.urlopen(LAB + 'api/engine/rehearse-status?id=' + str(r['id']), timeout=30))
        if s.get('error'): raise RuntimeError(s['error'])
        if s.get('done') and s.get('report'): break
    dest = f'{OUT}/{tag}.wav'; get_file(s['url'], dest); rep = dict(s['report']); rep['seed'] = seed
    return rep, dest
def measure(path):
    y, sr = librosa.load(path, sr=None, mono=True, duration=30.0)
    rms = float(np.sqrt(np.mean(y ** 2))); db = 20 * np.log10(rms + 1e-12)
    cen = float(np.mean(librosa.feature.spectral_centroid(y=y, sr=sr)))
    # onsets per 5 s window (librosa normalises the onset strength to its input's peak: on the whole file, one loud tutti hides the
    # box's notes elsewhere); the whole-file count is printed too
    win = sum(len(librosa.onset.onset_detect(y=y[i * 5 * sr:(i + 1) * 5 * sr], sr=sr)) for i in range(6))
    whole = len(librosa.onset.onset_detect(y=y, sr=sr))
    return {'db': round(float(db), 2), 'centroid_hz': round(cen), 'onsets_per_s': round(win / 30.0, 2), 'onsets_per_s_whole_file': round(whole / 30.0, 2)}
def sections(r): 
    out = []; 
    for b in r['blocks']:
        if not out or out[-1] != b['section']: out.append(b['section'])
    return out
def health(r): return {'late_blocks': r['late_blocks'], 'longest_gap_s': r['longest_gap_s'], 'in_step_50ms': r['in_step']['violin_within_50ms']}
SEED = 4242; res = {}
for tag, words in (('sad', 'tender and sad'), ('joy', 'grand and joyful')):
    f = post('api/feel', {'text': words}); print(tag, words, '->', json.dumps(f['feel']), f['by'])
    r, p = run(tag, f['feel'], SEED); m = measure(p); res[tag] = m; print(tag, m, health(r), 'seed', r['seed'], sections(r)[:8])
a, b = res['sad'], res['joy']
d_db = abs(a['db'] - b['db']); d_c = abs(a['centroid_hz'] - b['centroid_hz']) / min(a['centroid_hz'], b['centroid_hz'])
d_o = abs(a['onsets_per_s'] - b['onsets_per_s']) / max(1e-9, min(a['onsets_per_s'], b['onsets_per_s']))
d_w = abs(a['onsets_per_s_whole_file'] - b['onsets_per_s_whole_file']) / min(a['onsets_per_s_whole_file'], b['onsets_per_s_whole_file'])
print(f'diff: {d_db:.2f} dB, centroid {100 * d_c:.0f}%, onset density {100 * d_o:.0f}% (per 5 s window), {100 * d_w:.0f}% (whole file)')
print('PASS' if (d_db >= 3 or d_c >= 0.15) and d_o >= 0.15 else 'FAIL', '(>= 3 dB or >= 15% centroid, and onset density differs by >= 15%)')
feel = post('api/feel', {'text': 'tender and sad'})['feel']; seeds = []; secs = []; notes = []
for i in (1, 2):
    r, p = run(f'same{i}', feel); seeds.append(r['seed']); secs.append(sections(r)); notes.append([(b['start'], b['section'], b['roles']) for b in r['blocks']]); print(f'unseeded {i}: seed {r["seed"]}', secs[-1][:8], health(r))
print('seeds differ:', seeds[0] != seeds[1], '| section order differs:', secs[0] != secs[1], '| blocks differ:', notes[0] != notes[1])
