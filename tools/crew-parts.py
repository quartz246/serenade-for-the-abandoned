# Kiro Crew concert run -> parts.json: each board's own answer, read from the member's result file (as it wrote it).
#   python3 tools/crew-parts.py <out dir>     (reads <out dir>/transcript.jsonl and ~/.kiro/crew/subagents/<id>/)
import json, os, re, sys
out = sys.argv[1]; SUB = os.path.expanduser('~/.kiro/crew/subagents')
def obj(s):
    i = s.find('{'); d = 0
    for j in range(i, len(s)):
        d += s[j] == '{'; d -= s[j] == '}'
        if d == 0: return json.loads(s[i:j + 1])
ev = [json.loads(l) for l in open(out + '/transcript.jsonl')] if os.path.exists(out + '/transcript.jsonl') else []
ids, final = [], ''
for e in ev:
    c = e.get('content') if isinstance(e.get('content'), str) else json.dumps(e.get('content'))
    if e.get('role') == 'assistant': final = c
    for i in re.findall(r'`([0-9a-f]{16})`', c):
        if i not in ids: ids.append(i)
chords, parts, jobs, dispatch, failed, place = None, {}, {}, [], [], {}
for i in ids:
    try: task = json.load(open(f'{SUB}/{i}/state.json')).get('task', ''); res = open(f'{SUB}/{i}/result.txt').read()
    except Exception: continue
    if 'CHORDS:' in res:
        line = res[res.index('CHORDS:') + 7:].strip().split('\n')[0]
        chords = [x.strip().strip('"\'') for x in line.strip().strip('[]').split(',') if x.strip()] or None   # with or without quotes
    b = re.search(r'You are board (\d)', task); j = re.search(r'[Jj]ob: (bass|floor|fifth|lead|third|descant)', task)
    if not b: continue
    b = int(b.group(1))
    if j: jobs[b] = j.group(1)
    o = re.search(r'You join (\d)', task)
    if o: place[b] = int(o.group(1))
    try: parts[b] = obj(res[res.index('PART:') + 5:]); dispatch.append(b)
    except Exception: failed.append(f'board {b} part unreadable')
order = None
if 'ORDER:' in final:
    try: order = json.loads(final[final.index('ORDER:') + 6:].strip().split('\n')[0])
    except Exception: pass
order = [o for o in (order or []) if isinstance(o, dict) and o.get('board') in parts] or [{'board': b} for b in sorted(dispatch, key=lambda b: place.get(b, 9))]
for b in dispatch:
    if b not in [o['board'] for o in order]: order.append({'board': b})
boards = [{'board': o['board'], 'job': jobs.get(o['board']) or o.get('job'), 'part': parts.get(o['board'])} for o in order]
json.dump({'by': 'Kiro Crew', 'chords': chords, 'boards': boards, 'failed': failed}, open(out + '/parts.json', 'w'), indent=1)
print(f"parts: {len(parts)} boards answered; chords {chords if chords else 'missing'}; order {[b['board'] for b in boards]}; jobs {[b['job'] for b in boards]}; failed {failed}")
