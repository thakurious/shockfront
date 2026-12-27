"""The pilot's side of the ship, in metres, eye at the origin, forward +Y, up +Z. Usage: mkcockpit.py <folder>
Writes cockpit.pipe (everything fixed), stick.pipe and lever.pipe (the two things that move, pivot at the origin).
The screens themselves are drawn by the game; SCREENS here and in src/open/cockpit.ts must agree."""
import sys, math, random
r=random.Random(4); out=[]
M={'dark':'color=(0.045,0.047,0.05), metallic=0.3, roughness=0.75','frame':'color=(0.13,0.135,0.14), metallic=0.8, roughness=0.5','plate':'color=(0.2,0.205,0.2), metallic=0.5, roughness=0.6',
   'pad':'color=(0.03,0.03,0.032), metallic=0, roughness=0.95','ochre':'color=(0.32,0.2,0.05), metallic=0.3, roughness=0.6','bolt':'color=(0.3,0.3,0.31), metallic=0.9, roughness=0.4',
   'red':'color=(0.35,0.05,0.03), metallic=0.1, roughness=0.6','glowa':'color=(1,0.55,0.2), metallic=0, roughness=0.5','glowb':'color=(0.55,0.8,0.9), metallic=0, roughness=0.5','cable':'color=(0.02,0.02,0.02), metallic=0.1, roughness=0.7'}
f=lambda p:'('+','.join(f'{x:.4f}' for x in p)+')'
P=lambda ps:'['+','.join(map(f,ps))+']'
def part(n,s,m,o=None): (out if o is None else o).append(f'{n} = {s} | mat("{n}", {M[m]})')
def beam(n,a,b,w,t,m,bev=0.008,up=(0,0,1)):
    """A squared beam from a to b."""
    d=[b[i]-a[i] for i in range(3)]; L=math.sqrt(sum(x*x for x in d)); mid=[(a[i]+b[i])/2 for i in range(3)]
    el=math.degrees(math.asin(d[2]/L)); yaw=-math.degrees(math.atan2(d[0],d[1]))
    part(n,f'box({w},{L:.4f},{t}) | bevel(all,{bev}) | rot({el:.3f},0,0) | rot(0,0,{yaw:.3f}) | move({mid[0]:.4f},{mid[1]:.4f},{mid[2]:.4f})',m); return el,yaw,L,mid
def facing(p):
    return math.degrees(math.atan2(p[2],math.hypot(p[0],p[1]))), -math.degrees(math.atan2(p[0],p[1]))
SCREENS={'left':((-0.44,0.79,-0.372),0.336,0.21),'mid':((0,0.88,-0.392),0.352,0.22),'right':((0.44,0.79,-0.372),0.336,0.21)}

# ---- dash ----
part('shelf','extrude2d([(-0.98,0.62),(-0.62,0.86),(-0.3,0.96),(0.3,0.96),(0.62,0.86),(0.98,0.62),(1.02,0.95),(0.6,1.34),(-0.6,1.34),(-1.02,0.95)],0.05) | bevel(all,0.012) | move(0,0,-0.285)','pad')
part('shelf2','extrude2d([(-0.99,0.66),(-0.62,0.9),(-0.3,1.0),(0.3,1.0),(0.62,0.9),(0.99,0.66),(1.02,0.95),(0.6,1.34),(-0.6,1.34),(-1.02,0.95)],0.8) | move(0,0,-1.09)','dark')
for k,(p,w,h) in SCREENS.items():
    el,yaw=facing(p); T=f'rot({el:.3f},0,0) | rot(0,0,{yaw:.3f}) | move({p[0]},{p[1]},{p[2]})'
    part(f'bez{k}',f'box({w+.05},0.05,{h+.05},at=(0,0.02,0)) | bevel(all,0.007) | cut(box({w+.006},0.06,{h+.006},at=(0,-0.02,0))) | {T}','frame')
    part(f'back{k}',f'box({w+.09},0.16,{h+.08},at=(0,0.12,-0.005)) | bevel(all,0.014) | {T}','plate')
    part(f'scr{k}',f'cyl(0.0055,0.012,axis=y,segs=8,at={P([(sx*(w/2+.016),-0.004,sz*(h/2+.016)) for sx in(-1,1) for sz in(-1,1)])}) | {T}','bolt')
    # keys along the bottom edge
    n=9 if k!='mid' else 6
    part(f'key{k}',f'box(0.021,0.02,0.013,at={P([((i-(n-1)/2)*w/n,-0.004,-h/2-.036) for i in range(n)])}) | bevel(all,0.0025) | {T}','dark')
    part(f'ledge{k}',f'box({w+.05},0.05,0.036,at=(0,0.022,{-h/2-.04})) | bevel(all,0.006) | {T}','plate')
    part(f'glowkey_{k}',f'box(0.013,0.004,0.0016,at={P([((i-(n-1)/2)*w/n,-0.0145,-h/2-.034) for i in range(n) if r.random()<.75])}) | {T}','glowa')
