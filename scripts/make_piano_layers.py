#!/usr/bin/env python3
"""make_piano_layers.py — render the velocity-layered grand-piano kit
(§3j) from the VCSL Kawai Grand Piano set.

Why: the §3i kit is one voice (TimGM6mb Electric Piano 1) rendered at a
single fixed velocity (76); every dynamic in playback is pure gain on
that one sample, so a soft strike and a hard strike are the same tone at
different volumes. Stephan picked a real layered piano instead: the
Versilian Community Sample Library (VCSL) Kawai Grand Piano — four
recorded velocity layers per note, CC0.

Source verification (done firsthand against the canonical repo,
github.com/sgossner/VCSL, before any of this was built):
  * Licence: the repo's LICENSE file is CC0 1.0 Universal; the README
    states the library is public domain, no credit required. We credit
    it anyway (manifest + README) — house practice.
  * Layers: the Sustains folder holds v1..v4 files per sampled note —
    four velocity layers. VCSL's own auto-generated SFZ (the repo's
    `sfz` branch, "Grand Piano, Kawai.sfz") maps them, uniformly across
    the LEARN songs' range, as v1: vel 0-54, v2: 55-83, v3: 84-106,
    v4: 107-127. Those splits are the manifest's "layerBounds".
  * Naming trap: the file names' octave numbers sit one BELOW the
    sounding pitch (the file named C4 sounds at MIDI 72 — measured
    523 Hz, and the SFZ's pitch_keycenter for it is 72). Trust the
    SFZ keycenters, never the file names.
  * Coverage: the set is sampled on a sparse grid (keycenters 36, 39,
    42, 45, 48, 50, 52, 54, 56, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76,
    78 in range). Every pitch the five LEARN songs strike (38 pitches,
    MIDI 36-78) lies within ONE semitone of a keycenter that has all
    four layers, so every rendered note below is at most a 1-semitone
    offline shift of a real recording — inside the shift census's
    2-semitone bound with room to spare. Files missing a layer exist
    only outside the songs' range (keycenters 22/83/102/103).
  * Format: 44.1 kHz / 16-bit / stereo sustains, 8-20 s, natural
    dynamics NOT normalised (keycenter 72 peaks: v1 0.007, v2 0.049,
    v3 0.205, v4 0.513). The kit re-imposes level from the velocity
    lane exactly as it did for the e-piano kit (see below), so the
    layers contribute TIMBRE; each layer is peak-normalised to the kit
    standard like every other kit sample.
  * §3m extension (2026-12-10): keycenters 80 (G#4) and 84 (C5) added
    from the same SFZ (regions lokey 80-81 / 84-85, pitch_keycenter
    80 / 84, per-layer tunes 0/-1/-13/-18 and 0/+1/-1/-2 cents,
    offsets 0) so the Moonlight 3rd movement's written pitches 79-85
    have native samples. Coverage: 79->78, 80->80, 81->80, 84->84,
    85->84 — every new pitch within one semitone of its keycenter,
    same bound as the rest of the kit. Kit completion (v1.3.1, same
    day): pitches 51, 53 and 77 — also struck by the 3rd movement —
    gained native layers too (51->50, 53->52, 77->76), so every
    pitch the song strikes is layered, none rate-shifted.
  * §3l extension (2026-12-03): keycenters 30 (F#0) and 33 (A0) added
    from the same SFZ (regions lokey 29-31 / 32-34, pitch_keycenter
    30 / 33, per-layer tunes +2/-2/-1/-4 and +6/+1/-6/-6 cents,
    offsets 0) so Moonlight's WRITTEN bass pitches 30-35 have native
    samples. Until §3l the kit stopped at 36 and the sequential
    Moonlight reference (which states the bass as written, undoing
    the old keygroup displacement) would have bent those notes
    +1..+6 semitones at playback rate. Coverage: 30->30, 31->30,
    32->33, 33->33, 34->33, 35->36 — every new pitch within one
    semitone of its keycenter, same bound as the rest of the kit.

Recipe (the shipped kit's conventions, same as make_kit_notes.py):
  * Per struck pitch and layer: take the SFZ region's source file,
    shift by (pitch - keycenter) semitones plus the SFZ's per-layer
    tune correction (cents), stereo -> mono (channel mean), resample
    to 48 kHz.
  * Slice 1.5 s at the detected onset (relative threshold, honouring
    the SFZ `offset` where one is set), damp exp(-t / 0.38 s),
    peak-normalise to 0.55. 48 kHz, mono, 16-bit WAV.
  * Every render is pitch-verified (HPS) against its target note
    before the script reports success.

Outputs (into web/samples/):
  * <base>_v1..v4.wav for every struck pitch (38 pitches x 4 layers);
    base names follow the existing kit (mel_*, bass_*, plus the new
    bass_ds1 / bass_f1 / mel_fs3 for struck pitches that had no
    exact-note file).
  * Every pitched base file (the mel_*/bass_*/hook_* one-shots the
    pads and the noteSamples map point at) re-rendered from layer 3
    in the grand's voice, so pad strikes and unlayered fallbacks sound
    the same instrument. Drums and the stab chord are untouched.
  * With --manifest: samples/manifest.json gains "noteLayers"
    (pitch -> [v1..v4 sample names]), "layerBounds" [54, 83, 106,
    127], mix entries for the new files, and the VCSL credit.

    python3 scripts/make_piano_layers.py --src /path/to/vcsl-sustains \
        --out web/samples [--manifest web/samples/manifest.json]

--src expects the VCSL sustain files under their original names (the
KC_TABLE below carries them). Requires: numpy, scipy.
"""
from __future__ import annotations

