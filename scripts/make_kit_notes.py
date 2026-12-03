#!/usr/bin/env python3
"""make_kit_notes.py — render native-pitch one-shot notes for the bundled
kit, in the voice the shipped kit was made with.

Why: the kit's pitched pads are keygroup sources — one sample per pad,
rate-shifted to every other note. Near the root that is fine; a strike
+6..+15 semitones from the pad's root sounds warped even though the
pitch measures correct (the rate-shift is the warp). The engine resolves
a requested MIDI note to an exact-note sample from the manifest's
"noteSamples" map when one exists, so the fix for song material is
coverage: a native sample for every pitch the LEARN songs strike far
from a pad root. This script renders those notes.

Recipe (the shipped kit's, verified against the shipped files):
  * Soundfont TimGM6mb.sf2, GM program 4 (Electric Piano 1) — the whole
    pitched kit measures as this one program (bass/stab/mel/hook pads
    alike, |corr| ~0.98 at their roots), velocity 76, one note at a
    time, 3.4 s per note with a 0.2 s gap (the epiano_kit.mid layout).
  * Post: slice 1.5 s at the note's onset, damp exp(-t / 0.38 s),
    peak-normalise to 0.55. 48 kHz, mono, 16-bit WAV.
  * Polarity: renders on this fluidsynth match the shipped files
    UNFLIPPED (corr +0.86..0.96 at a ~2 ms render latency); older notes
    in scripts/make_epiano_notes.py describe a flip that matched a
    different fluidsynth build. Verify against a shipped neighbour
    before trusting either way on a new machine.

    python3 scripts/make_kit_notes.py --sf2 /path/to/TimGM6mb.sf2 \
        --notes 36 37 43 --out web/samples

Requires: fluidsynth on PATH, numpy.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 48000
DUR = 1.5
PEAK = 0.55
TAU = 0.38
PROGRAM = 4
VELOCITY = 76
TPB = 480
NOTE_TICKS = 3264
GAP_TICKS = 192

NOTE_NAMES = {
    36: "bass_c1", 37: "bass_cs1", 43: "bass_g1", 45: "bass_a1",
    46: "bass_as1", 47: "bass_b1", 48: "bass_c2", 49: "bass_cs2",
    50: "bass_d2", 52: "bass_e2",
    55: "mel_g3", 56: "mel_gs3", 57: "mel_a3", 58: "mel_as3",
    60: "mel_c4", 63: "mel_ds4", 65: "mel_f4", 67: "mel_g4",
    68: "mel_gs4", 69: "mel_a4",
    73: "mel_cs5", 74: "mel_d5", 76: "mel_e5", 78: "mel_fs5",
}


def build_midi(notes, path):
    def vlq(n):
        out = [n & 0x7F]
        n >>= 7
        while n:
            out.append(0x80 | (n & 0x7F))
            n >>= 7
        return bytes(reversed(out))

    events = bytearray()
    events += vlq(0) + bytes([0xC0, PROGRAM])
    for i, note in enumerate(notes):
        events += vlq(0 if i == 0 else GAP_TICKS) + bytes([0x90, note, VELOCITY])
        events += vlq(NOTE_TICKS) + bytes([0x80, note, 0])
    events += vlq(0) + b"\xff\x2f\x00"
    track = b"MTrk" + len(events).to_bytes(4, "big") + bytes(events)
    tempo = b"MTrk" + (7).to_bytes(4, "big") + b"\x00\xff\x51\x03\x07\xa1\x20"
    header = b"MThd" + (6).to_bytes(4, "big") + (1).to_bytes(2, "big") \
        + (2).to_bytes(2, "big") + TPB.to_bytes(2, "big")
    Path(path).write_bytes(header + tempo + track)


def read_wav_mono(path):
    with wave.open(str(path), "rb") as w:
        nch, n = w.getnchannels(), w.getnframes()
        raw = w.readframes(n)
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if nch == 2:
        x = x.reshape(-1, 2).mean(axis=1)
    return x


def write_wav(path, sig):
    pcm = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def find_onset(seg):
    # Relative threshold: TimGM6mb's EP1 has a nearly-silent velocity
    # layer at C4 (raw peak ~0.016) — an absolute threshold misses that
    # attack entirely and lands on the NEXT note's. 10% of the slot
    # window's own peak finds every note's attack.
    peak = np.abs(seg).max()
    if peak <= 0:
        return 0
    idx = np.argmax(np.abs(seg) > 0.1 * peak)
    return int(idx)


def process(rendered, slot_start_s):
    """1.5 s from the note's detected onset inside its slot, damped and
    peak-normalised to the kit standard."""
    lo = int(slot_start_s * SR)
    hi = lo + int(4.0 * SR)
    window = rendered[lo:hi]
    onset = find_onset(window)
    seg = window[onset: onset + int(DUR * SR)]
    if len(seg) < int(DUR * SR):
        seg = np.pad(seg, (0, int(DUR * SR) - len(seg)))
    t = np.arange(len(seg)) / SR
    seg = seg * np.exp(-t / TAU)
    peak = np.abs(seg).max()
    if peak <= 0:
        raise ValueError("silent render slice")
    return seg * (PEAK / peak)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sf2", required=True)
    ap.add_argument("--notes", type=int, nargs="+", required=True)
    ap.add_argument("--out", default="web/samples")
    args = ap.parse_args()
    unknown = [n for n in args.notes if n not in NOTE_NAMES]
    if unknown:
        sys.exit(f"no filename mapping for notes {unknown}; extend NOTE_NAMES")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    slot_s = (NOTE_TICKS + GAP_TICKS) / TPB * 0.5
    with tempfile.TemporaryDirectory() as td:
        mid, wav = Path(td) / "notes.mid", Path(td) / "render.wav"
        build_midi(args.notes, mid)
        subprocess.run(["fluidsynth", "-ni", "-F", str(wav), "-r", str(SR),
                        args.sf2, str(mid)], check=True, capture_output=True, text=True)
        rendered = read_wav_mono(wav)
        for i, note in enumerate(args.notes):
            sig = process(rendered, i * slot_s)
            dest = out / (NOTE_NAMES[note] + ".wav")
            write_wav(dest, sig)
            print("wrote", dest, f"(native MIDI {note})")


if __name__ == "__main__":
    main()
