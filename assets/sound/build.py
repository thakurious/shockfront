"""Builds public/sfx/bank.bin from recordings that are not in this repository (see README.md here).

    uv run --with numpy --with scipy --with soundfile python build.py RAW_DIR OUT_DIR [GENERATED_DIR]

Every cue is a few recordings laid over each other: a crack, a body, a tail, some machinery. Each layer is
(name, start s, length s, level dB, {hp, lp, semi, at, fade, pan}). Several variants of a cue are made so nothing repeats exactly.
"""
import sys, os, json, struct, subprocess, tempfile, numpy as np, soundfile as sf
from scipy.signal import butter, sosfiltfilt, sosfilt, resample_poly, resample
from math import gcd
RAW, OUT = sys.argv[1], sys.argv[2]; GEN = sys.argv[3] if len(sys.argv) > 3 else None
SR = 48000; cache = {}
def src(n):
    if n not in cache:
        base = GEN if n.startswith('sfx_') else RAW
        f = next(os.path.join(base, x) for x in sorted(os.listdir(base)) if x.rsplit('.', 1)[0] == n)
        x, sr = sf.read(f, always_2d=True, dtype='float32'); x = x[:, :2]; g = gcd(sr, SR)
        if sr != SR: x = resample_poly(x, SR // g, sr // g, axis=0).astype('float32')
        if x.shape[1] == 1: x = np.repeat(x, 2, 1)
        cache[n] = x - x.mean(0)
    return cache[n]
def filt(x, lo=None, hi=None, order=2):
    if lo: x = sosfiltfilt(butter(order, lo, 'high', fs=SR, output='sos'), x, axis=0)
    if hi: x = sosfiltfilt(butter(order, min(hi, SR * .49), 'low', fs=SR, output='sos'), x, axis=0)
    return x
def kweight(x):
    # Close enough to the broadcast loudness curve: less bass, a little more top.
    x = sosfilt(butter(2, 60, 'high', fs=SR, output='sos'), x, axis=0); return x + .58 * sosfilt(butter(1, 1700, 'high', fs=SR, output='sos'), x, axis=0)
def loud(x, win=.1):
    n = int(SR * win); e = (kweight(x) ** 2).mean(1); c = np.concatenate([[0], np.cumsum(e)]); w = (c[n:] - c[:-n]) / n if len(c) > n else np.array([e.mean()]); return 10 * np.log10(w.max() + 1e-12)
def cut(n, at, dur, o, snap=True):
    x = src(n); i = int(at * SR)
    if snap and at >= 0:
        # Start right on the attack nearest to where the note says.
        w = np.abs(x[max(0, i - 2400):i + 9600]).max(1); p = w.max(); k = np.argmax(w > p * .12) if p > 0 else 0; i = max(0, max(0, i - 2400) + k - 96)
    semi = o.get('semi', 0); r = 2 ** (semi / 12); y = x[i:i + int(dur * SR * r)].copy()
    if semi: y = resample(y, int(len(y) / r), axis=0)
    y = filt(y, o.get('hp', 25), o.get('lp')); m = max(1, int(.0015 * SR)); y[:m] *= np.linspace(0, 1, m)[:, None]
    f = min(len(y), int(SR * o.get('fade', dur * .5))); y[-f:] *= (np.cos(np.linspace(0, np.pi, f)) * .5 + .5)[:, None]
    return y / (np.abs(y).max() + 1e-9)
def mix(layers, drive=1.6):
    parts = []
    for n, at, dur, db, *o in layers:
        o = o[0] if o else {}; y = cut(n, at, dur, o) * 10 ** (db / 20); d = int(o.get('at', 0) * SR); parts.append((d, y))
    N = max(d + len(y) for d, y in parts); m = np.zeros((N, 2))
    for d, y in parts: m[d:d + len(y)] += y
    m /= np.abs(m).max() + 1e-9
    m = np.tanh(m * drive) / np.tanh(drive)
    # Trim what can't be heard.
    e = np.abs(m).max(1); last = np.nonzero(e > .0015)[0]; m = m[:last[-1] + 1] if len(last) else m; f = min(len(m), 480); m[-f:] *= np.linspace(1, 0, f)[:, None]
    return m
def level(m, target):
    g = 10 ** ((target - loud(m)) / 20); m = m * g; p = np.abs(m).max()
    if p > .89: m = np.tanh(m / p * min(p, 2.2)) ; m *= .89 / np.abs(m).max()
    return m
PAD = .15
def loop(layers, dur, target=-20, xf=1.2):
    """A bed with no seam: the end is folded over the start, and a little of each is repeated outside the loop points."""
    n = int(dur * SR); f = int(xf * SR); m = np.zeros((n + f, 2))
    for name, at, db, *o in layers:
        o = o[0] if o else {}; semi = o.get('semi', 0); r = 2 ** (semi / 12); x = src(name); i = int(at * SR); need = int((n + f) * r); y = x[i:i + need]
        while len(y) < need: y = np.concatenate([y[:-f] if len(y) > 2 * f else y, x[i:i + need]])[:need]
        if semi: y = resample(y, n + f, axis=0)
        y = filt(y[:n + f], o.get('hp', 25), o.get('lp')); m += y / (np.sqrt((y ** 2).mean()) + 1e-9) * 10 ** (db / 20)
    # Even out slow swells so the turn-over can't be heard as a breath.
    e = np.sqrt(filt((m ** 2).mean(1, keepdims=True), None, .35, 1).clip(1e-9)); m = m / e ** .7
    k = np.linspace(0, np.pi / 2, f)[:, None]; m[:f] = m[:f] * np.sin(k) + m[n:n + f] * np.cos(k); m = m[:n]; p = int(PAD * SR); m = np.concatenate([m[-p:], m, m[:p]])
    m *= 10 ** ((target - loud(m, .4)) / 20); pk = np.abs(m).max(); return m if pk < .95 else np.tanh(m / pk * 1.3) * .93 / np.tanh(1.3)

exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cues.py')).read())
# The generated layers are an extra: without them every cue still stands on its recordings.
made = {x.rsplit('.', 1)[0] for x in os.listdir(GEN)} if GEN else set()
keep = lambda l: [t for t in l if not t[0].startswith('sfx_') or t[0] in made]
CUES = {n: (k, keep(r[0]), *r[1:]) if k == 'loop' else (k, [keep(v) for v in r[0]], *r[1:]) for n, (k, *r) in CUES.items()}

items, blob, report = [], b'', []
def enc(m, mono, rate):
    with tempfile.TemporaryDirectory() as d:
        sf.write(d + '/a.wav', m.mean(1) if mono else m, SR, subtype='PCM_24')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', d + '/a.wav', '-c:a', 'libopus', '-b:a', rate, '-vbr', 'on', '-application', 'audio', '-map_metadata', '-1', d + '/a.ogg'], check=True)
        return open(d + '/a.ogg', 'rb').read()
if os.environ.get('WAV'): os.makedirs(os.environ['WAV'], exist_ok=True)
for name, (kind, *rest) in CUES.items():
    outs = []
    if kind == 'loop': layers, dur, target, stereo = rest; outs = [loop(layers, dur, target)]
    else: variants, target, stereo = rest; outs = [level(mix(v), target) for v in variants]
    for i, m in enumerate(outs):
        b = enc(m, not stereo, ('160k' if stereo else '112k')); items.append(dict(n=name, o=len(blob), l=len(b), **({'loop': round(len(m) / SR - 2 * PAD, 5), 'pad': PAD} if kind == 'loop' else {}))); blob += b
        if os.environ.get('WAV'): sf.write(f"{os.environ['WAV']}/{name}_{i}.wav", m, SR)
        report.append((name, i, len(m) / SR, loud(m), 20 * np.log10(np.abs(m).max()), len(b)))
head = json.dumps(items, separators=(',', ':')).encode(); os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, 'bank.bin'), 'wb').write(struct.pack('<I', len(head)) + head + blob)
for r in report: print('%-14s %d %6.2fs loud %6.1f peak %5.1f %6d' % r)
print(len(items), 'sounds', sum(r[2] for r in report), 's', len(blob) / 1e6, 'MB')