import argparse
import json
import sys
import wave
from pathlib import Path

import numpy as np
from scipy.signal import resample

SR_IN = 44100
SR_OUT = 48000
DUR = 1.5
PEAK = 0.55
TAU = 0.38
LAYER_BOUNDS = [54, 83, 106, 127]  # hivel per layer, from VCSL's SFZ

# keycenter -> layer -> (source file, tune cents, offset samples).
# Transcribed from VCSL's "Grand Piano, Kawai.sfz" (sfz branch).
KC_TABLE = {
    30: {1: ("GPiano_sus_F#0_v1_rr1_Player.wav", 2, 0), 2: ("GPiano_sus_F#0_v2_rr1_Player.wav", -2, 0), 3: ("GPiano_sus_F#0_v3_rr1_Player.wav", -1, 0), 4: ("GPiano_sus_F#0_v4_rr1_Player.wav", -4, 0)},
    33: {1: ("GPiano_sus_A0_v1_rr1_Player.wav", 6, 0), 2: ("GPiano_sus_A0_v2_rr1_Player.wav", 1, 0), 3: ("GPiano_sus_A0_v3_rr1_Player.wav", -6, 0), 4: ("GPiano_sus_A0_v4_rr1_Player.wav", -6, 0)},
    36: {1: ("GPiano_sus_C1_v1_rr1_Player.wav", 14, 0), 2: ("GPiano_sus_C1_v2_rr1_Player.wav", 3, 0), 3: ("GPiano_sus_C1_v3_rr1_Player.wav", -1, 0), 4: ("GPiano_sus_C1_v4_rr1_Player.wav", -2, 0)},
    39: {1: ("GPiano_sus_D#1_v1_rr1_Player.wav", 8, 0), 2: ("GPiano_sus_D#1_v2_rr1_Player.wav", 6, 29), 3: ("GPiano_sus_D#1_v3_rr1_Player.wav", 2, 0), 4: ("GPiano_sus_D#1_v4_rr1_Player.wav", 1, 0)},
    42: {1: ("GPiano_sus_F#1_v1_rr1_Player.wav", 1, 0), 2: ("GPiano_sus_F#1_v2_rr1_Player.wav", 0, 0), 3: ("GPiano_sus_F#1_v3_rr1_Player.wav", -4, 0), 4: ("GPiano_sus_F#1_v4_rr1_Player.wav", -5, 0)},
    45: {1: ("GPiano_sus_A1_v1_rr1_Player.wav", 5, 0), 2: ("GPiano_sus_A1_v2_rr1_Player.wav", 3, 8), 3: ("GPiano_sus_A1_v3_rr1_Player.wav", 0, 0), 4: ("GPiano_sus_A1_v4_rr1_Player.wav", 0, 0)},
    48: {1: ("GPiano_sus_C2_v1_rr1_Player.wav", 8, 13), 2: ("GPiano_sus_C2_v2_rr1_Player.wav", 1, 0), 3: ("GPiano_sus_C2_v3_rr1_Player.wav", -12, 0), 4: ("GPiano_sus_C2_v4_rr1_Player.wav", -10, 0)},
    50: {1: ("GPiano_sus_D2_v1_rr1_Player.wav", 5, 0), 2: ("GPiano_sus_D2_v2_rr1_Player.wav", 3, 0), 3: ("GPiano_sus_D2_v3_rr1_Player.wav", -3, 0), 4: ("GPiano_sus_D2_v4_rr1_Player.wav", -4, 0)},
    52: {1: ("GPiano_sus_E2_v1_rr1_Player.wav", 5, 0), 2: ("GPiano_sus_E2_v2_rr1_Player.wav", 5, 0), 3: ("GPiano_sus_E2_v3_rr1_Player.wav", 0, 0), 4: ("GPiano_sus_E2_v4_rr1_Player.wav", -2, 0)},
    54: {1: ("GPiano_sus_F#2_v1_rr1_Player.wav", 1, 0), 2: ("GPiano_sus_F#2_v2_rr1_Player.wav", 2, 0), 3: ("GPiano_sus_F#2_v3_rr1_Player.wav", -4, 0), 4: ("GPiano_sus_F#2_v4_rr1_Player.wav", -5, 0)},
    56: {1: ("GPiano_sus_G#2_v1_rr1_Player.wav", 0, 0), 2: ("GPiano_sus_G#2_v2_rr1_Player.wav", 3, 0), 3: ("GPiano_sus_G#2_v3_rr1_Player.wav", -4, 0), 4: ("GPiano_sus_G#2_v4_rr1_Player.wav", -5, 0)},
    58: {1: ("GPiano_sus_A#2_v1_rr1_Player.wav", 4, 0), 2: ("GPiano_sus_A#2_v2_rr1_Player.wav", 5, 9), 3: ("GPiano_sus_A#2_v3_rr1_Player.wav", -1, 0), 4: ("GPiano_sus_A#2_v4_rr1_Player.wav", -7, 0)},
    60: {1: ("GPiano_sus_C3_v1_rr1_Player.wav", 4, 0), 2: ("GPiano_sus_C3_v2_rr1_Player.wav", 4, 0), 3: ("GPiano_sus_C3_v3_rr1_Player.wav", 0, 500), 4: ("GPiano_sus_C3_v4_rr1_Player.wav", -3, 500)},
    62: {1: ("GPiano_sus_D3_v1_rr1_Player.wav", 7, 31), 2: ("GPiano_sus_D3_v2_rr1_Player.wav", 7, 0), 3: ("GPiano_sus_D3_v3_rr1_Player.wav", 0, 0), 4: ("GPiano_sus_D3_v4_rr1_Player.wav", -2, 0)},
    64: {1: ("GPiano_sus_E3_v1_rr1_Player.wav", -1, 0), 2: ("GPiano_sus_E3_v2_rr1_Player.wav", 7, 0), 3: ("GPiano_sus_E3_v3_rr1_Player.wav", -3, 0), 4: ("GPiano_sus_E3_v4_rr1_Player.wav", -3, 0)},
    66: {1: ("GPiano_sus_F#3_v1_rr1_Player.wav", 4, 0), 2: ("GPiano_sus_F#3_v2_rr1_Player.wav", 6, 0), 3: ("GPiano_sus_F#3_v3_rr1_Player.wav", 1, 0), 4: ("GPiano_sus_F#3_v4_rr1_Player.wav", -2, 0)},
    68: {1: ("GPiano_sus_G#3_v1_rr1_Player.wav", 3, 21), 2: ("GPiano_sus_G#3_v2_rr1_Player.wav", 3, 0), 3: ("GPiano_sus_G#3_v3_rr1_Player.wav", -2, 0), 4: ("GPiano_sus_G#3_v4_rr1_Player.wav", -5, 0)},
    70: {1: ("GPiano_sus_A#3_v1_rr1_Player.wav", 18, 0), 2: ("GPiano_sus_A#3_v2_rr1_Player.wav", 8, 0), 3: ("GPiano_sus_A#3_v3_rr1_Player.wav", -8, 500), 4: ("GPiano_sus_A#3_v4_rr1_Player.wav", -13, 500)},
    72: {1: ("GPiano_sus_C4_v1_rr1_Player.wav", 4, 0), 2: ("GPiano_sus_C4_v2_rr1_Player.wav", 4, 0), 3: ("GPiano_sus_C4_v3_rr1_Player.wav", 1, 0), 4: ("GPiano_sus_C4_v4_rr1_Player.wav", -2, 0)},
    74: {1: ("GPiano_sus_D4_v1_rr1_Player.wav", 1, 0), 2: ("GPiano_sus_D4_v2_rr1_Player.wav", 1, 0), 3: ("GPiano_sus_D4_v3_rr1_Player.wav", -3, 0), 4: ("GPiano_sus_D4_v4_rr1_Player.wav", -8, 0)},
    76: {1: ("GPiano_sus_E4_v1_rr1_Player.wav", 3, 0), 2: ("GPiano_sus_E4_v2_rr1_Player.wav", 3, 0), 3: ("GPiano_sus_E4_v3_rr1_Player.wav", -1, 0), 4: ("GPiano_sus_E4_v4_rr1_Player.wav", -6, 0)},
    78: {1: ("GPiano_sus_F#4_v1_rr1_Player.wav", 13, 15), 2: ("GPiano_sus_F#4_v2_rr1_Player.wav", 12, 0), 3: ("GPiano_sus_F#4_v3_rr1_Player.wav", -2, 0), 4: ("GPiano_sus_F#4_v4_rr1_Player.wav", -5, 0)},
    80: {1: ("GPiano_sus_G#4_v1_rr1_Player.wav", 0, 0), 2: ("GPiano_sus_G#4_v2_rr1_Player.wav", -1, 0), 3: ("GPiano_sus_G#4_v3_rr1_Player.wav", -13, 0), 4: ("GPiano_sus_G#4_v4_rr1_Player.wav", -18, 0)},
    84: {1: ("GPiano_sus_C5_v1_rr1_Player.wav", 0, 0), 2: ("GPiano_sus_C5_v2_rr1_Player.wav", 1, 0), 3: ("GPiano_sus_C5_v3_rr1_Player.wav", -1, 0), 4: ("GPiano_sus_C5_v4_rr1_Player.wav", -2, 0)},
}

