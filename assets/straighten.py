"""Straighten an image-to-3D ship: find its mirror plane, point the nose along Blender +Y (game -Z), set length, shrink textures."""
import bpy,sys,mathutils,numpy as np
src,dst,length,tex,nx,ny,nz=sys.argv[-7:]; length=float(length); tex=int(tex); nose=np.array([float(nx),float(ny),float(nz)])
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src)
o=[o for o in bpy.data.objects if o.type=='MESH'][0]; bpy.context.view_layer.objects.active=o; o.select_set(True)
if o.parent: 
    m=o.matrix_world.copy(); o.parent=None; o.matrix_world=m
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
me=o.data; V=np.array([v.co[:] for v in me.vertices]); C=np.array([p.center[:] for p in me.polygons]); A=np.array([p.area for p in me.polygons])
rng=np.random.default_rng(1); P=C[rng.choice(len(C),3000,p=A/A.sum())]
def kd(pts):
    k=mathutils.kdtree.KDTree(len(pts)); [k.insert(p,i) for i,p in enumerate(pts)]; k.balance(); return k
K=kd(P); sub=P[:700]
def score(n,off):
    q=sub-2*((sub@n)-off)[:,None]*n; return np.mean([min(K.find(x)[2],.05) for x in q])
best=(9,None,None); c=P.mean(0)
def around(n,s): v=n+rng.normal(size=3)*s; return v/np.linalg.norm(v)
nose/=np.linalg.norm(nose); w=np.cross(nose,[0,0,1]); w/=np.linalg.norm(w)
for s,k in ((.5,220),(.15,140),(.05,120),(.015,100),(.005,60)):
    base=best[1] if best[1] is not None else w; bo=best[2]
    for _ in range(k):
        n=around(base,s); off=(n@c if bo is None else bo+rng.normal()*s*.1); e=score(n,off)
        if e<best[0]: best=(e,n,off)
n=best[1]*np.sign(best[1]@w); inplane=P-((P@n)-best[2])[:,None]*n; q=inplane-inplane.mean(0)
f=np.linalg.svd(q,full_matrices=False)[2][0]; f*=np.sign(f@nose); f-=n*(f@n); f/=np.linalg.norm(f); u=np.cross(n,f)
print('symmetry error',round(best[0],4),'right',n.round(3),'nose',f.round(3),'up',u.round(3))
R=np.stack([n,f,u]); W=(V@R.T); W[:,0]-=best[2]; lo,hi=W.min(0),W.max(0); W[:,1]-=(lo[1]+hi[1])/2; W[:,2]-=(lo[2]+hi[2])/2; k=length/(hi[1]-lo[1]); W*=k
me.vertices.foreach_set('co',W.astype(np.float32).ravel()); me.update()
if me.has_custom_normals:
    with bpy.context.temp_override(object=o,active_object=o,selected_objects=[o]): bpy.ops.mesh.customdata_custom_splitnormals_clear()
for p in me.polygons: p.use_smooth=True
with bpy.context.temp_override(object=o,active_object=o,selected_objects=[o],selected_editable_objects=[o]): bpy.ops.object.shade_smooth_by_angle(angle=0.7)
for im in bpy.data.images:
    if im.size[0]>tex: im.scale(tex,tex)
print('size',((hi-lo)*k).round(2),[ (i.name,i.size[0]) for i in bpy.data.images])
bpy.ops.export_scene.gltf(filepath=dst,export_format='GLB',export_image_format='WEBP',export_image_quality=88,export_tangents=True,export_apply=True)
