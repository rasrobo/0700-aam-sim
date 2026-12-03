/**
 * Unit test for velocity-layer selection in the sampler (§3j;
 * web/audio.js schedulePitch + the manifest "noteLayers" section,
 * rendered by scripts/make_piano_layers.py from the VCSL Kawai grand).
 * Pure Node, no dependencies:
 *     node web/tests/layers.test.js
 * Pins the contract:
 *   (a) a layered note plays the layer its velocity falls in, at rate
 *       1, on the VCSL SFZ splits (v1 0-54, v2 55-83, v3 84-106,
 *       v4 107-127) — boundaries included;
 *   (b) the sequencer's raw velocity (opts.vel) decides the layer,
 *       not the lead-lifted velNorm gain;
 *   (c) a layer whose buffer failed to load falls back to the
 *       exact-note sample, then to the keygroup shift — never silence;
 *   (d) a kit/engine without "noteLayers" behaves exactly as before
 *       (the §3i resolution, bit for bit);
 *   (e) coverage: every pitch the five LEARN songs strike has four
 *       layer files in the manifest, and every file exists on disk.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const sandbox = { window: {}, console };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "audio.js"), "utf8"), sandbox);
const AudioEngine = sandbox.window.AudioEngine;

const MAN = JSON.parse(fs.readFileSync(
  path.join(__dirname, "..", "samples", "manifest.json"), "utf8"));

let failures = 0;
function check(name, ok, detail) {
  if (ok) { console.log("ok   -", name); }
  else { failures++; console.log("FAIL -", name, detail || ""); }
}

function engine(withLayers) {
  const e = new AudioEngine();
  e.samples = {};
  const names = new Set([...Object.values(MAN.pads),
                         ...Object.values(MAN.noteSamples || {})]);
  if (withLayers) {
    for (const arr of Object.values(MAN.noteLayers || {})) {
      for (const n of arr) names.add(n);
    }
  }
  for (const n of names) e.samples[n] = { fakeBuffer: n };
  e.samplePads = MAN.pads;
  e.sampleNotes = MAN.notes;
  e.sampleMix = MAN.mix || {};
  e.noteSamples = MAN.noteSamples || {};
  e.noteLayers = withLayers ? (MAN.noteLayers || {}) : {};
  e.layerBounds = withLayers ? (MAN.layerBounds || null) : null;
  e.calls = [];
  e._sampleVoice = function (name, velNorm, when, extraRate) {
    this.calls.push({ name, velNorm, when, extraRate });
    return { voice: name };
  };
  return e;
}

const R = (semis) => Math.pow(2, semis / 12);
function strike(e, pad, note, vel, opts) {
  e.calls = [];
  const ok = e.schedulePitch(pad, note, 0, vel / 127.0, opts);
  return { ok, call: e.calls[0] };
}

// (a) boundary-exact layer selection, derived-velocity path (no opts)
{
  const e = engine(true);
  const cases = [[0, 1], [30, 1], [54, 1], [55, 2], [70, 2], [83, 2],
                 [84, 3], [95, 3], [106, 3], [107, 4], [120, 4], [127, 4]];
  for (const note of [36, 48, 60, 69, 78]) {
    const layers = MAN.noteLayers[String(note)];
    for (const [vel, layer] of cases) {
      const { ok, call } = strike(e, 10, note, vel);
      check(`note ${note} vel ${vel} -> ${layers[layer - 1]} at rate 1`,
            ok && call && call.name === layers[layer - 1] && call.extraRate === 1,
            JSON.stringify(call));
    }
  }
}
// (b) opts.vel (raw, pre-lift) wins over the lifted velNorm
{
  const e = engine(true);
  const layers = MAN.noteLayers["60"];
  e.calls = [];
  // velNorm carries a 1.5x lead lift of velocity 40 (= 60/127); the
  // layer must still be v1, chosen by the stored velocity 40.
  const ok = e.schedulePitch(6, 60, 0, (40 / 127.0) * 1.5, { gateSec: 1, vel: 40 });
  const call = e.calls[0];
  check("opts.vel 40 with lifted velNorm -> v1 layer",
        ok && call && call.name === layers[0] && call.extraRate === 1,
        JSON.stringify(call));
  // ... and the gain itself is untouched (residual gain as before)
  check("lifted velNorm still applied as gain",
        call && Math.abs(call.velNorm - (40 / 127.0) * 1.5) < 1e-12,
        JSON.stringify(call));
}
// (c) missing layer buffer -> exact-note fallback, then keygroup
{
  const e = engine(true);
  delete e.samples[MAN.noteLayers["60"][3]]; // v4 of note 60 gone
  const { ok, call } = strike(e, 10, 60, 120);
  check("missing v4 buffer -> mel_c4 exact-note at rate 1",
        ok && call && call.name === "mel_c4" && call.extraRate === 1,
        JSON.stringify(call));
  const e2 = engine(true);
  for (const n of MAN.noteLayers["38"]) delete e2.samples[n]; // all layers of 38 gone
  const r2 = strike(e2, 13, 38, 90);
  check("all layers of 38 missing -> keygroup fallback (pad 13 root 40, -2)",
        r2.ok && r2.call && r2.call.name === "bass_e1" &&
        Math.abs(r2.call.extraRate - R(-2)) < 1e-12,
        JSON.stringify(r2.call));
}
// (d) no noteLayers: legacy resolution, bit for bit (mirrors the
// notesamples (e) pins on the same probes)
{
  const e = engine(false);
  let r = strike(e, 12, 38, 90);
  check("without noteLayers, note 38 on pad 12 -> bass_fs1 shifted -4 (unchanged)",
        r.call && r.call.name === "bass_fs1" && Math.abs(r.call.extraRate - R(-4)) < 1e-12,
        JSON.stringify(r.call));
  r = strike(e, 10, 72, 90);
  check("without noteLayers, note 72 -> mel_c5 at rate 1 (unchanged)",
        r.call && r.call.name === "mel_c5" && r.call.extraRate === 1,
        JSON.stringify(r.call));
}
// (e) coverage: every struck pitch in references.js is layered, and
// every layer file in the manifest exists on disk
{
  const rsb = { window: {} };
  vm.createContext(rsb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "references.js"), "utf8"), rsb);
  const REFS = rsb.window.LOOPPROOF_REFERENCES;
  const struck = new Set();
  const walk = (st) => {
    for (const row of (st.patternNotes || [])) {
      for (const cell of row) {
        if (Array.isArray(cell)) for (const n of cell) struck.add(n);
      }
    }
  };
  for (const song of Object.values(REFS)) {
    walk(song.reference);
    for (const s of (song.starts || [])) walk(s.state);
  }
  // §3l: 43 — Moonlight's sequential re-encode strikes the
  // written bass pitches 30/32/33/34/35, layered natively by
  // the kit extension (keycenters 30/33) in the same change.
  check(`struck pitch census is the expected 43 pitches`, struck.size === 43,
        `got ${struck.size}`);
  for (const n of [...struck].sort((a, b) => a - b)) {
    const layers = (MAN.noteLayers || {})[String(n)];
    check(`struck pitch ${n} has 4 layers`,
          Array.isArray(layers) && layers.length === 4,
          JSON.stringify(layers));
  }
  const samplesDir = path.join(__dirname, "..", "samples");
  let missing = 0;
  for (const arr of Object.values(MAN.noteLayers || {})) {
    for (const name of arr) {
      if (!fs.existsSync(path.join(samplesDir, name + ".wav"))) missing++;
    }
  }
  check("every layer file in the manifest exists on disk", missing === 0,
        `${missing} missing`);
  check("layerBounds are the VCSL SFZ splits [54, 83, 106, 127]",
        JSON.stringify(MAN.layerBounds) === "[54,83,106,127]",
        JSON.stringify(MAN.layerBounds));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