# pitch -> covering keycenter, from the SFZ regions' lokey/hikey spans.
COVER = {
    30: 30, 31: 30, 32: 33, 33: 33, 34: 33, 35: 36,
    36: 36, 37: 36, 38: 39, 39: 39, 40: 39, 41: 42, 42: 42, 43: 42,
    44: 45, 45: 45, 46: 45, 47: 48, 48: 48, 49: 48, 50: 50, 51: 50,
    52: 52, 53: 52, 54: 54, 55: 54, 56: 56, 57: 56, 58: 58, 59: 58,
    60: 60, 61: 60, 62: 62, 63: 62, 64: 64, 65: 64, 66: 66, 67: 66,
    68: 68, 69: 68, 70: 70, 71: 70, 72: 72, 73: 72, 74: 74, 75: 74,
    76: 76, 77: 76, 78: 78, 79: 78, 80: 80, 81: 80, 84: 84, 85: 84,
}

# Every pitch the five LEARN songs strike (references.js, references +
# start states) -> the kit base name its layer files hang off.
STRUCK_BASE = {
    30: "bass_fs0", 32: "bass_gs0", 33: "bass_a0", 34: "bass_as0",
    35: "bass_b0",
    36: "bass_c1", 37: "bass_cs1", 38: "bass_ds1", 40: "bass_e1",
    41: "bass_f1", 42: "bass_fs1", 43: "bass_g1", 44: "bass_gs1",
    45: "bass_a1", 46: "bass_as1", 47: "bass_b1", 48: "bass_c2",
    49: "bass_cs2", 50: "bass_d2", 51: "bass_ds2", 52: "bass_e2",
    53: "mel_f3", 54: "mel_fs3",
    55: "mel_g3", 56: "mel_gs3", 57: "mel_a3", 58: "mel_as3",
    59: "mel_b3", 60: "mel_c4", 61: "mel_cs4", 62: "mel_d4",
    63: "mel_ds4", 64: "mel_e4", 65: "mel_f4", 66: "mel_fs4",
    67: "mel_g4", 68: "mel_gs4", 69: "mel_a4", 71: "mel_b4",
    72: "mel_c5", 73: "mel_cs5", 74: "mel_d5", 75: "mel_ds5",
    76: "mel_e5", 77: "mel_f5", 78: "mel_fs5", 79: "mel_g5",
    80: "mel_gs5", 81: "mel_a5", 85: "mel_cs6",
}

