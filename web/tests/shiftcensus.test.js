/**
 * Rate-shift census gate for the LEARN songs (§3i). Pure Node:
 *     node web/tests/shiftcensus.test.js
 *
 * The warp Stephan heard on Moonlight was not wrong pitches — it was
 * RIGHT pitches played by samples rate-shifted far from their native
 * note (a +11-semitone shift of a one-shot sounds bent even though
 * the pitch measures correct). The engine resolves a strike to the
 * manifest's exact-note sample when one exists, else to the struck
 * pad's own sample shifted by (note - pad root). This test walks
 * every pitched strike in every published state (the five references
 * and all their start states) and pins the census: no strike may sit
 * more than 2 semitones from the sample that will sound it.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "references.js"), "utf8"), sandbox);
const REFS = sandbox.window.LOOPPROOF_REFERENCES;
const MAN = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "samples", "manifest.json"), "utf8"));

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
}

// Engine resolution, mirrored from audio.js schedulePitch + the
// manifest loader: a velocity-layered pitch (§3j noteLayers —
// rendered at the struck pitch from its covering keycenter, at
// most a 1-semitone offline shift) plays at rate 1, shift 0;
// an exact-note sample wins (shift 0); otherwise the pad's
// sample shifted from its root; an unpitched pad sample (drums)
// never pitch-shifts. (§3l completed this mirror: it predated
// the layers and passed §3j only because every then-struck
// non-exact pitch sat within ±2 of its pad root — Moonlight's
// written bass 30–35, layered natively in §3l, exposed it.)
const padRoot = {};
for (const [pad, root] of Object.entries(MAN.notes || {})) padRoot[Number(pad)] = root;
const exact = MAN.noteSamples || {};
const layered = MAN.noteLayers || {};

let total = 0, bent = 0, worst = 0, worstWhere = "";
for (const [slug, song] of Object.entries(REFS)) {
    const states = [["reference", song.reference],
        ...song.starts.map((st) => [`start:${st.label}`, st.state])];
    for (const [label, snap] of states) {
        for (let t = 0; t < 16; t++) {
            const row = snap.patternNotes[t] || [];
            for (let s = 0; s < row.length; s++) {
                const ns = row[s];
                if (!ns) continue;
                for (const n of ns) {
                    total++;
                    const shift = (exact[n] || layered[n]) ? 0
                        : (padRoot[t] != null ? n - padRoot[t] : 0);
                    if (Math.abs(shift) > 2) {
                        bent++;
                        if (Math.abs(shift) > worst) {
                            worst = Math.abs(shift);
                            worstWhere = `${slug}/${label} track ${t} note ${n} shift ${shift}`;
                        }
                    }
                }
            }
        }
    }
}
check(`census: ${total} pitched strikes across all published states`,
    total > 500, `${total} strikes`);
check("census: no strike bends more than 2 semitones from its sample's native pitch",
    bent === 0, bent ? `${bent} bent, worst ${worst} st (${worstWhere})` : `worst |shift| within tolerance`);

// Every registered exact-note sample must exist on disk and carry a
// mix entry (an unmixed sample would play at the wrong level).
const samplesDir = path.join(__dirname, "..", "samples");
const missing = [], unmixed = [];
for (const name of new Set(Object.values(exact))) {
    if (!fs.existsSync(path.join(samplesDir, name + ".wav"))) missing.push(name);
    if (!MAN.mix || !MAN.mix[name]) unmixed.push(name);
}
check("manifest: every noteSamples target exists as a .wav", missing.length === 0,
    missing.join(","));
check("manifest: every noteSamples target has a mix entry", unmixed.length === 0,
    unmixed.join(","));

process.exit(failures ? 1 : 0);