# between the screens
for s in(-1,1):
    p=(s*0.223,0.88,-0.385); el,yaw=facing(p); T=f'rot({el:.3f},0,0) | rot(0,0,{yaw:.3f}) | move({p[0]},{p[1]},{p[2]})'
    part(f'post{s+1}',f'box(0.055,0.09,0.27,at=(0,0.045,0)) | bevel(all,0.006) | {T}','plate')
    part(f'tog{s+1}',f'cyl(0.0035,0.03,axis=y,segs=8,at={P([(dx,-0.012,z) for dx in(-.012,.012) for z in(.09,.055,.02)])}) | {T}','bolt')
    part(f'togb{s+1}',f'cyl(0.008,0.008,axis=y,segs=10,at={P([(dx,0,z) for dx in(-.012,.012) for z in(.09,.055,.02)])}) | {T}','frame')
    part(f'knob{s+1}',f'cyl(0.014,0.024,axis=y,segs=20,at=[(0,-0.01,-0.035),(0,-0.01,-0.08)]) | bevel(all,0.003) | {T}','dark')
for s in(-1,1):
    p=(s*0.8,0.66,-0.4); T=f'rot(-22,0,{-s*50}) | move({p[0]},{p[1]},{p[2]})'
    part(f'vent{s+1}',f'box(0.17,0.04,0.2) | bevel(all,0.008) | {T}','plate')
    part(f'ventf{s+1}',f'box(0.13,0.012,0.006,at={P([(0,-0.022,-.07+i*.014) for i in range(7)])}) | {T}','dark')
    part(f'gauge{s+1}',f'cyl(0.026,0.016,axis=y,segs=28,at=[(-0.035,-0.02,0.062),(0.035,-0.02,0.062)]) | bevel(all,0.003) | {T}','frame')
    part(f'glowg{s+1}',f'box(0.0025,0.002,0.018,at=[(-0.035,-0.0292,0.066),(0.035,-0.0292,0.066)]) | {T}','glowa')
# lip of the shelf: a grab rail and a row of warning lamps
part('rail','tube([(-0.93,0.66,-0.215),(-0.6,0.87,-0.208),(-0.3,0.965,-0.202),(0.3,0.965,-0.202),(0.6,0.87,-0.208),(0.93,0.66,-0.215)],r=0.009,segs=10)','frame')
part('stand',f'cyl(0.007,0.03,segs=8,at={P([(-.6,.87,-.22),(-.3,.965,-.215),(0,.965,-.215),(.3,.965,-.215),(.6,.87,-.22)])})','bolt')
part('lampbox','box(0.3,0.05,0.032,at=(0,1.01,-0.213)) | bevel(all,0.005)','dark')
part('glowwarn',f'box(0.028,0.003,0.013,at={P([(-.112+i*.045,.984,-.212) for i in (0,2,3)])})','glowa')

# ---- canopy: heavy frame, few members, so the view stays open ----
# front bow, from dash corner up and over
bow=[(-0.96,0.80,-0.2),(-0.86,0.84,0.18),(-0.56,0.80,0.47),(-0.2,0.77,0.565),(0.2,0.77,0.565),(0.56,0.80,0.47),(0.86,0.84,0.18),(0.96,0.80,-0.2)]
for i in range(7):
    beam(f'bow{i}',bow[i],bow[i+1],0.058,0.05,'frame',0.01)
    beam(f'bowp{i}',[c*0.965 for c in bow[i]],[c*0.965 for c in bow[i+1]],0.034,0.018,'pad',0.006)
bolts=[]
for i in range(7):
    a,b=bow[i],bow[i+1]; n=max(2,round(math.dist(a,b)/.085))
    for j in range(n):
        t=(j+.5)/n; bolts.append([ (a[k]+(b[k]-a[k])*t)*0.962 for k in range(3)])