# Every pitched base file in the kit (pads + noteSamples targets),
# re-rendered from layer 3 so the whole pitched kit speaks grand.
ALL_BASES = {
    "bass_fs0": 30, "bass_gs0": 32, "bass_a0": 33, "bass_as0": 34,
    "bass_b0": 35,
    "bass_c1": 36, "bass_cs1": 37, "bass_ds1": 38, "bass_e1": 40,
    "bass_f1": 41, "bass_fs1": 42, "bass_g1": 43, "bass_gs1": 44,
    "bass_a1": 45, "bass_as1": 46, "bass_b1": 47, "bass_c2": 48,
    "bass_cs2": 49, "bass_d2": 50, "bass_ds2": 51, "bass_e2": 52,
    "mel_f3": 53, "mel_fs3": 54,
    "mel_g3": 55, "mel_gs3": 56, "mel_a3": 57, "mel_as3": 58,
    "mel_b3": 59, "mel_c4": 60, "mel_cs4": 61, "mel_d4": 62,
    "mel_ds4": 63, "mel_e4": 64, "mel_f4": 65, "mel_fs4": 66,
    "mel_g4": 67, "mel_gs4": 68, "mel_a4": 69, "mel_as4": 70,
    "mel_b4": 71, "mel_c5": 72, "mel_cs5": 73, "mel_d5": 74,
    "mel_ds5": 75, "mel_e5": 76, "mel_f5": 77, "mel_fs5": 78,
    "mel_g5": 79, "mel_gs5": 80, "mel_a5": 81, "mel_cs6": 85,
    "hook_e4": 64, "hook_fs4": 66, "hook_gs4": 68,
}

