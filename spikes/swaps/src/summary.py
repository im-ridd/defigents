import json,sys,statistics as st,collections as c
rows=[json.loads(l) for l in open(sys.argv[1],encoding='utf8')]
case=c.defaultdict(dict)
for r in rows:
    if 'cost' in r: r['c']=r['cost']+100*r.get('gasUsd',0)/r['usd']
    case[(r['at'],r['sell'],r['buy'],r['usd'])][r['id']]=r
def full(d): return all('c' in d[i] or d[i]['missing']=='unsupported' or d[i]['missing']=='too-large' for i in('relay','chainflip','near-intents'))
F={k:{i:r for i,r in d.items() if 'c' in r} for k,d in case.items() if full(d)}
print('complete',len(F),'of',len(case))
SAME={('ethArbitrum','usdcArbitrum'),('usdcArbitrum','ethArbitrum'),('eth','usdcEthereum'),('usdcEthereum','eth'),('sol','usdcSolana'),('usdcSolana','sol')}
H={'btc','ltc','usdtTron'}
g=lambda k:'same' if k[1:3] in SAME else 'heavy' if set(k[1:3])&H else 'evmsol'
cls=lambda k:'usd' if k.startswith('usd') else 'eth' if k.startswith('eth') else k
P={'near-intents','relay','chainflip','kyberswap','velora','jupiterV2','mayan','across'}
def tot(k,d,fee,ids):
    o=[]
    for i,r in d.items():
        if i in ids:
            add=fee
            if i=='near-intents' and fee: add=2*fee-(0 if cls(k[1])==cls(k[2]) else .2)
            o.append((r['c']+add,i,r['kind']))
    return min(o) if o else None
A={'near-intents','relay','chainflip'}
for fee in(0,.3,.4,.5,1):
    for G in('same','evmsol','heavy',None):
        ks=[k for k in F if (G is None or g(k)==G)]
        a=[tot(k,F[k],fee,A)[0] for k in ks];p=[tot(k,F[k],fee,P) for k in ks]
        ff=[(F[k]['fixedfloat']['c'],q[0]) for k,q in zip(ks,p) if 'fixedfloat' in F[k]]
        print(fee,G,len(ks),'today %.3f plan %.3f ours used %d%% | FF %.3f cheaper %d/%d'%(st.mean(a),st.mean(q[0] for q in p),100*sum(q[2]=='signed' for q in p)/len(p),st.mean(x[0] for x in ff),sum(y<x for x,y in ff),len(ff)))
print('by size fee0')
for G in('same','evmsol','heavy'):
    for u in(120,1000,5000,25000):
        ks=[k for k in F if g(k)==G and k[3]==u]
        if ks:
            p=[tot(k,F[k],0,P) for k in ks]
            print(G,u,len(ks),'today %.3f plan %.3f signed %d'%(st.mean(tot(k,F[k],0,A)[0] for k in ks),st.mean(q[0] for q in p),sum(q[2]=='signed' for q in p)),dict(c.Counter(q[1] for q in p)))
print('--- sets on complete cases, fee 0 and 1')
B={'near-intents','relay'}
for n,s in(('near+relay',B),('+chainflip',A),('+ours no chainflip',P-{'chainflip'}),('all',P)):
    for G in('same','evmsol','heavy',None):
        ks=[k for k in F if (G is None or g(k)==G)]
        print(n,G,*('%.3f'%st.mean(tot(k,F[k],f,s)[0] for k in ks) for f in(0,1)))
