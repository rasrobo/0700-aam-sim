#!/usr/bin/env python3
"""make_epiano_notes.py — render extra native-pitch e-piano notes for the
bundled kit, in the exact voice the shipped kit was made with.

Why this exists: the kit's melody pads are keygroup sources — one sample
per pad, rate-shifted to every other note. That is fine near the root,
but a melody played +6..+13 semitones from the only sample on the pad
sounds warped (the LoopProof intro's A#4..F5 line sat entirely on the
E4 sample). These renders give the engine single notes at their own
pitch; web/audio.js resolves a requested MIDI note to an exact-note
sample from the manifest's "noteSamples" map when one exists and only
falls back to the keygroup shift otherwise. Existing pads, roots and
behaviour are untouched.

Recipe (reverse-engineered from, and verified against, the shipped kit):
  * Soundfont: TimGM6mb.sf2, GM program 4 (Electric Piano 1), the same
    bank + preset the shipped pitched samples were rendered from
    (see behringer history: epiano_kit.mid, velocity 76, one note at a
    time). Rendering the shipped E4 this way reproduces the shipped
    3-second mel_e4.wav at |corr| ~0.96.
  * Post-processing, matching the shipped files sample-for-sample in
    character: take the first 1.5 s, damp with exp(-t / 0.38 s), then
    peak-normalise to 0.55 — the shipped files' block gains follow that
    envelope (x0.769 per 0.1 s against the undamped render) and every
    shipped pitched file peaks at exactly 0.55.
  * Format matches the kit: 48 kHz, mono, 16-bit WAV.
  * Polarity: the shipped files are polarity-inverted relative to a
    stock fluidsynth render; these renders are flipped to match.

    python3 scripts/make_epiano_notes.py --sf2 /path/to/TimGM6mb.sf2
    python3 scripts/make_epiano_notes.py --sf2 ... --notes 70 71 72 75 77
    python3 scripts/make_epiano_notes.py --sf2 ... --out DIR

Requires: fluidsynth on PATH, numpy.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

SR = 48000
DUR = 1.5            # seconds, matches the shipped one-shots
PEAK = 0.55          # shipped peak level
TAU = 0.38           # shipped damping time constant (s)
PROGRAM = 4          # GM Electric Piano 1
VELOCITY = 76        # epiano_kit.mid velocity
TPB = 480
NOTE_TICKS = 3264    # 3.4 s at 120 BPM, as epiano_kit.mid
GAP_TICKS = 192      # 0.2 s between notes

# MIDI note -> filename, following the kit's naming (mel_<name><octave>,
# sharp spelled 's'): mel_e4, mel_fs4, ...
NOTE_NAMES = {
    70: "mel_as4", 71: "mel_b4", 72: "mel_c5", 75: "mel_ds5", 77: "mel_f5",
}
DEFAULT_NOTES = sorted(NOTE_NAMES)


def build_midi(notes, path):
    """One program-4 track, notes laid out exactly like epiano_kit.mid."""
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


def render(sf2, mid, wav):
    subprocess.run(
        ["fluidsynth", "-ni", "-F", str(wav), "-r", str(SR),
         str(sf2), str(mid)],
        check=True, capture_output=True, text=True)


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


def process(rendered, onset_s):
    """Slice 1.5 s at the onset, flip polarity to match the shipped kit,
    damp exp(-t/TAU), peak-normalise to 0.55."""
    seg = rendered[int(onset_s * SR): int(onset_s * SR) + int(DUR * SR)]
    seg = -seg
    t = np.arange(len(seg)) / SR
    seg = seg * np.exp(-t / TAU)
    peak = np.abs(seg).max()
    if peak <= 0:
        raise ValueError("silent render slice")
    return seg * (PEAK / peak)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sf2", required=True, help="path to TimGM6mb.sf2")
    ap.add_argument("--notes", type=int, nargs="*", default=DEFAULT_NOTES)
    ap.add_argument("--out", default=str(
        Path(__file__).resolve().parent.parent / "web" / "samples"))
    args = ap.parse_args()
    unknown = [n for n in args.notes if n not in NOTE_NAMES]
    if unknown:
        sys.exit(f"no filename mapping for notes {unknown}; extend NOTE_NAMES")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    slot_s = (NOTE_TICKS + GAP_TICKS) / TPB * 0.5  # 120 BPM: 0.5 s per beat
    with _tmpdir() as td:
        mid, wav = td / "notes.mid", td / "render.wav"
        build_midi(args.notes, mid)
        render(args.sf2, mid, wav)
        rendered = read_wav_mono(wav)
        for i, note in enumerate(args.notes):
            sig = process(rendered, i * slot_s)
            dest = out / (NOTE_NAMES[note] + ".wav")
            write_wav(dest, sig)
            print("wrote", dest, f"(native MIDI {note})")


class _tmpdir:
    def __enter__(self):
        import tempfile
        self._td = tempfile.TemporaryDirectory()
        return Path(self._td.name)

    def __exit__(self, *exc):
        self._td.cleanup()


if __name__ == "__main__":
    main()