NEW_BASE_GAIN = {"bass_ds1": 0.5, "bass_f1": 0.5, "mel_fs3": 0.42,
                 "bass_fs0": 0.5, "bass_gs0": 0.5, "bass_a0": 0.5,
                 "bass_as0": 0.5, "bass_b0": 0.5}


def read_mono(path):
    with wave.open(str(path), "rb") as w:
        sr, n = w.getframerate(), w.getnframes()
        raw = w.readframes(n)
        nch = w.getnchannels()
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    return sr, x.reshape(-1, nch).mean(axis=1)


def find_onset(seg, frac=0.1):
    peak = np.abs(seg).max()
    if peak <= 0:
        return 0
    return int(np.argmax(np.abs(seg) > frac * peak))


def render(src_dir, pitch, layer):
    kc = COVER[pitch]
    fname, tune, offset = KC_TABLE[kc][layer]
    sr, x = read_mono(Path(src_dir) / fname)
    assert sr == SR_IN, f"{fname}: expected {SR_IN} Hz, got {sr}"
    shift_st = (pitch - kc) + tune / 100.0
    ratio = 2 ** (shift_st / 12.0)
    n_out = int(round(len(x) * (SR_OUT / SR_IN) / ratio))
    y = resample(x, n_out)
    start = int(offset * SR_OUT / SR_IN)
    win = y[start:start + SR_OUT]
    on = find_onset(win)
    seg = y[start + on: start + on + int(DUR * SR_OUT)]
    if len(seg) < int(DUR * SR_OUT):
        seg = np.pad(seg, (0, int(DUR * SR_OUT) - len(seg)))
    t = np.arange(len(seg)) / SR_OUT
    seg = seg * np.exp(-t / TAU)
    peak = np.abs(seg).max()
    if peak <= 0:
        raise ValueError(f"silent render: pitch {pitch} layer {layer}")
    return seg * (PEAK / peak)


