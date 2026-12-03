/**
 * Golden test for the LEARN Stages MUSICAL MATCH rule + stage
 * derivation. Pure Node, no dependencies:
 *     node web/tests/match.golden.test.js
 * Pins the contract (Stephan's decisions, 2026-12-01):
 *   (a) a target hit in place passes;
 *   (b) an extra hit on the grid and IN KEY still passes;
 *   (c) an extra hit OFF KEY fails;
 *   (d) a missing target hit fails;
 *   (e) a target hit at the wrong pitch fails.
 * Plus the staircase derivation for all five shipped songs and the
 * key inference (Canon in D = exactly the D-major pitch classes;
 * Für Elise includes its D# chromatic neighbour — the reference is
 * the ground truth of "in key").
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const M = require(path.join(__dirname, "..", "match.js"));

// Load references.js the way the browser does (window global).
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "references.js"), "utf8"), sandbox);
const REFS = sandbox.window.LOOPPROOF_REFERENCES;

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const sortedPcs = (set) => [...set].sort((a, b) => a - b).join(",");

// ---------- Key inference ----------
check("key: Canon in D infers exactly D major",
    sortedPcs(M.deriveKeySet(REFS["canon-in-d"])) === "1,2,4,6,7,9,11",
    sortedPcs(M.deriveKeySet(REFS["canon-in-d"])));
const feKey = M.deriveKeySet(REFS["fur-elise"]);
check("key: Für Elise includes G# (8) and its D# neighbour (3), excludes A# (10)",
    feKey.has(8) && feKey.has(3) && !feKey.has(10), sortedPcs(feKey));

// ---------- Stage derivation ----------
const expected = { // slug: [layerNames, totalStages]
    "canon-in-d": [["Drums", "Chords", "Bass", "Sparkle"], 6],
    "canon-in-d-part-2": [["Melody", "Phrase 2"], 3],
    "fur-elise": [["Drums", "Chords", "Bass", "Broken chords", "Melody"], 8],
    "house-of-the-rising-sun": [["Drums", "Chords", "Bass", "Picking", "Melody"], 8],
    "moonlight-sonata": [["Drums", "Chords", "Bass", "Triplets", "Melody"], 8],
};
for (const [slug, [names, total]] of Object.entries(expected)) {
    const stages = M.deriveStages(REFS[slug]);
    const layerNames = stages.filter(s => s.kind === "layer").map(s => s.name);
    check(`derive ${slug}: layers in build order`,
        JSON.stringify(layerNames) === JSON.stringify(names), layerNames.join(" → "));
    check(`derive ${slug}: ${total} stages incl. checkpoints`,
        stages.length === total, `got ${stages.length}`);
    check(`derive ${slug}: last stage is a checkpoint covering the full loop`,
        stages[stages.length - 1].kind === "checkpoint" &&
        stages[stages.length - 1].requiredCells.length ===
            M.cellsOf(REFS[slug].reference).filter(c =>
                stages[stages.length - 1].tracks.includes(c.track)).length);
    check(`derive ${slug}: final target == reference`,
        JSON.stringify(stages[stages.length - 1].targetState.pattern) ===
        JSON.stringify(REFS[slug].reference.pattern));
    check(`derive ${slug}: every stage has a hint`,
        stages.every(s => typeof s.hint === "string" && s.hint.length > 10));
}

// ---------- §3h: Rising Sun's sequential figure, encoded ----------
// The staircase above still derives Drums → Chords → Bass →
// Picking → Melody, but the layers' CONTENT is the sequential
// re-encode: the golden pins the figure itself, not just the
// stage names — the old fold (each beat's three eighths struck
// simultaneously on a 16-step grid) must fail here.
{
    const rs = REFS["house-of-the-rising-sun"];
    const ref = rs.reference;
    check("§3h rising: reference is the 48-step cycle at 46.875 BPM (320 ms eighths, 15.36 s cycle)",
        ref.pattern[0].length === 48 && Math.abs(ref.bpm - 46.875) < 1e-9 &&
        Math.abs(48 * (60000 / ref.bpm) / 4 - 15360) < 1,
        `width=${ref.pattern[0].length} bpm=${ref.bpm}`);
    const TRIADS = [[57, 60, 64], [60, 64, 67], [62, 66, 69], [57, 60, 65],
                    [57, 60, 64], [56, 59, 64], [57, 60, 64], [56, 59, 64]];
    const FIGS = [[57, 60, 64, 69, 64, 60], [60, 64, 67, 72, 67, 64],
                  [62, 66, 69, 74, 69, 66], [57, 60, 65, 69, 65, 60],
                  [57, 60, 64, 69, 64, 60], [56, 59, 64, 68, 64, 59],
                  [57, 60, 64, 69, 64, 60], [56, 59, 64, 68, 64, 59]];
    let figOk = true;
    for (let i = 0; i < 8; i++) {
        const head = [...(ref.patternNotes[8][6 * i] || [])];
        if (!TRIADS[i].every(p => head.includes(p))) figOk = false;
        for (let k = 1; k < 6; k++) {
            const cell = ref.patternNotes[8][6 * i + k] || [];
            const mel = { 4: 71, 10: 76, 16: 69, 22: 76, 46: 64 }[6 * i + k];
            const want = mel != null && mel !== FIGS[i][k] ? [FIGS[i][k], mel].sort((a, b) => a - b) : [FIGS[i][k]];
            if (JSON.stringify([...cell].sort((a, b) => a - b)) !== JSON.stringify(want)) figOk = false;
        }
    }
    check("§3h rising: every bar's figure strikes sequentially (triad head, then one note per eighth)",
        figOk);
    check("§3h rising: dropped adaptations stay dropped — D5 (74) figure top, E5 (76) melody peaks, produced E voicing, fifths at written pitch",
        JSON.stringify(ref.patternNotes[8][15]) === "[74]" &&
        (ref.patternNotes[8][10] || []).includes(76) &&
        (ref.patternNotes[8][22] || []).includes(76) &&
        JSON.stringify(ref.patternNotes[8][30]) === "[56,59,64]" &&
        JSON.stringify(ref.patternNotes[12][9]) === "[55]" &&
        JSON.stringify(ref.patternNotes[12][15]) === "[57]");
    const stages = M.deriveStages(rs);
    const picking = stages.find(s => s.kind === "layer" && s.name === "Picking");
    const melody = stages.find(s => s.kind === "layer" && s.name === "Melody");
    check("§3h rising: Picking stage = the 40 sequential figure steps, each a single note",
        !!picking && picking.newCells.length === 40 &&
        picking.newCells.every(c => c.track === 8 && c.step % 6 !== 0 &&
            c.notes && c.notes.length === 1),
        `cells=${picking && picking.newCells.length}`);
    check("§3h rising: Melody stage = phrase 3's 9 unique additions",
        !!melody && melody.newCells.length === 9 &&
        JSON.stringify(melody.newCells.map(c => c.step).sort((a, b) => a - b)) ===
            "[0,4,6,10,12,18,22,24,36]",
        `cells=${melody && melody.newCells.length}`);
    // The fold itself must now FAIL the Picking stage: strike a
    // bar's first-half figure as one simultaneity, as the old data
    // taught, and the sequential cells are missing.
    const learner = clone(picking.targetState);
    for (const c of picking.newCells.filter(c => c.step >= 6 && c.step < 12)) {
        learner.pattern[8][c.step] = false;
        learner.patternNotes[8][c.step] = null;
    }
    learner.pattern[8][6] = true;
    learner.patternNotes[8][6] = [60, 64, 67, 72];
    const res = M.checkAttempt(learner, picking, M.deriveKeySet(rs));
    check("§3h rising: the old simultaneous fold fails the Picking stage",
        res.pass === false && res.missing.length === 5,
        `missing=${res.missing.length}`);
}

// ---------- §3l: Moonlight's sequential strain, encoded ----------
// The §3c–§3e reference was a mod-16 union fold of the 168-step
// strain (7–23 pitched notes struck simultaneously per step);
// §3l re-encodes it on the verified score's own grid, the §3h
// cure. The golden pins the sequential data itself — the fold
// must fail here.
{
    const ms = REFS["moonlight-sonata"];
    const ref = ms.reference;
    check("§3l moonlight: reference is the 168-step cycle at 81.0 BPM (185.185 ms triplet eighths, 31.11 s cycle)",
        ref.pattern[0].length === 168 && Math.abs(ref.bpm - 81.0) < 1e-9 &&
        Math.abs(168 * (60000 / ref.bpm) / 4 - 31111) < 2,
        `width=${ref.pattern[0].length} bpm=${ref.bpm}`);
    check("§3l moonlight: triplet arpeggio strikes ONE note per step (56-61-64 cycle)",
        JSON.stringify(ref.patternNotes[15][0]) === "[56]" &&
        JSON.stringify(ref.patternNotes[15][1]) === "[61]" &&
        JSON.stringify(ref.patternNotes[15][2]) === "[64]" &&
        ref.patternNotes[15].every(c => Array.isArray(c) && c.length === 1));
    let maxSim = 0, singles = 0;
    for (let s = 0; s < 168; s++) {
        const n = [6, 7, 13, 15].reduce((a, t) =>
            a + ((ref.patternNotes[t][s] || []).length), 0);
        if (n > maxSim) maxSim = n;
        if (n === 1) singles++;
    }
    check("§3l moonlight: simultaneity census — max 8 (the written bar-6 head), 135 single-note steps",
        maxSim === 8 && singles === 135, `max=${maxSim} singles=${singles}`);
    check("§3l moonlight: bass at written pitch — the sub-36 lows the fold displaced are native (30/33/35)",
        JSON.stringify(ref.patternNotes[13][30]) === "[30,42]" &&
        JSON.stringify(ref.patternNotes[13][24]) === "[33,45]" &&
        JSON.stringify(ref.patternNotes[13][12]) === "[35,47]");
    const melSteps = [];
    ref.patternNotes[6].forEach((c, s) => { if (c) melSteps.push(s); });
    check("§3l moonlight: melody is the strain's 23 onsets, each a single pitch",
        melSteps.length === 23 &&
        ref.patternNotes[6].every(c => c == null || c.length === 1),
        `onsets=${melSteps.length}`);
    check("§3l moonlight: ending sonority declared",
        JSON.stringify(ms.ending) === "[37,49,61,64,68]",
        JSON.stringify(ms.ending));
    // The fold itself must now FAIL the Triplets stage: strike
    // step 1's triplet note as part of a simultaneity cluster,
    // as the old data taught, and the sequential cell is wrong.
    const stages = M.deriveStages(ms);
    const trip = stages.find(s => s.kind === "layer" && s.name === "Triplets");
    const learner = clone(trip.targetState);
    learner.patternNotes[15][1] = [56, 61, 64];
    const res = M.checkAttempt(learner, trip, M.deriveKeySet(ms));
    check("§3l moonlight: the old union fold fails the Triplets stage",
        res.pass === false, JSON.stringify(res).slice(0, 120));
}

// ---------- The match rule, on Für Elise's Bass stage ----------
const fe = REFS["fur-elise"];
const feStages = M.deriveStages(fe);
const bass = feStages.find(s => s.kind === "layer" && s.name === "Bass");
check("setup: Für Elise has a Bass layer stage on track 12",
    !!bass && JSON.stringify(bass.tracks) === "[12]");

// (a) exact reproduction of the stage target passes
let res = M.checkAttempt(clone(bass.targetState), bass, feKey);
check("(a) target hits in place → pass", res.pass === true,
    `missing=${res.missing.length} wrong=${res.wrongPitch.length} offKey=${res.offKeyExtras.length}`);

// (b) extra hit on-grid + in-key (A3=57, pc 9) on an empty bass step passes
{
    const learner = clone(bass.targetState);
    const emptyStep = learner.pattern[12].findIndex(v => !v);
    learner.pattern[12][emptyStep] = true;
    learner.patternNotes[12][emptyStep] = [57];
    res = M.checkAttempt(learner, bass, feKey);
    check("(b) extra on-grid + in-key → still passes", res.pass === true && res.okExtras.length === 1,
        `okExtras=${res.okExtras.length}`);
    // an unpitched extra (plain pad hit) also passes
    const l2 = clone(bass.targetState);
    l2.pattern[12][emptyStep] = true; l2.patternNotes[12][emptyStep] = null;
    res = M.checkAttempt(l2, bass, feKey);
    check("(b2) unpitched extra → still passes", res.pass === true);
}

// (c) extra hit off-key (A#3=58, pc 10) fails
{
    const learner = clone(bass.targetState);
    const emptyStep = learner.pattern[12].findIndex(v => !v);
    learner.pattern[12][emptyStep] = true;
    learner.patternNotes[12][emptyStep] = [58];
    res = M.checkAttempt(learner, bass, feKey);
    check("(c) extra off-key → fails", res.pass === false && res.offKeyExtras.length === 1,
        `offKey=${res.offKeyExtras.length}`);
}

// (d) a missing target hit fails
{
    const learner = clone(bass.targetState);
    const cell = bass.requiredCells[0];
    learner.pattern[cell.track][cell.step] = false;
    learner.patternNotes[cell.track][cell.step] = null;
    res = M.checkAttempt(learner, bass, feKey);
    check("(d) missing target hit → fails", res.pass === false && res.missing.length === 1,
        `missing=${res.missing.length}`);
}

// (e) a target hit at the wrong pitch fails
{
    const learner = clone(bass.targetState);
    const cell = bass.requiredCells.find(c => c.notes && c.notes.length);
    learner.patternNotes[cell.track][cell.step] = [cell.notes[0] + 1];
    res = M.checkAttempt(learner, bass, feKey);
    check("(e) wrong pitch → fails", res.pass === false && res.wrongPitch.length === 1,
        `wrong=${res.wrongPitch.length}`);
}

// Checkpoint semantics: a checkpoint judges the whole accumulated loop
{
    const cp = feStages[feStages.length - 1];
    res = M.checkAttempt(clone(cp.targetState), cp, feKey);
    check("checkpoint: full accumulated loop reproduced → pass", res.pass === true);
    const learner = clone(cp.targetState);
    const drum = cp.requiredCells.find(c => c.track === 0);
    learner.pattern[drum.track][drum.step] = false;
    res = M.checkAttempt(learner, cp, feKey);
    check("checkpoint: one drum hit missing → fails", res.pass === false && res.missing.length === 1);
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL GOLDEN TESTS PASS");
process.exit(failures ? 1 : 0);
