"""A fireball in vacuum-like free expansion, solved on a grid: hot fuel burns, swells as it burns, tears itself into
billows, cools, and leaves soot. No gravity, so nothing rises. Writes temperature and soot for each saved moment.

python burst.py <out.npz> <seed> <kind: ball|jet|puff> [N]
"""
import sys, math, torch, numpy as np, torch.nn.functional as F
out, seed, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]
N = int(sys.argv[4]) if len(sys.argv) > 4 else 128
torch.manual_seed(seed); torch.set_grad_enabled(False)
FRAMES, LIFE, KEEP = 40, 2.6, 64
ax = (torch.arange(N) + .5) / N * 2 - 1
Z, Y, X = torch.meshgrid(ax, ax, ax, indexing='ij'); P = torch.stack([X, Y, Z]); R = P.norm(dim=0)
k = torch.fft.fftfreq(N, 1 / N) * math.pi; kz, ky, kx = torch.meshgrid(k, k, torch.fft.rfftfreq(N, 1 / N) * math.pi, indexing='ij'); K = torch.stack([kx, ky, kz]); K2 = (K ** 2).sum(0); K2[0, 0, 0] = 1

def noise(f0, octs, ch=1):
    s = torch.zeros(ch, N, N, N); a = 1.
    for o in range(octs):
        n = max(2, int(f0 * 2 ** o)); s += a * F.interpolate(torch.randn(1, ch, n + 3, n + 3, n + 3), size=(N, N, N), mode='trilinear', align_corners=False)[0]; a *= .55
    return s / s.std()
def curl(a):
    d = lambda f, i: (torch.roll(f, -1, 2 - i) - torch.roll(f, 1, 2 - i)) * N / 4
    return torch.stack([d(a[2], 1) - d(a[1], 2), d(a[0], 2) - d(a[2], 0), d(a[1], 0) - d(a[0], 1)])
def sample(q, at): return F.grid_sample(q[None], at.permute(1, 2, 3, 0)[None], mode='bilinear', padding_mode='zeros', align_corners=False)[0]
def advect(q, u, dt, sharp=True):
    a = sample(q, P - u * dt)
    if not sharp: return a
    b = sample(a, P + u * dt); c = a + .5 * sample(q - b, P - u * dt)
    pool = lambda s: -F.max_pool3d(-s * 1., 3, 1, 1); lo = pool(a[None])[0]; hi = F.max_pool3d(a[None], 3, 1, 1)[0]
    return torch.maximum(torch.minimum(c, hi), lo)
def project(u, div):
    U = torch.fft.rfftn(u, dim=(1, 2, 3)); D = 1j * (K * U).sum(0) - torch.fft.rfftn(div - div.mean()); p = -D / K2; p[0, 0, 0] = 0
    return torch.fft.irfftn(U - 1j * K * p, s=(N, N, N), dim=(1, 2, 3))

lump = noise(5, 4)[0]
size = {'ball': .17, 'jet': .13, 'puff': .2}[kind]
inside = torch.sigmoid((size * (1 + .34 * lump) - R) * 60)
fuel = inside * (1 + .5 * noise(9, 3)[0]).clamp(0.1, 2.4); T = inside * 1.6; soot = inside * .15
u = P * 5 * inside + curl(noise(6, 3, 3)) * inside * .03
if kind == 'puff': fuel *= .35; T *= .5; soot = inside * .8
n = {'ball': 8, 'jet': 17, 'puff': 0}[kind]
fd = F.normalize(torch.randn(n, 3), dim=1); fv = fd * (.7 + 2.3 * torch.rand(n, 1) ** 1.6) * (1.25 if kind == 'jet' else 1); fp = fd * size * .6; fr = .016 + .04 * torch.rand(n) ** 2
edge = torch.sigmoid((.9 - R) * 30)
times = [LIFE * (i / (FRAMES - 1)) ** 1.7 for i in range(FRAMES)]; saved = []; t = 0.
while len(saved) < FRAMES:
    if t >= times[len(saved)]:
        d = lambda q: F.avg_pool3d(q[None, None], N // KEEP)[0, 0]
        saved.append(torch.stack([d(T), d(soot)]).numpy().astype(np.float16)); print(len(saved), f't {t:.2f} T {T.max():.2f} soot {soot.max():.2f} reach {float((R * (soot > .03)).max()):.2f} u {u.norm(dim=0).max():.1f}', flush=True); continue
    dt = min(.022, max(.002, 2.2 / N / max(1e-3, float(u.norm(dim=0).max()))), times[len(saved)] - t + 1e-5)
    q = advect(torch.stack([T, fuel, soot]), u, dt); u = advect(u, u, dt, False); T, fuel, soot = q[0].clamp(min=0), q[1].clamp(min=0), q[2].clamp(min=0)
    burn = torch.minimum(fuel, fuel * 7. * torch.sigmoid((T - .32) * 14) * dt)
    fuel = fuel - burn; T = T + burn * 2.1; soot = soot + burn * .75
    for i in range(n):
        if fp[i].norm() > .8: continue
        w = torch.exp(-(((P - fp[i][:, None, None, None]) ** 2).sum(0)) / fr[i] ** 2); h = math.exp(-t * (1.6 + 3 * (i % 3)))
        T = torch.maximum(T, w * 1.5 * h); soot = soot + w * dt * 13 * h; u = u + (fv[i][:, None, None, None] - u) * (w * .5); fp[i] += fv[i] * dt; fv[i] *= math.exp(-2.1 * dt)
    T = T - (T ** 3 * .9 + T * .75) * dt; T = T.clamp(min=0); soot = soot * math.exp(-.7 * dt)
    w = curl(u); m = w.norm(dim=0); g = torch.stack([(torch.roll(m, -1, 2 - i) - torch.roll(m, 1, 2 - i)) for i in range(3)]); g = g / (g.norm(dim=0) + 1e-4)
    u = u + torch.linalg.cross(g, w, dim=0) * (dt * 1.5 * 2 / N * 6)
    if t < .5: u = u + curl(noise(10, 3, 3)) * (T.clamp(0, 1) * dt * .5)
    u = project(u, burn / dt * 3.1) * edge * math.exp(-.55 * dt); q = None; t += dt
np.savez_compressed(out, f=np.stack(saved), times=np.array(times, np.float32))