def write_wav(path, sig):
    pcm = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR_OUT)
        w.writeframes(pcm.tobytes())


def cents_off(sig, midi):
    seg = sig[:SR_OUT] * np.hanning(SR_OUT)
    n = 1 << 19
    spec = np.abs(np.fft.rfft(seg, n))
    freqs = np.fft.rfftfreq(n, 1 / SR_OUT)
    hps = spec.copy()
    for h in (2, 3, 4):
        d = spec[::h]
        hps[:len(d)] *= d
    f0t = 440.0 * 2 ** ((midi - 69) / 12.0)
    lo = np.searchsorted(freqs, f0t * 0.9)
    hi = np.searchsorted(freqs, f0t * 1.1)
    f0 = freqs[lo + np.argmax(hps[lo:hi])]
    return 1200 * np.log2(f0 / f0t)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True,
                    help="folder holding the VCSL sustain WAVs (original names)")
    ap.add_argument("--out", default="web/samples")
    ap.add_argument("--manifest", default=None,
                    help="also update this manifest.json with noteLayers")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    written = []
    worst = (0.0, None)

    def emit(name, pitch, layer):
        nonlocal worst
        sig = render(args.src, pitch, layer)
        c = cents_off(sig, pitch)
        if abs(c) > abs(worst[0]):
            worst = (c, name)
        if abs(c) > 25:
            sys.exit(f"PITCH FAIL {name}: {c:+.1f} cents off MIDI {pitch}")
        dest = out / (name + ".wav")
        write_wav(dest, sig)
        written.append(dest)

    # Layer files for every struck pitch.
    for pitch, base in sorted(STRUCK_BASE.items()):
        for layer in (1, 2, 3, 4):
            emit(f"{base}_v{layer}", pitch, layer)
    # Base one-shots (layer 3) for the whole pitched kit.
    for name, pitch in sorted(ALL_BASES.items()):
        emit(name, pitch, 3)

    total = sum(p.stat().st_size for p in written)
    print(f"wrote {len(written)} files, {total / 1e6:.2f} MB total; "
          f"worst pitch deviation {worst[0]:+.1f} cents ({worst[1]})")

    if args.manifest:
        man_path = Path(args.manifest)
        man = json.loads(man_path.read_text())
        man["noteLayers"] = {
            str(pitch): [f"{base}_v{layer}" for layer in (1, 2, 3, 4)]
            for pitch, base in sorted(STRUCK_BASE.items())
        }
        man["layerBounds"] = LAYER_BOUNDS
        mix = man.setdefault("mix", {})
        for pitch, base in sorted(STRUCK_BASE.items()):
            if base in mix:
                gain = mix[base]["gain"]
            else:
                gain = NEW_BASE_GAIN.get(base, 0.42)
                mix[base] = {"gain": gain, "pan": 0.0}
            for layer in (1, 2, 3, 4):
                mix[f"{base}_v{layer}"] = {"gain": gain, "pan": 0.0}
        man["about"] = (
            "Sample set bundled with the simulator. Pitched kit (§3j): "
            "Kawai grand piano recorded by the Versilian Community "
            "Sample Library (VCSL), four velocity layers per note, "
            "rendered to the kit's one-shot conventions by "
            "scripts/make_piano_layers.py. Drums and the stab chord "
            "remain synthesised."
        )
        man["credits"] = (
            "Grand piano samples: Versilian Community Sample Library "
            "(VCSL), 'Grand Piano, Kawai' — CC0 1.0 Universal (public "
            "domain); credited voluntarily. "
            "https://github.com/sgossner/VCSL"
        )
        man_path.write_text(json.dumps(man, indent=2) + "\n")
        print(f"manifest updated: {man_path} "
              f"({len(man['noteLayers'])} layered pitches)")


if __name__ == "__main__":
    main()
