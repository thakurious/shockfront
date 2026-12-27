"""Several solved bursts into one 3D picture the game can sample: 4x2x5 moments per burst, bursts stacked in depth. pack.py <out.bin> <in.npz>..."""
import sys, gzip, numpy as np
out = []
for f in sys.argv[2:]:
    a = np.load(f)['f'].astype(np.float32); v = np.zeros((320, 128, 256, 2), np.uint8)
    for i in range(40):
        x, y, z = (i % 4) * 64, (i // 4 % 2) * 64, (i // 8) * 64
        for c, top in enumerate((2.4, 4.)): v[z:z + 64, y:y + 64, x:x + 64, c] = (np.sqrt((a[i, c] / top).clip(0, 1)) * 255 + .5).astype(np.uint8)
    v[v < 5] = 0; out.append(v)
b = gzip.compress(np.concatenate(out).tobytes(), 9); open(sys.argv[1], 'wb').write(b); print(len(b) >> 10, 'KB')
