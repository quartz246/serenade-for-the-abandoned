# Murder-mystery rule sim: is the Daemon always findable by a careful player?
import random, sys, itertools
from collections import Counter, defaultdict
T = {1:(4,7),2:(4,5),3:(5,6),4:(1,7),5:(1,2),6:(2,3),7:(3,6)}   # eye of i sees these
W = {m:tuple(i for i in T if m in T[i]) for m in T}               # watched by
BELLS = int(sys.argv[1]) if len(sys.argv)>1 else 4
LOOKS = int(sys.argv[2]) if len(sys.argv)>2 else 2
DSTRAT = sys.argv[3] if len(sys.argv)>3 else 'live'   # live | oracle
N = int(sys.argv[4]) if len(sys.argv)>4 else 3000
METER = (sys.argv[5]!='nometer') if len(sys.argv)>5 else True

def consistent(c, hist, looks):
    # hist: list of nights: dict(alive, victim, meter, stmts{m:('asleep',)|('awake',{tgt:state})}, truth{m:(dark,eyeopen)}, tstate)
    for n,h in enumerate(hist):
        if c not in h['alive'] or c==h['victim']: return False
        hyp = {}
        for m in h['alive']:
            if m==h['victim']: hyp[m]=(False,True); continue
            if m==c: hyp[m]=(True,True); continue
            s=h['stmts'][m]
            hyp[m]=(True,False) if s[0]=='asleep' else (False,True)
        dark=sum(1 for m in h['alive'] if m!=h['victim'] and hyp[m][0])
        if METER and dark!=h['meter']: return False
        def tgt(x):
            if x not in h['alive']: return 'dead'
            if x==h['victim']: return 'died'
            return 'off' if hyp[x][0] else 'on'
        for m in h['alive']:
            if m in (c,h['victim']): continue
            s=h['stmts'][m]
            if s[0]=='awake':
                for x,v in s[1].items():
                    if tgt(x)!=v: return False
        for m in looks:
            if m in h['alive']:
                clip=h['clips'][m]
                pred = 'shut' if not hyp[m][1] else tuple(tgt(x) for x in T[m])
                if clip!=pred: return False
    return True

def run(seed):
    rng=random.Random(seed)
    alive=set(T); d=rng.choice(list(T)); hist=[]; looks=set(); cleared=set()
    night=0
    while True:
        if len(alive)<=2: return ('lose', night, 'daemon')
        night+=1
        nap={m:rng.randint(1,BELLS) for m in alive if m!=d}
        # daemon picks bell
        if DSTRAT=='oracle':
            cnt=Counter(nap.values()); ok=[b for b in range(1,BELLS+1) if cnt[b]<len(nap)]
            t=max(ok, key=lambda b:(cnt[b],rng.random()))
        else:
            t=BELLS
            for b in range(1,BELLS+1):
                k=sum(1 for v in nap.values() if v==b)
                if k>=2 and k<len(nap): t=b; break
            if sum(1 for v in nap.values() if v==t)==len(nap):
                t=max(b for b in range(1,BELLS+1) if sum(1 for v in nap.values() if v==b)<len(nap))
        darkset={m for m in nap if nap[m]==t}|{d}
        lit=[m for m in alive if m not in darkset]
        if not lit: return ('err',night,'nolit')
        best=None
        for v in lit:
            def ts(x):
                if x not in alive: return 'dead'
                if x==v: return 'died'
                return 'off' if x in darkset else 'on'
            clips={}
            for m in alive:
                clips[m]='shut' if (m in darkset and m!=d) else tuple(ts(x) for x in T[m])
            stm={}
            for m in alive:
                if m in (d,v): continue
                stm[m]=('asleep',) if m in darkset else ('awake',{x:ts(x) for x in T[m]})
            meter=len(darkset)
            opts=[('asleep',)]
            tg=T[d]
            vals=['on','off','dead','died']
            for a in vals:
                for b in vals:
                    opts.append(('awake',{tg[0]:a,tg[1]:b}))
            for o in opts:
                s=dict(stm); s[d]=o
                h=dict(alive=set(alive),victim=v,meter=meter,stmts=s,clips=clips)
                cands=[c for c in alive if c!=v and consistent(c,hist+[h],looks)]
                key=(len(cands), rng.random())
                if best is None or key>best[0]: best=(key,h,v,cands)
        _,h,v,cands=best
        hist.append(h); alive.discard(v)
        # player looks
        for _ in range(LOOKS):
            cands=[c for c in alive if consistent(c,hist,looks)]
            if len(cands)<=1: break
            bestm=None
            for m in T:
                if m in looks: continue
                groups=Counter()
                for c in cands:
                    groups[tuple(hh['clips'].get(m) for hh in hist)]  # true clip is fixed
                # predicted outcome: consistent set after adding m
                after=[c for c in cands if consistent(c,hist,looks|{m})]
                # worst case unknown; use expected by symmetry: evaluate each c as truth -> but truth clip fixed; approximate by partition on hypothesis-predicted clip
                part=defaultdict(int)
                for c in cands:
                    part[pred_clip(c,hist,m)]+=1
                score=max(part.values())
                if bestm is None or score<bestm[0]: bestm=(score,m)
            looks.add(bestm[1])
        cands=[c for c in alive if consistent(c,hist,looks)]
        assert d in cands
        if len(cands)==1: return ('win',night,'deduced')
        if len(alive)==3:
            g=rng.choice(cands)
            return ('win' if g==d else 'lose', night, 'guess%d'%len(cands))
        # wait

def pred_clip(c,hist,m):
    out=[]
    for h in hist:
        if m not in h['alive']: out.append(None); continue
        hyp={}
        for x in h['alive']:
            if x==h['victim']: hyp[x]=(False,True)
            elif x==c: hyp[x]=(True,True)
            else: hyp[x]=(True,False) if h['stmts'][x][0]=='asleep' else (False,True)
        def tgt(x):
            if x not in h['alive']: return 'dead'
            if x==h['victim']: return 'died'
            return 'off' if hyp[x][0] else 'on'
        out.append('shut' if not hyp[m][1] else tuple(tgt(x) for x in T[m]))
    return tuple(out)

res=Counter(); solvedat=Counter()
for s in range(N):
    r=run(s); res[(r[0],r[2])]+=1
    if r[2]=='deduced': solvedat[r[1]]+=1
print('bells',BELLS,'looks',LOOKS,'daemon',DSTRAT,'N',N)
for k,v in sorted(res.items()): print(k, v, '%.1f%%'%(100*v/N))
print('deduced on morning:', sorted(solvedat.items()))
