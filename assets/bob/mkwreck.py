"""One freighter section, 1000 long (Y), about 250 across, written as a Bob script. Usage: mkwreck.py <seed> <out.pipe>"""
import sys, math, random
seed=int(sys.argv[1]); r=random.Random(seed); out=[]; L=1000; R=104
f=lambda p:'('+','.join(f'{x:.1f}' for x in p)+')'
pts=lambda ps:'['+','.join(map(f,ps))+']'
M={'plate':'color=(0.36,0.36,0.35), metallic=0.45, roughness=0.6','plate2':'color=(0.2,0.21,0.22), metallic=0.5, roughness=0.6','rust':'color=(0.24,0.11,0.06), metallic=0.4, roughness=0.8',
   'frame':'color=(0.13,0.13,0.14), metallic=0.8, roughness=0.5','deck':'color=(0.08,0.08,0.085), metallic=0.5, roughness=0.7','ochre':'color=(0.27,0.2,0.12), metallic=0.3, roughness=0.65','lamp':'color=(1,0.85,0.6), metallic=0, roughness=0.5'}
def part(name,shape,mat): out.append(f'{name} = {shape} | mat("{name}", {M[mat]})')
# ragged ends: how far each side of the hull reaches
end=lambda k,s:(L/2-r.uniform(10,130))*s
lim=[(end(k,-1),end(k,1)) for k in range(8)]
holes=[(r.randrange(8),r.uniform(-380,380),r.uniform(28,85)) for _ in range(5+r.randrange(3))]
gone=lambda k,y:any((k-hk)%8 in(0,1) and abs(y-hy)<hw*(1 if k==hk else .5) for hk,hy,hw in holes) or r.random()<.035
apothem=R*math.cos(math.pi/8); side=2*R*math.sin(math.pi/8)
for k in range(8):
    main,alt,gre,win=[],[],{},[]
    for i in range(26):
        y=-L/2+19+i*38.5
        if not(lim[k][0]<y<lim[k][1]) or gone(k,y): continue
        (alt if r.random()<.22 else main).append((0,y,apothem+r.uniform(-1.2,1.6)))
        for _ in range(r.randrange(3,9)):
            s=r.choice([(5,9,4),(14,6,5),(8,20,3.4),(20,3,3),(3,3,11),(11,11,7),(26,14,4),(2,16,2),(2,2,5),(30,1.4,1.4),(6,6,2.4),(4,1.6,3)])
            gre.setdefault(s,[]).append((r.uniform(-side*.4,side*.4),y+r.uniform(-14,14),apothem+3))
        if r.random()<.34:
            z0=r.uniform(-side*.36,side*.1)
            for j in range(r.randrange(4,12)): win.append((z0,y-15+j*2.6,apothem+2.9))
    seams=[(r.uniform(-side*.45,side*.45),p[1],p[2]+2.4) for p in main+alt for _ in range(2)]
    if seams: part(f'sm{k}',f'box(0.7,37,0.6, at={pts(seams)}) | rot(0,{k*45},0)','frame')
    if main: part(f'pl{k}',f'box({side*.985:.1f},37.6,4.4, at={pts(main)}) | rot(0,{k*45},0)','plate')
    if alt: part(f'pa{k}',f'box({side*.985:.1f},37.6,5.6, at={pts(alt)}) | rot(0,{k*45},0)',r.choice(['plate2','rust','plate2']))
    for n,(s,p) in enumerate(gre.items()): part(f'g{k}_{n}',f'box({s[0]},{s[1]},{s[2]}, at={pts(p)}) | rot(0,{k*45},0)',r.choice(['plate2','frame','plate','frame']))
    if win: part(f'glow{k}',f'box(1.1,1.1,0.8, at={pts(win)}) | rot(0,{k*45},0)','lamp')
# frames and longerons behind the plates
ys=[-L/2+20+i*40 for i in range(25)]
for k in range(8):
    part(f'fr{k}',f'box({side*.98:.1f},5,9, at={pts([(0,y,apothem-8) for y in ys if lim[k][0]-60<y<lim[k][1]+60])}) | rot(0,{k*45},0)','frame')
    a,b=lim[k][0]-r.uniform(20,70),lim[k][1]+r.uniform(20,70)
    part(f'lg{k}',f'box(5,{b-a:.0f},6, at=({side/2:.1f},{(a+b)/2:.0f},{apothem-7:.1f})) | rot(0,{k*45},0)','frame')
