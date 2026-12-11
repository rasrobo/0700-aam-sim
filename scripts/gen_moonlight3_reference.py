"""Generate the sim's references.js entry for moonlight-sonata-3rd-movement
from the verified recipe (loopproof/recipes/moonlight-sonata-3rd-movement:
spec.json + moonlight3_vels.json, both derived from the Mutopia source —
see the production's SCORE_NOTES.md). Appends the song to
web/references.js in the file's existing format and deep-verifies that
the five existing songs' data is byte-identical after re-serialisation.

Usage: gen_references.py <sim-web-dir> <recipe-dir>
"""
import json
import re
import sys
from pathlib import Path

web = Path(sys.argv[1])
recipe = Path(sys.argv[2])
spec = json.loads((recipe / "spec.json").read_text())
vels = json.loads((recipe / "moonlight3_vels.json").read_text())
layers = {l["name"]: l for l in spec["layers"]}
STEPS = spec["steps_per_cycle"]
TRACKS = {"drums": None, "chords": 7, "bass": 13, "arp": 15, "melody": 6}
DRUM_TRACKS = {36: 0, 38: 1, 42: 2}


def cells_of(name):
    lay = layers[name]
    if "cells" in lay:
        return {int(s): list(ns) for s, ns in lay["cells"].items()}
    out = {}
    for cyc, steps in lay["phrases"].items():
        for s, ns in steps.items():
            out[int(s)] = list(ns)
    return out


def build_state(include):
    pattern = [[False] * STEPS for _ in range(16)]
    notes = [[None] * STEPS for _ in range(16)]
    vels_out = [[None] * STEPS for _ in range(16)]
    if "drums" in include:
        for s, ns in cells_of("drums").items():
            for n in ns:
                t = DRUM_TRACKS[n]
                pattern[t][s] = True
                v = vels["drums"][str(s)][ns.index(n)]
                vels_out[t][s] = [v]
    for name in ("chords", "bass", "arp", "melody"):
        if name not in include:
            continue
        t = TRACKS[name]
        for s, ns in cells_of(name).items():
            pattern[t][s] = True
            notes[t][s] = sorted(ns)
            vels_out[t][s] = [vels[name][str(s)][ns.index(n)]
                              for n in sorted(ns)]
    return pattern, notes, vels_out


def state_dict(include, with_vels):
    pattern, notes, vels_out = build_state(include)
    st = {"bpm": spec["bpm"], "pattern": pattern, "patternNotes": notes}
    if with_vels:
        st["patternVels"] = vels_out
    return st


ALL = ("drums", "bass", "arp", "chords", "melody")
song = {
    "title": "Moonlight Sonata — 3rd Movement",
    "roles": {"0": "Drums — kick", "1": "Drums — snare", "2": "Drums — hats",
              "7": "Chords", "13": "Bass", "15": "Arpeggios", "6": "Melody"},
    "gates": {"7": 2.0, "13": 2.0, "15": 1.0, "6": 2.2},
    "reference": state_dict(ALL, True),
    "starts": [
        {"label": "Step 1 — start: an empty loop",
         "state": state_dict((), False)},
        {"label": "Step 3 — before the bass",
         "state": state_dict(("drums",), False)},
        {"label": "Step 4 — before the arpeggios",
         "state": state_dict(("drums", "bass"), False)},
        {"label": "Step 5 — before the chords",
         "state": state_dict(("drums", "bass", "arp"), False)},
        {"label": "Step 6 — before the melody",
         "state": state_dict(("drums", "bass", "arp", "chords"), False)},
    ],
}

path = web / "references.js"
text = path.read_text()
m = re.search(r"LOOPPROOF_REFERENCES\s*=\s*(\{.*\})\s*;\s*$", text, re.S)
refs = json.loads(m.group(1))
assert "moonlight-sonata-3rd-movement" not in refs
before = json.loads(json.dumps(refs))
refs["moonlight-sonata-3rd-movement"] = song
head = text[:m.start(1)]
new_text = head + json.dumps(refs, separators=(",", ":")) + ";\n"
path.write_text(new_text)

# verify: existing songs unchanged after the round-trip
again = json.loads(re.search(r"LOOPPROOF_REFERENCES\s*=\s*(\{.*\})\s*;\s*$",
                             path.read_text(), re.S).group(1))
for k, v in before.items():
    assert again[k] == v, f"existing song changed: {k}"
chk = again["moonlight-sonata-3rd-movement"]["reference"]
n_notes = sum(len(c) for row in chk["patternNotes"] for c in row if c)
print(f"references.js updated; existing songs verified unchanged; "
      f"new song pitched notes in reference: {n_notes} (expect 206)")
