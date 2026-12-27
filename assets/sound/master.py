"""Turns the chosen takes into public/music: trims, fades, sets them all to the same loudness, and packs them as Opus.

    uv run --with numpy --with scipy --with soundfile python master.py TAKES_DIR ../../public/music
"""
import json, os, re, subprocess, sys, tempfile, numpy as np, soundfile as sf
from scipy.signal import butter, sosfiltfilt
from picks import PICKS

TAKES, OUT = sys.argv[1:3]; os.makedirs(OUT, exist_ok=True)

def loudness(path):
    err = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(json.loads(re.findall(r'\{[^{}]*\}', err)[-1])['input_i'])

def join(x, sr, parts):
    """The parts, end to end, with a cut too short to hear as a fade and too long to click."""
    n, out = int(.012 * sr), None
    for a, b in parts:
        y = x[max(0, int(a * sr) - n):int(b * sr)].copy(); up = np.linspace(0, 1, n)[:, None]
        if out is None: out = y; continue
        out[-n:] = out[-n:] * (1 - up) + y[:n] * up; out = np.concatenate([out, y[n:]])
    return out

def even(x, sr):
    """Halve the slow swings in level, over about eight seconds, so the shape stays but nothing sinks out of hearing."""
    step = sr // 4; k = len(x) // step
    e = 10 * np.log10((x[:k * step].reshape(k, -1) ** 2).mean(1) + 1e-9)
    e = np.maximum(e, np.median(e) - 30); w = np.hanning(33); w /= w.sum()
    slow = np.convolve(np.pad(e, 16, 'edge'), w, 'valid'); g = np.clip((np.median(slow) - slow) * .55, -7, 9)
    return x * 10 ** (np.interp(np.arange(len(x)), (np.arange(k) + .5) * step, g) / 20)[:, None]

for name, (take, parts, lufs, ride) in PICKS.items():
    x, sr = sf.read(f'{TAKES}/{take}.flac', always_2d=True, dtype='float64')
    x = sosfiltfilt(butter(2, 28, 'high', fs=sr, output='sos'), x, axis=0)
    # Keep the deep end in the middle, where it survives any speaker.
    mid, side = x.mean(1), (x[:, 0] - x[:, 1]) / 2
    side = sosfiltfilt(butter(2, 140, 'high', fs=sr, output='sos'), side)
    x = join(np.stack([mid + side, mid - side], 1), sr, parts)
    if ride: x = even(x, sr)
    i, o = int(.02 * sr), int(1.5 * sr)
    x[:i] *= np.linspace(0, 1, i)[:, None]; x[-o:] *= np.cos(np.linspace(0, np.pi / 2, o))[:, None]
    with tempfile.NamedTemporaryFile(suffix='.wav') as t:
        sf.write(t.name, x / abs(x).max() * .9, sr, subtype='FLOAT')
        gain = lufs - loudness(t.name)
        # The limiter only ever touches the odd drum hit.
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', t.name, '-af', f'volume={gain:.2f}dB,alimiter=limit=0.84:level=false:attack=4:release=120,aresample=48000', '-c:a', 'libopus', '-b:a', '144k', '-vbr', 'on', f'{OUT}/{name}.ogg'], check=True)
    print(f'{name:10s} {take:18s} {len(x) / sr:5.0f} s  {gain:+5.1f} dB  {os.path.getsize(f"{OUT}/{name}.ogg") / 1e6:.1f} MB', flush=True)
