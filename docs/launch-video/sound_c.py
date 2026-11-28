# Original soundtrack for keldrin video C (18 s), synthesised from scratch: no samples, no licensed music.
import wave, numpy as np
SR = 44100; DUR = 18.0; N = int(SR * DUR)
t = np.arange(N) / SR
L = np.zeros(N); R = np.zeros(N)
rng = np.random.default_rng(7)

def env(start, attack, hold, release):
    e = np.zeros(N); s = int(start * SR); a = int(attack * SR); h = int(hold * SR); r = int(release * SR)
    seg = np.concatenate([np.linspace(0, 1, max(a, 1)), np.ones(h), np.linspace(1, 0, max(r, 1)) ** 2])
    e[s:s + len(seg)] = seg[: max(0, N - s)]
    return e

def lowpass(x, cutoff):
    a = np.exp(-2 * np.pi * cutoff / SR); y = np.zeros_like(x); acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc; y[i] = acc
    return y

def note(f, start, dur, amp, attack=0.6, release=1.2, detune=0.003):
    e = env(start, attack, max(dur - attack, 0), release)
    sig = np.zeros(N)
    for d in (-detune, 0, detune):
        ph = 2 * np.pi * f * (1 + d) * t
        sig += np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.12 * np.sin(3 * ph)
    return sig * e * amp / 3

# pad: Am9 -> Fmaj7 -> Cadd9 -> Gsus, then a bright C major lift for the logo
chords = [(0.0, [220.0, 261.63, 329.63, 493.88]), (3.4, [174.61, 220.0, 261.63, 329.63]),
          (6.8, [130.81, 196.0, 261.63, 293.66]), (10.2, [196.0, 246.94, 293.66, 392.0]),
          (13.25, [261.63, 329.63, 392.0, 523.25])]
pad = np.zeros(N)
for i, (s, fs) in enumerate(chords):
    end = chords[i + 1][0] + 0.8 if i + 1 < len(chords) else DUR
    for k, f in enumerate(fs):
        pad += note(f, s, end - s, 0.055, attack=0.9 if i else 1.6, release=1.4)
pad = lowpass(pad, 1800)
master = env(0, 1.2, 15.6, 1.2)  # global fade in/out
L += pad * 0.95; R += pad * 1.05

def thump(at, amp=0.45):  # soft low pulse when a line lands
    e = np.exp(-np.clip(t - at, 0, None) * 9) * (t >= at)
    f = 55 + 40 * np.exp(-np.clip(t - at, 0, None) * 30)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * e * amp

def tick(at, f=2600, amp=0.12):
    e = np.exp(-np.clip(t - at, 0, None) * 60) * (t >= at)
    return np.sin(2 * np.pi * f * t) * e * amp

def chime(at, fs, amp=0.10, decay=3.0):
    e = np.exp(-np.clip(t - at, 0, None) * decay) * (t >= at)
    return sum(np.sin(2 * np.pi * f * t) * (0.6 ** k) for k, f in enumerate(fs)) * e * amp

for at in (1.1, 3.5, 5.7, 7.7):
    s = thump(at); L += s; R += s
for at, pan in ((10.35, .7), (10.85, 1.3), (11.35, .7), (11.85, 1.3)):
    s = tick(at, 2400 + 300 * pan); L += s * (2 - pan); R += s * pan
c = chime(8.9, [1318.5, 1975.5]); L += c; R += c

# whoosh into the blue takeover, then an impact and a shimmer for the logo
noise = rng.standard_normal(N)
sw = env(12.5, 0.7, 0.05, 0.25)
swoosh = lowpass(noise * sw, 2500) * 0.35
L += swoosh * 0.9; R += swoosh * 1.1
boom = thump(13.25, 0.7) + lowpass(noise * env(13.25, 0.005, 0.02, 0.35), 900) * 0.4
L += boom; R += boom
sh = chime(13.45, [1046.5, 1568.0, 2093.0], 0.07, 1.6); L += sh * 0.8; R += sh * 1.2
bell = chime(16.0, [880.0, 1320.0, 1760.0], 0.08, 1.2); L += bell; R += bell
tail = chime(16.75, [659.25, 987.77], 0.05, 1.5); L += tail; R += tail

L *= master; R *= master
peak = max(np.abs(L).max(), np.abs(R).max()); L = L / peak * 0.85; R = R / peak * 0.85
data = (np.stack([L, R], axis=1) * 32767).astype(np.int16)
with wave.open(__file__.replace("sound_c.py", "sound_c.wav"), "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(data.tobytes())
print("ok", data.shape)