# decks and the spine
for n,z in enumerate((-58,-20,20,58)):
    w=2*math.sqrt((R-16)**2-z*z)*.94; ps=[]
    for i in range(16):
        y=-L/2+45+i*61
        if r.random()<.9: ps.append((r.uniform(-4,4),y,z))
    part(f'dk{n}',f'box({w:.0f},58,2.6, at={pts(ps)})','deck')
part('walls',f'box(3,3,36, at={pts([(r.uniform(-70,70),r.uniform(-440,440),r.choice((-39,0,39))) for _ in range(120)])})','frame')
part('spine',f'box(22,{L*.99:.0f},22) | add(box(9,{L*1.04:.0f},9), at=[(26,8,26),(-26,-6,26),(26,3,-26),(-26,0,-26)])','frame')
part('bulk',f'box(150,3,110, at={pts([(0,y,0) for y in (-360,-200,-40,120,280,420)])})','plate2')
# outside: cargo racks on two sides, pipe runs, superstructure
rows=[]
for sx in(-1,1):
    for i in range(17):
        for z in(-26,26):
            if r.random()<(.75 if math.sin(i*.7+seed*2+sx)>-.1 else .08): rows.append((sx*(R+30),-440+i*54,z))
part('cargo',f'box(44,48,46, at={pts(rows)}) | bevel(all,3)','ochre')
ribs=[(x+dx,y+dy,z) for x,y,z in rows for dx in(0,) for dy in(-15,0,15)]
part('cribs',f'box(47,3,49, at={pts(ribs)})','rust')
part('rack',f'box(8,{L*.93:.0f},8, at={pts([(sx*(R+30),0,z) for sx in(-1,1) for z in(-54,0,54)])}) | add(box(60,6,6), at={pts([(sx*(R+8),-470+i*58.5,z) for sx in(-1,1) for i in range(17) for z in(-54,0,54)])})','frame')
for n in range(9):
    a=r.uniform(0,360); y0,y1=sorted((r.uniform(-450,450),r.uniform(-450,450)));
    if y1-y0<120:y1=y0+160
    part(f'pipe{n}',f'cyl({r.uniform(2,6):.1f},{y1-y0:.0f},axis=y,segs=10, at=[(0,{(y0+y1)/2:.0f},{R+4:.0f}),(11,{(y0+y1)/2+20:.0f},{R+3:.0f})]) | rot(0,{a:.0f},0)',r.choice(['plate','rust','frame']))
y=-300+r.uniform(0,120); 
tiers=[(90,190,26),(70,140,22),(44,80,20),(20,30,34)]; z=R+6
for n,(w,l,h) in enumerate(tiers):
    part(f'sup{n}',f'box({w},{l},{h}, at=({r.uniform(-5,5):.0f},{y+r.uniform(-10,10):.0f},{z+h/2:.0f})) | bevel(all,{3 if n<3 else 2})',['plate','plate2','plate','frame'][n]); z+=h
part('glowb',f'box(0.9,1.1,1.0, at={pts([(s*45.6,y-80+i*3.2,R+6+t) for s in(-1,1) for i in range(50) for t in(9,18) if r.random()<.5])})','lamp')
part('mast',f'cyl(1.4,90,segs=8,z0={z:.0f},at=[(4,{y:.0f},0),(-5,{y+9:.0f},0)])','frame')
# torn ends: beams and pipes bent outwards
for s in(-1,1):
    for n in range(34):
        a=r.uniform(0,2*math.pi); q=r.uniform(20,R-6); y0=s*(L/2-r.uniform(30,110)); b=r.uniform(.8,1.5); p=[]
        for i in range(4):
            q2=q*(1+(b-1)*i*i/6)+r.uniform(-5,5)*i; p.append((q2*math.cos(a+.05*i),y0+s*i*r.uniform(22,38),q2*math.sin(a+.05*i)))
        part(f'bent{"m" if s<0 else "p"}{n}',f'tube({pts(p)}, r={r.uniform(1.1,3.4):.1f}, segs=6)','frame' if n%3 else 'rust')
open(sys.argv[2],'w').write('\n'.join(out)+'\ncamera((620,-900,520),(0,40,0),fov=42)\nlight("sun",dir=(-0.6,0.5,-0.55),power=4)\nrender(size=(1280,720),spp=16)\n')
