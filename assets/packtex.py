"""Pack scanned materials into three pictures per set, one square per material, stacked: colour | normal xy + roughness | height, occlusion, metal."""
import sys, glob, numpy as np
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
SETS = {'rock': ['Rock050', 'Rock035', 'Rock058', 'rock_3', 'dark_rock', 'rock_face_03'],
        'metal': ['Metal024', 'Metal021', 'MetalPlates013', 'MetalPlates008', 'metal_plate', 'rusty_metal_04', 'PaintedMetal012', 'Metal025']}
# Every scan is brought to a known average brightness, and rocks lose most of their earthly colour, so the game can tint them.
TONE = {'rock': [.14, .1, .16, .14, .085, .17], 'metal': [.2] * 8}; KEEP = {'rock': .3, 'metal': .5}
def graded(a, tone, keep):
    x = (a / 255.) ** 2.2; l = (x * [.2126, .7152, .0722]).sum(-1, keepdims=True); x = l + (x - l) * keep
    return (((x * tone / l.mean()).clip(0, 1) ** (1 / 2.2)) * 255).astype(np.uint8)
def get(n, m, mode, d=None):
    f = glob.glob(f'{src}/{n}/*_{m}.jpg')
    if not f: return np.full((1024, 1024) + ((3,) if mode == 'RGB' else ()), d, np.uint8)
    i = Image.open(f[0]); a = np.asarray(i)
    if a.dtype != np.uint8: a = (a / 257).astype(np.uint8) if a.max() > 255 else a.astype(np.uint8); i = Image.fromarray(a)
    return np.asarray(i.convert(mode).resize((1024, 1024), 3))
for s, names in SETS.items():
    c, n, m = [], [], []
    for x in names:
        c.append(graded(get(x, 'Color', 'RGB', 128), TONE[s][len(c)], KEEP[s])); nn = get(x, 'NormalGL', 'RGB', 128).copy(); nn[..., 2] = get(x, 'Roughness', 'L', 128); n.append(nn)
        h = get(x, 'Displacement', 'L', 128).astype(float); lo, hi = np.percentile(h, [1, 99]); h = ((h - lo) / max(1, hi - lo) * 255).clip(0, 255).astype(np.uint8)
        m.append(np.stack([h, get(x, 'AmbientOcclusion', 'L', 255), get(x, 'Metalness', 'L', 0)], -1)); print(x, c[-1].reshape(-1, 3).mean(0).round(), 'rough', nn[..., 2].mean().round(), 'metal', m[-1][..., 2].mean().round())
    for k, a, q in (('c', c, 88), ('n', n, 92), ('m', m, 86)): Image.fromarray(np.concatenate(a)).save(f'{out}/{s}_{k}.webp', quality=q, method=5)
