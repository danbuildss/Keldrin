# Original soundtrack for keldrin video A "By the numbers" (21 s), synthesised from scratch: no samples, no licensed music.
# Bright and rhythmic (video B is dark, C is calm). Cues follow a.html: hook (0.25-2.15), blue wipe (3.0), counters
# (4.85, 7.25, 9.65, 12.05; 1.2 s each, ticks follow the digits and slow down as they land), proof lines
# (14.7/15.55/16.4), end card (17.8), fade (20.5). Tempo 112 bpm.
import wave, numpy as np
SR = 44100; DUR = 21.0; N = int(SR * DUR)
t = np.arange(N) / SR
L = np.zeros(N); R = np.zeros(N)
rng = np.random.default_rng(5)
BEAT = 60 / 112

def env(start, a, h, r):
    e = np.zeros(N); s = int(start * SR)
    seg = np.concatenate([np.linspace(0, 1, max(int(a * SR), 1)), np.ones(int(h * SR)), np.linspace(1, 0, max(int(r * SR), 1)) ** 2])
    e[s:s + len(seg)] = seg[:max(0, N - s)]
    return e

def lowpass(x, fc):
    a = np.exp(-2 * np.pi * fc / SR); y = np.zeros_like(x); acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc; y[i] = acc
    return y

def tone(f, at, dur, amp, decay=6.0, harm=(1, .35, .12)):
    m = (t >= at) & (t < at + dur); x = np.zeros(N); tt = t[m] - at
    x[m] = sum(h * np.sin(2 * np.pi * f * (k + 1) * tt) for k, h in enumerate(harm)) * np.exp(-tt * decay) * amp
    return x

def kick(at, amp=0.5):
    tt = np.clip(t - at, 0, None); e = np.exp(-tt * 11) * (t >= at)
    return np.sin(2 * np.pi * np.cumsum(55 + 90 * np.exp(-tt * 35)) / SR) * e * amp

def hat(at, amp=0.05):
    m = (t >= at) & (t < at + 0.05); x = np.zeros(N); tt = t[m] - at
    x[m] = rng.standard_normal(m.sum()) * np.exp(-tt * 90) * amp
    return x

# 1. bright pad: Cmaj9 → Am9 → Fmaj9 → G6/9, lifting to C at the end card
chords = [(0.0, [261.63, 329.63, 392.0, 493.88]), (4.75, [220.0, 261.63, 329.63, 392.0]), (9.55, [174.61, 220.0, 261.63, 329.63]), (14.55, [196.0, 246.94, 293.66, 440.0]), (17.8, [261.63, 329.63, 392.0, 523.25, 659.25])]
pad = np.zeros(N)
for i, (s, fs) in enumerate(chords):
    end = chords[i + 1][0] + 0.5 if i + 1 < len(chords) else DUR
    for f in fs:
        e = env(s, 0.8 if i else 1.4, max(end - s - 0.8, 0), 1.3)
        for d in (-0.003, 0, 0.003):
            pad += np.sin(2 * np.pi * f * (1 + d) * t) * e * 0.03
pad = lowpass(pad, 2200)
L += pad * 0.95; R += pad * 1.05

# 2. groove from the blue wipe to the proof lines: soft kick on beats, hats on off-beats
b = 3.0
while b < 17.6:
    k = kick(b, 0.32); L += k; R += k
    h = hat(b + BEAT / 2, 0.035); L += h * 0.7; R += h * 1.3
    b += BEAT

# 3. hook: two plucks for "has a story", a brighter pair for "prove it", and the underline swish
for f, at in ((523.25, 0.3), (659.25, 0.5), (783.99, 1.6), (1046.5, 2.2)):
    p = tone(f, at, 0.9, 0.08, 5); L += p; R += p

# 4. blue wipe: whoosh + hit + sparkle
noise = rng.standard_normal(N)
sw = lowpass(noise * env(2.55, 0.45, 0.02, 0.15), 3500) * 0.3
L += sw * 0.85; R += sw * 1.15
hit = kick(3.0, 0.7) + lowpass(noise * env(3.0, 0.003, 0.02, 0.3), 1000) * 0.3
L += hit; R += hit
sp = tone(1567.98, 3.4, 1.2, 0.05, 3) + tone(2093.0, 3.45, 1.2, 0.035, 3); L += sp * 0.8; R += sp * 1.2

# 5. counters: ticks follow the digits (fast at first, slowing as the odometer lands), then a chord stab on landing
def ease(x): return 1 - 2 ** (-10 * x)
stabs = [[523.25, 659.25, 783.99], [440.0, 523.25, 659.25], [349.23, 440.0, 523.25], [392.0, 493.88, 587.33, 783.99]]
for k, (start, dur) in enumerate(((4.85, 1.2), (7.25, 1.2), (9.65, 1.2), (12.05, 1.2))):
    steps = 26; last = -1.0
    for i in range(1, steps + 1):  # tick when the counter advances by 1/26 of its value
        target = i / steps
        lo, hi = 0.0, 1.0
        for _ in range(30):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if ease(mid) < target else (lo, mid)
        at = start + hi * dur
        if at - last < 0.018: continue
        last = at
        c = tone(2400 + 600 * (i / steps), at, 0.03, 0.05, 160, (1,)); L += c * 0.9; R += c * 1.1
    land = start + dur * 0.62
    for f in stabs[k]:
        s = tone(f, land, 1.1, 0.06, 4.0); L += s; R += s
    sub = kick(land, 0.35); L += sub; R += sub

# 6. proof lines: three rising bell notes
for f, at in ((659.25, 14.7), (783.99, 15.55), (987.77, 16.4)):
    p = tone(f, at, 1.2, 0.08, 3.2, (1, .5, .2)); L += p * 0.9; R += p * 1.1

# 7. end card: impact, wide chord bell, tail
end = kick(17.8, 0.75) + lowpass(noise * env(17.8, 0.003, 0.02, 0.45), 900) * 0.3
L += end; R += end
for f, amp in ((523.25, .07), (659.25, .06), (783.99, .055), (1046.5, .045), (1318.5, .03)):
    bl = tone(f, 17.85, 2.8, amp, 1.3); L += bl * 0.9; R += bl * 1.1

master = env(0, 0.4, 19.8, 0.8)
L *= master; R *= master
peak = max(np.abs(L).max(), np.abs(R).max()); L = L / peak * 0.85; R = R / peak * 0.85
data = (np.stack([L, R], axis=1) * 32767).astype(np.int16)
with wave.open(__file__.replace("sound_a.py", "sound_a.wav"), "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(data.tobytes())
print("ok", data.shape)
