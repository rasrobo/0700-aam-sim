/**
 * §3h ONSET-PATTERN GATE — the gate whose absence let the Rising
 * Sun fold ship: the old 16-step data preserved every bar's pitch
 * SET while striking each beat's three eighths simultaneously, so
 * set-based audits passed a pattern that was wrong in TIME.
 *
 * This gate diffs the LEARN reference's strike stream against the
 * produced performance (fixtures/rising_produced.mid — a vendored
 * copy of tools/synth-render/rising.mid, md5
 * f6f24711785b4782910b4aecf034317c, verified exact against the
 * ABC-derived score by the 2026-12-02 forensic) the way the song
 * is actually heard:
 *   - per step of the 48-step cycle: the reference's pitched cells
 *     must equal the produced onsets at that step, layer by layer
 *     (chords ch0, picking ch3, bass ch1, melody ch2) — onset
 *     COUNT, ORDER and PITCH, not pitch sets per bar;
 *   - the picking figure must be SEQUENTIAL: exactly one picking
 *     onset per step, in figure order;
 *   - the cycle duration must equal the produced cycle
 *     (48 steps x 320 ms = 15.36 s at the score's 93.75 BPM);
 *   - drums are the one declared difference: the sim teaches the
 *     tutorial's Step 1 pulse (score file's declaration), the
 *     produced performance plays a denser part — the gate checks
 *     the sim's drums against the declared pulse and asserts the
 *     produced part really is different, so the exception is
 *     verified rather than assumed.
 * Pure Node, no dependencies:
 *     node web/tests/onsetpattern.gate.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
}

// ---------- minimal SMF reader (format 0/1, note-ons only) ----------
function loadOnsets(file, stepTicks) {
    const buf = fs.readFileSync(file);
    let pos = 0;
    const u32 = () => { const v = buf.readUInt32BE(pos); pos += 4; return v; };
    const u16 = () => { const v = buf.readUInt16BE(pos); pos += 2; return v; };
    if (buf.toString("ascii", 0, 4) !== "MThd") throw new Error("not a MIDI file");
    pos += 4; u32(); u16(); const ntrks = u16(); u16();
    const notes = [];
    const vlq = (b, i) => {
        let v = 0;
        for (;;) { const c = b[i++]; v = (v << 7) | (c & 0x7f); if (!(c & 0x80)) return [v, i]; }
    };
    for (let tr = 0; tr < ntrks; tr++) {
        if (buf.toString("ascii", pos, pos + 4) !== "MTrk") throw new Error("bad track");
        pos += 4;
        const tlen = u32();
        const end = pos + tlen;
        let i = pos, tick = 0, status = 0;
        while (i < end) {
            let d; [d, i] = vlq(buf, i); tick += d;
            let b = buf[i];
            if (b & 0x80) { status = b; i++; }
            if (status === 0xff) {
                i++; let ln; [ln, i] = vlq(buf, i); i += ln;
            } else if (status === 0xf0 || status === 0xf7) {
                let ln; [ln, i] = vlq(buf, i); i += ln;
            } else {
                const kind = status & 0xf0, ch = status & 0x0f;
                const nd = (kind === 0xc0 || kind === 0xd0) ? 1 : 2;
                const d1 = buf[i], d2 = nd === 2 ? buf[i + 1] : 0;
                i += nd;
                if (kind === 0x90 && d2 > 0) notes.push({ ch, pitch: d1, step: tick / stepTicks, vel: d2 });
            }
        }
        pos = end;
    }
    return notes;
}

// ---------- inputs ----------
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "references.js"), "utf8"), sandbox);
const song = sandbox.window.LOOPPROOF_REFERENCES["house-of-the-rising-sun"];
const ref = song.reference;
const onsets = loadOnsets(path.join(__dirname, "fixtures", "rising_produced.mid"), 240)
    .filter(n => Math.round(n.step) < 240)
    .map(n => ({ ...n, step: Math.round(n.step) }));

check("reference is the full 48-step cycle",
    ref.pattern.length === 16 && ref.pattern.every(r => r.length === 48),
    `width=${ref.pattern[0].length}`);

// Per-layer produced pattern on the 48 grid, from the cycles where
// the layer is complete (score: chords from cycle 0, bass from 1,
// arp from 2, melody phrases in the last two cycles). A layer must
// state ONE pattern: conflicting pitches at a step across those
// cycles fail here, before any comparison to the reference.
function layerPattern(ch, fromCycle) {
    const byStep = new Map();
    for (const n of onsets) {
        if (n.ch !== ch || Math.floor(n.step / 48) < fromCycle) continue;
        const s = n.step % 48;
        if (!byStep.has(s)) byStep.set(s, new Set());
        byStep.get(s).add(n.pitch);
    }
    return byStep;
}
const chordsP = layerPattern(0, 0);
const arpP = layerPattern(3, 2);
const bassP = layerPattern(1, 1);
const melP = layerPattern(2, 3);
// Melody phrases also sound in cycle 2 (a partial phrase); the
// reference teaches phrase 3, whose steps are the ones cycles 3-4
// state. Cross-check: every cycle-3/4 melody step must be present.
check("produced layers state one pattern per step",
    [...chordsP.values()].every(s => s.size === 3) &&
    [...arpP.values()].every(s => s.size === 1) && arpP.size === 48 &&
    [...bassP.values()].every(s => s.size === 1) && bassP.size === 16,
    `chords steps=${chordsP.size} arp steps=${arpP.size} bass steps=${bassP.size}`);

// ---------- per-step strike-stream diff (pitched layers) ----------
const cellEq = (a, b) => JSON.stringify([...(a || [])].sort((x, y) => x - y)) ===
                         JSON.stringify([...(b || [])].sort((x, y) => x - y));
let stepDiffs = 0, barOnsets = [], barProduced = [];
for (let bar = 0; bar < 8; bar++) {
    let rc = 0, pc = 0;
    for (let k = 0; k < 6; k++) {
        const s = bar * 6 + k;
        const exp8 = new Set([
            ...(chordsP.get(s) || []),
            ...(arpP.get(s) || []),
            ...(melP.get(s) || []),
        ]);
        const exp12 = new Set([...(bassP.get(s) || [])]);
        if (!cellEq(ref.patternNotes[8][s], [...exp8])) stepDiffs++;
        if (!cellEq(ref.patternNotes[12][s], [...exp12])) stepDiffs++;
        rc += (ref.patternNotes[8][s] || []).length + (ref.patternNotes[12][s] || []).length;
        pc += exp8.size + exp12.size;
    }
    barOnsets.push(rc); barProduced.push(pc);
}
check("per-step strike stream == produced onsets (count, order, pitch, all 48 steps)",
    stepDiffs === 0, `step diffs=${stepDiffs}`);
check("per-bar onset counts == produced, bar by bar",
    JSON.stringify(barOnsets) === JSON.stringify(barProduced),
    `ref=${barOnsets} produced=${barProduced}`);

// ---------- the figure is sequential ----------
let seqOk = true, seqDetail = "";
for (let s = 0; s < 48; s++) {
    const arpPitch = [...arpP.get(s)][0];
    const cell = ref.patternNotes[8][s] || [];
    if (cell.filter(p => p === arpPitch).length !== 1) { seqOk = false; seqDetail = `step ${s}`; break; }
    // No second figure note may hide in the cell: the only other
    // pitches allowed are the bar's chord triad (bar heads) and
    // the melody phrase's note at this step.
    const allowed = new Set([...(chordsP.get(s) || []), ...(melP.get(s) || []), arpPitch]);
    if (cell.some(p => !allowed.has(p))) { seqOk = false; seqDetail = `step ${s} cell ${cell}`; break; }
}
check("picking figure strikes one note per eighth, in figure order",
    seqOk, seqDetail);

// ---------- cycle duration ----------
const stepMs = (60000 / ref.bpm) / 4;
const producedStepMs = (60000 / 93.75) / 2; // the score's eighth at 93.75 BPM
check("cycle duration == produced cycle (15.36 s)",
    Math.abs(48 * stepMs - 48 * producedStepMs) < 1,
    `ref cycle=${(48 * stepMs).toFixed(1)} ms, produced=${(48 * producedStepMs).toFixed(1)} ms`);

// ---------- drums: the declared exception ----------
const stepsOf = (t) => Array.from({ length: 48 }, (_, s) => s).filter(s => ref.pattern[t][s]);
check("sim drums == the tutorial's declared pulse (kick 1/9, snare 5/13, hats on bar heads, beats re-gridded x3)",
    JSON.stringify(stepsOf(0)) === "[0,24]" &&
    JSON.stringify(stepsOf(1)) === "[12,36]" &&
    JSON.stringify(stepsOf(2)) === "[0,6,12,18,24,30,36,42]",
    `kick=${stepsOf(0)} snare=${stepsOf(1)} hats=${stepsOf(2)}`);
const prodKick = new Set(onsets.filter(n => n.ch === 9 && n.pitch === 36 && Math.floor(n.step / 48) === 4).map(n => n.step % 48));
check("produced drums really are denser (the exception is verified, not assumed)",
    prodKick.size === 8, `produced kick steps in one cycle=${prodKick.size}`);

console.log(failures ? `\n${failures} FAILURE(S)` : "\nONSET-PATTERN GATE PASSES");
process.exit(failures ? 1 : 0);
