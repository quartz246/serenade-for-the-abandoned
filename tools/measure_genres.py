"""Task 17 measurement (concert styles, R13): one streamed rehearsal per genre through the tune lab, source "box", rundown false, the same seed.
For each: late_blocks, longest_gap_s, the report's chord list, how many blocks carry a percussion line, and from the full rehearsal file in 30-60 s:
onset density (per 5 s window, as measure_feel does), the share of the energy below 150 Hz (kick, timpani) and above 5 kHz (hats, ride, brushes),
and loudness. The reverb tail is the T60 (from T30) of the very impulse response the worker convolves with (concert_engine.make_ir, GENRES hall).
Then the words -> genre check through the concert-feel agent. Run: ~/venvs/musicgen/bin/python tools/measure_genres.py   (the lab on :8197 must be up)"""
import json, shutil, sys, time, urllib.request, os
import numpy as np, librosa
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__))))
import concert_engine as CE
LAB = 'http://127.0.0.1:8197/'; OUT = '/tmp/genrem'; os.makedirs(OUT, exist_ok=True); SEED = 4242
GENRES = ['classical', 'jazz', 'pop', 'ambient', 'cinematic']
def post(path, body, timeout=400):
    r = urllib.request.Request(LAB + path, json.dumps(body).encode(), {'Content-Type': 'application/json'}); return json.load(urllib.request.urlopen(r, timeout=timeout))
def run(genre):
    r = post('api/rehearse', {'source': 'box', 'rundown': False, 'feel': {'genre': genre}, 'seed': SEED, 'stream': True})
    while True:
        time.sleep(1.0); s = json.load(urllib.request.urlopen(LAB + 'api/engine/rehearse-status?id=' + str(r['id']), timeout=30))
        if s.get('error'): raise RuntimeError(s['error'])
        if s.get('done') and s.get('report'): break
    dest = f'{OUT}/{genre}.wav'
    with urllib.request.urlopen(LAB + s['url']) as u, open(dest, 'wb') as f: shutil.copyfileobj(u, f)
    return s['report'], dest
def measure(path):
    y, sr = librosa.load(path, sr=None, mono=True, offset=30.0, duration=30.0)
    onsets = sum(len(librosa.onset.onset_detect(y=y[i * 5 * sr:(i + 1) * 5 * sr], sr=sr)) for i in range(6)) / 30.0
    P = np.abs(np.fft.rfft(y * np.hanning(len(y)))) ** 2; f = np.fft.rfftfreq(len(y), 1 / sr)
    return {'onsets_per_s': round(onsets, 2), 'below_150hz': round(float(P[f < 150].sum() / P.sum()), 4), 'above_5khz': round(float(P[f > 5000].sum() / P.sum()), 4),
            'db': round(float(20 * np.log10(np.sqrt(np.mean(y ** 2)) + 1e-12)), 1)}
res = {}
for g in GENRES:
    rep, p = run(g); m = measure(p); st = rep['status']
    m.update({'late_blocks': rep['late_blocks'], 'longest_gap_s': rep['longest_gap_s'], 'in_step_50ms': rep['in_step']['violin_within_50ms'] if rep['in_step']['violin_notes'] else None,   # ambient plays no violin: the box keeps the tune
               'chords': st.get('chords'),
              'perc_blocks': sum(1 for b in rep['blocks'] if 'perc' in (b.get('roles') or [])), 'blocks': len(rep['blocks']), 'loop_found_at': (st.get('loop') or {}).get('found_at'),
              'reverb_tail_s': round(CE.rt_of(CE.make_ir(*CE.GENRES[g]['hall'], np.random.default_rng(7))), 2), 'wet': CE.GENRES[g]['reverb']})
    res[g] = m; print(g, json.dumps(m), flush=True)
print('\n%-10s %5s %5s %7s %9s %8s %8s %6s %6s %5s' % ('genre', 'late', 'gap', 'step50', 'onsets/s', '<150Hz', '>5kHz', 'dB', 'tail s', 'perc'))
for g in GENRES:
    m = res[g]; print('%-10s %5d %5.2f %7s %9.2f %8.4f %8.4f %6.1f %6.2f %5d' % (g, m['late_blocks'], m['longest_gap_s'], 'n/a' if m['in_step_50ms'] is None else '%.2f' % m['in_step_50ms'], m['onsets_per_s'], m['below_150hz'], m['above_5khz'], m['db'], m['reverb_tail_s'], m['perc_blocks']))
print('chords jazz:', res['jazz']['chords'], '| classical:', res['classical']['chords'])
ok = {}; plain = [res['classical'], res['ambient']]; top = lambda k: max(x[k] for x in plain)
ok['no late blocks, no gaps'] = all(res[g]['late_blocks'] == 0 and res[g]['longest_gap_s'] == 0 for g in GENRES)
ok['jazz has seventh chords, classical none'] = any(c.endswith(('maj7', 'm7', '7')) for c in res['jazz']['chords']) and not any('7' in c for c in res['classical']['chords'])
ok['percussion line only in pop, jazz, cinematic'] = all((res[g]['perc_blocks'] > 0) == (g in ('pop', 'jazz', 'cinematic')) for g in GENRES)
ok['pop, jazz, cinematic: denser onsets than classical and ambient'] = all(res[g]['onsets_per_s'] > top('onsets_per_s') for g in ('pop', 'jazz', 'cinematic'))
ok['pop, cinematic: more energy below 150 Hz than classical and ambient'] = all(res[g]['below_150hz'] > top('below_150hz') for g in ('pop', 'cinematic'))
ok['pop, jazz: more energy above 5 kHz than classical and ambient'] = all(res[g]['above_5khz'] > top('above_5khz') for g in ('pop', 'jazz'))
ok['ambient: lowest onset density'] = min(GENRES, key=lambda g: res[g]['onsets_per_s']) == 'ambient'
ok['ambient: longest reverb tail'] = max(GENRES, key=lambda g: res[g]['reverb_tail_s']) == 'ambient'
for k, v in ok.items(): print('PASS' if v else 'FAIL', k)
# words -> genre, by the concert-feel agent
words = {'something jazzy for a late evening': 'jazz', 'modern and upbeat, like on the radio': 'pop', 'dreamy and floating, almost no rhythm': 'ambient', 'like a movie, epic': 'cinematic', 'tender and sad': None}
for w, want in words.items():
    f = post('api/feel', {'text': w}, 120); got = f['feel'].get('genre'); good = got == want if want else got in (None, 'classical')
    print('PASS' if good else 'FAIL', f'"{w}" -> genre {got} (by {f["by"]})'); ok['words: ' + w] = good
print('ALL PASS' if all(ok.values()) else 'SOME FAIL')
