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
