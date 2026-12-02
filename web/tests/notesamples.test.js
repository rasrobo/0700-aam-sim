/**
 * Unit test for exact-note sample resolution in the sampler
 * (web/audio.js schedulePitch + the manifest "noteSamples" section).
 * Pure Node, no dependencies:
 *     node web/tests/notesamples.test.js
 * Pins the contract:
 *   (a) a note with a native-pitch sample plays that sample UNSHIFTED
 *       (rate factor 1), whatever pad was struck;
 *   (b) a note without one falls back to the pad's keygroup rate shift,
 *       exactly as before "noteSamples" existed;
 *   (c) a manifest without "noteSamples" behaves identically to the
 *       original engine (no resolution, all shifts unchanged);
 *   (d) an exact-note entry whose buffer failed to load falls back to
 *       the keygroup shift instead of going silent;
 *   (e) existing pads/roots are untouched: bass keygroup shifts and a
 *       pad's own root note resolve exactly as they did before.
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

function engine(withNotes) {
  const e = new AudioEngine();
  e.samples = {};
  for (const n of new Set([...Object.values(MAN.pads),
                           ...Object.values(MAN.noteSamples || {})])) {
    e.samples[n] = { fakeBuffer: n };
  }
  e.samplePads = MAN.pads;
  e.sampleNotes = MAN.notes;
  e.sampleMix = MAN.mix || {};
  e.noteSamples = withNotes ? (MAN.noteSamples || {}) : {};
  e.calls = [];
  e._sampleVoice = function (name, velNorm, when, extraRate) {
    this.calls.push({ name, velNorm, when, extraRate });
    return { voice: name };
  };
  return e;
}

const R = (semis) => Math.pow(2, semis / 12);
function lastCall(e, pad, note) {
  e.calls = [];
  const ok = e.schedulePitch(pad, note, 0, 0.95);
  return { ok, call: e.calls[0] };
}

// (a) the five native notes resolve unshifted from the melody pad
for (const [note, name] of Object.entries(MAN.noteSamples)) {
  const { ok, call } = lastCall(engine(true), 10, Number(note));
  check(`note ${note} on pad 10 -> ${name} at rate 1`,
        ok && call && call.name === name && call.extraRate === 1,
        JSON.stringify(call));
}
// ... and from any other pad (resolution is by note, not by pad)
{
  const { call } = lastCall(engine(true), 7, 72);
  check("note 72 struck on pad 7 still resolves to mel_c5 at rate 1",
        call && call.name === "mel_c5" && call.extraRate === 1,
        JSON.stringify(call));
}
// (b) a note with no native sample keeps the keygroup shift (pad 10 root 64)
{
  const { call } = lastCall(engine(true), 10, 67);
  check("note 67 on pad 10 -> mel_e4 shifted +3",
        call && call.name === "mel_e4" && Math.abs(call.extraRate - R(3)) < 1e-12,
        JSON.stringify(call));
}
// (c) no "noteSamples" in the manifest: the old behaviour, bit for bit
{
  const { call } = lastCall(engine(false), 10, 72);
  check("without noteSamples, note 72 on pad 10 -> mel_e4 shifted +8 (legacy)",
        call && call.name === "mel_e4" && Math.abs(call.extraRate - R(8)) < 1e-12,
        JSON.stringify(call));
}
// (d) native entry present but its buffer missing -> keygroup fallback
{
  const e = engine(true);
  delete e.samples.mel_c5;
  const { ok, call } = lastCall(e, 10, 72);
  check("missing mel_c5 buffer -> falls back to mel_e4 shifted +8",
        ok && call && call.name === "mel_e4" && Math.abs(call.extraRate - R(8)) < 1e-12,
        JSON.stringify(call));
}
// (e) existing behaviour: bass keygroup and a pad root note are unchanged
{
  const e = engine(true);
  let r = lastCall(e, 12, 36);
  check("bass note 36 on pad 12 -> bass_fs1 shifted -6 (unchanged)",
        r.call && r.call.name === "bass_fs1" && Math.abs(r.call.extraRate - R(-6)) < 1e-12,
        JSON.stringify(r.call));
  r = lastCall(e, 12, 43);
  check("bass note 43 on pad 12 -> bass_fs1 shifted +1 (unchanged)",
        r.call && r.call.name === "bass_fs1" && Math.abs(r.call.extraRate - R(1)) < 1e-12,
        JSON.stringify(r.call));
  r = lastCall(e, 10, 64);
  check("note 64 on pad 10 -> mel_e4 at its root, rate 1 (unchanged)",
        r.call && r.call.name === "mel_e4" && r.call.extraRate === 1,
        JSON.stringify(r.call));
  r = lastCall(e, 99, 67);
  check("unknown pad with no note match -> false",
        r.ok === false && !r.call,
        JSON.stringify(r));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