part('bowb',f'sphere(0.0062,segs=8,at={P([(x,y+.012,z) for x,y,z in bolts])})','bolt')
for s in(-1,1):
    beam(f'keel{s+1}',(s*0.2,0.77,0.565),(s*0.24,-0.4,0.68),0.05,0.045,'frame')
    beam(f'sill{s+1}',(s*0.96,0.80,-0.2),(s*1.0,-0.4,-0.16),0.07,0.06,'frame')
    beam(f'side{s+1}',(s*0.86,0.84,0.18),(s*0.95,-0.4,0.25),0.036,0.04,'frame')
    beam(f'cheek{s+1}',(s*0.96,0.80,-0.2),(s*0.6,1.45,-0.26),0.04,0.05,'frame')
    beam(f'cheek2{s+1}',(s*0.6,1.45,-0.26),(s*0.1,1.72,-0.3),0.04,0.05,'frame')
    # side wall below the sill, consoles, conduit
    part(f'wall{s+1}',f'box(0.05,1.3,0.75,at=({s*1.03},0.2,-0.57)) | bevel(all,0.01)','dark')
    part(f'cons{s+1}',f'box(0.3,0.86,0.12,at=({s*0.8},0.22,-0.53)) | bevel(all,0.012)','plate')
    part(f'consr{s+1}',f'box(0.26,0.2,0.012,at={P([(s*.8,y,-.468) for y in(-.1,.11)])}) | bevel(all,0.003)','dark')
    part(f'consk{s+1}',f'box(0.02,0.02,0.018,at={P([(s*.8+(i-3.5)*.029,y+j*.034,-.456) for i in range(8) for j in range(4) for y in(-.16,.05) if r.random()<.8])}) | bevel(all,0.003)','frame')
    part(f'glowc{s+1}',f'box(0.012,0.004,0.002,at={P([(s*.8+(i-3.5)*.029,y+j*.034,-.4458) for i in range(8) for j in range(4) for y in(-.16,.05) if r.random()<.22])})','glowb')
    for j in range(3): part(f'pipe{s+1}{j}',f'tube([({s*.985},-0.4,{-.24-j*.035}),({s*.985},0.3,{-.245-j*.035}),({s*.95},0.62,{-.28-j*.035}),({s*.9},0.7,{-.42-j*.03})],r={.011-.002*j},segs=8)','cable' if j%2 else 'frame')
part('cross',f'box(0.44,0.04,0.035,at=[(0,0.3,0.6),(0,-0.1,0.645)]) | bevel(all,0.006)','frame')
# overhead switch panel, just inside the top of the view
part('over','box(0.34,0.24,0.05,at=(0,0.56,0.6)) | bevel(all,0.01) | rot(-14,0,0,origin=(0,0.56,0.6))','plate')
part('overs',f'cyl(0.004,0.03,segs=8,at={P([(-.12+i*.04,.47+j*.06,.565) for i in range(7) for j in range(3)])}) | rot(-14,0,0,origin=(0,0.56,0.6))','bolt')
part('overg',f'box(0.012,0.012,0.004,at={P([(-.12+i*.04,.495+j*.06,.574) for i in range(7) for j in range(3) if r.random()<.35])}) | rot(-14,0,0,origin=(0,0.56,0.6))','glowa')
part('tape',f'box(0.05,0.004,0.028,at={P([(s*.7,.905,-.2) for s in(-1,1)])})','ochre')
part('floor','box(2,1.6,0.04,at=(0,0.3,-0.95))','dark')
part('boot','cyl(0.075,0.09,at=(0.7,0.55,-0.455),segs=24) | bevel(all,0.02)','cable')
part('slot','box(0.07,0.32,0.02,at=(-0.7,0.5,-0.462)) | bevel(all,0.004)','cable')
stick=[]; part('grip','tube([(0,0,0),(0,0.005,0.07),(0,-0.004,0.13),(0,-0.012,0.19)],r=[0.013,0.02,0.024,0.021],segs=16)','pad',stick)
part('head','box(0.052,0.05,0.045,at=(0,0.004,0.21)) | bevel(all,0.012)','dark',stick); part('hat','cyl(0.008,0.014,at=(0,-0.004,0.238),segs=12)','bolt',stick)
part('trig','box(0.012,0.022,0.04,at=(0,0.034,0.175)) | bevel(all,0.004)','red',stick); part('btn','cyl(0.006,0.01,axis=y,segs=12,at=[(-0.014,-0.024,0.215),(0.014,-0.024,0.215)])','ochre',stick)
part('shaft','cyl(0.009,0.1,at=(0,0,-0.04),segs=12)','bolt',stick)
lever=[]; part('arm','box(0.02,0.026,0.13,at=(0,0,0.05)) | bevel(all,0.005)','frame',lever); part('knob','box(0.075,0.05,0.045,at=(0,0,0.13)) | bevel(all,0.014)','pad',lever)
part('mark','box(0.045,0.004,0.008,at=(0,-0.026,0.13))','ochre',lever); part('glowt','box(0.012,0.003,0.004,at=(0,-0.0262,0.145))','glowa',lever)
for n,o in(('cockpit',out),('stick',stick),('lever',lever)): open(f'{sys.argv[1]}/{n}.pipe','w').write('\n'.join(o)+'\ncamera((0,0,0),(0,1,-0.08),fov=96)\nlight("sun",dir=(-0.5,0.5,-0.6),power=4)\nlight("area",at=(0,-0.3,0.4),look=(0,1,-0.4),power=8,size=0.6)\nrender(size=(1280,720),spp=24)\n')
