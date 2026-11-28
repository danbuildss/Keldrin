# Original soundtrack for keldrin video B "Ask the agent" (21 s), synthesised from scratch: no samples, no licensed music.
# Cues follow b.html: typing (0.9-3.3 s), send (3.55), keldrin flash (4.6), tool calls (4.95/5.25/5.55),
# four answer cards (6.45/7.85/9.25/10.65 + stamps), "Unknown…" (13.1), strike (14.85), command typing (16.45-17.25),
# end card (18.2), fade (20.5).
import wave, numpy as np
SR = 44100; DUR = 21.0; N = int(SR * DUR)
t = np.arange(N) / SR
L = np.zeros(N); R = np.zeros(N)
rng = np.random.default_rng(11)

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

def tone(f, at, dur, amp, decay=6.0, harm=(1, .3, .1)):
    m = (t >= at) & (t < at + dur)
    x = np.zeros(N); tt = t[m] - at
    x[m] = sum(h * np.sin(2 * np.pi * f * (k + 1) * tt) for k, h in enumerate(harm)) * np.exp(-tt * decay) * amp
    return x

def click(at, amp=0.18, f=3200):  # a soft key press: short filtered noise + a tiny tonal tick
    m = (t >= at) & (t < at + 0.03); x = np.zeros(N); tt = t[m] - at
    x[m] = (rng.standard_normal(m.sum()) * 0.6 + np.sin(2 * np.pi * f * tt)) * np.exp(-tt * 180) * amp
    return x

def thump(at, amp=0.6):
    tt = np.clip(t - at, 0, None); e = np.exp(-tt * 8) * (t >= at)
    f = 48 + 60 * np.exp(-tt * 28)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * e * amp

# 1. bed: a low, patient pad (Dm9 → Bbmaj7 → Fadd9 → C6), darker than video C; swells at the end card
chords = [(0.0, [146.83, 220.0, 261.63, 329.63]), (6.3, [116.54, 233.08, 293.66, 349.23]), (12.9, [174.61, 220.0, 261.63, 392.0]), (18.2, [130.81, 196.0, 261.63, 329.63, 440.0])]
pad = np.zeros(N)
for i, (s, fs) in enumerate(chords):
    end = chords[i + 1][0] + 0.6 if i + 1 < len(chords) else DUR
    for f in fs:
        e = env(s, 1.2 if i else 2.0, max(end - s - 1.2, 0), 1.6)
        for d in (-0.004, 0, 0.004):
            pad += np.sin(2 * np.pi * f * (1 + d) * t) * e * 0.035
pad = lowpass(pad, 1500)
L += pad * 0.95; R += pad * 1.05

# 2. typing: one key click per character, timed exactly like the on-screen text, panned slightly
def typing(t0, t1, n, pan):
    global L, R
    for k in range(1, n + 1):
        at = t0 + (t1 - t0) * k / n + rng.uniform(-0.006, 0.006)
        c = click(at, 0.10 + rng.uniform(0, 0.05), 2600 + rng.uniform(0, 1400))
        L += c * (1 - pan); R += c * (1 + pan)
typing(0.9, 3.3, len("Is NVDAc's NAV fresh, and is a dividend coming?"), -0.2)
typing(16.45, 17.25, len("claude mcp add --transport http keldrin keldrin.vercel.app/mcp"), 0.2)

# 3. send: a quick rising whoosh into the blue flash, then an impact
noise = rng.standard_normal(N)
sw = lowpass(noise * env(3.9, 0.65, 0.02, 0.12), 3000) * 0.35
L += sw * 0.9; R += sw * 1.1
send = tone(1318.5, 3.55, 0.25, 0.08, 18); L += send; R += send
hit = thump(4.6, 0.75) + lowpass(noise * env(4.6, 0.004, 0.02, 0.4), 800) * 0.35
L += hit; R += hit
shimmer = tone(1046.5, 4.65, 1.5, 0.05, 2.5) + tone(1567.98, 4.7, 1.5, 0.04, 2.5)
L += shimmer * 0.8; R += shimmer * 1.2

# 4. tool calls: three data blips
for k, at in enumerate((4.95, 5.25, 5.55)):
    b = tone(1760 + 220 * k, at, 0.12, 0.07, 30, (1, .2)); L += b * (1.2 - .2 * k); R += b * (.8 + .2 * k)

# 5. answer cards: a rising pluck per card (D minor pentatonic), a soft low pulse, and a bright stamp tick
plucks = [587.33, 698.46, 880.0, 1046.5]
for k, at in enumerate((6.45, 7.85, 9.25, 10.65)):
    p = tone(plucks[k], at, 1.2, 0.11, 4.5, (1, .45, .18)) + tone(plucks[k] / 2, at, 1.2, 0.05, 4.0)
    pan = (-0.25, 0.25, -0.25, 0.25)[k]
    L += p * (1 - pan); R += p * (1 + pan)
    th = thump(at, 0.25); L += th; R += th
    st = tone(2637.0, at + 0.8, 0.15, 0.05, 40, (1,)); L += st; R += st

# 6. "Unknown is a valid answer": everything drops to a sub hit, then the strike is a short downward sweep
drop = thump(13.1, 0.55); L += drop; R += drop
m = (t >= 14.85) & (t < 15.3); tt = t[m] - 14.85
sweep = np.zeros(N); sweep[m] = np.sin(2 * np.pi * (900 * tt - 700 * tt * tt)) * np.exp(-tt * 9) * 0.09
L += sweep; R += sweep

# 7. "12 tools": a two-note lift
for f, at in ((783.99, 15.9), (987.77, 16.1)):
    p = tone(f, at, 0.8, 0.08, 5); L += p; R += p

# 8. end card: impact, open chord bell, gentle tail
end = thump(18.2, 0.7) + lowpass(noise * env(18.2, 0.004, 0.02, 0.5), 900) * 0.3
L += end; R += end
for f, amp in ((523.25, .07), (659.25, .06), (783.99, .055), (1046.5, .045)):
    b = tone(f, 18.25, 2.6, amp, 1.4); L += b * 0.9; R += b * 1.1
tail = tone(1318.5, 19.4, 1.6, 0.035, 2.0); L += tail; R += tail

master = env(0, 0.6, 19.6, 0.8)
L *= master; R *= master
peak = max(np.abs(L).max(), np.abs(R).max()); L = L / peak * 0.85; R = R / peak * 0.85
data = (np.stack([L, R], axis=1) * 32767).astype(np.int16)
with wave.open(__file__.replace("sound_b.py", "sound_b.wav"), "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(data.tobytes())
print("ok", data.shape)
