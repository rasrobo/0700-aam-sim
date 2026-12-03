/**
 * LoopProof LEARN — Stages: pure teaching logic (no DOM).
 *
 * Two jobs:
 *   1) deriveStages(song): turn a LEARN reference (the per-step start
 *      states in references.js + the finished reference) into an
 *      ordered staircase of stages in the LoopProof build order —
 *      one NEW layer per stage, plus cumulative-rebuild CHECKPOINT
 *      stages. A "layer" is the set of pattern cells that change
 *      between one start state and the next: in the captured data
 *      each tutorial step adds exactly one track's worth of cells
 *      (the drums arrive as one group: kick+snare+hats), and two
 *      songs add a second instalment on the chords track (sparkle /
 *      broken chords / melody) as a later diff on the same track.
 *   2) checkAttempt(...): the MUSICAL MATCH rule (Stephan's grill
 *      decision, 2026-12-01). Strict about the song, permissive
 *      about the musician:
 *        - every required cell must be present, at the right step,
 *          with the right pitches (keygroup notes compared as sets);
 *        - extra hits are allowed ONLY if they sit on the song's
 *          step grid (every pattern cell does, by construction) and are
 *          IN KEY — every pitch class of the extra's notes belongs
 *          to the song's key set. Unpitched extras (drum hits, plain
 *          pad hits with no recorded pitch) are always allowed.
 *      The key set is INFERRED from the song's own reference: the
 *      pitch classes the reference itself plays. References carry no
 *      explicit key signature, and the reference is the ground truth
 *      of the song as taught — e.g. Für Elise's reference uses the
 *      D# chromatic neighbour in its melody, so D# counts as in-key
 *      for Für Elise. (Sanity: Canon in D's inferred set is exactly
 *      the D-major scale; Für Elise's is A harmonic minor plus that
 *      D# passing tone — both pinned in the golden test.)
 *
 * Loaded as a classic script in the browser (window.LoopProofMatch)
 * and require()'d by the Node golden test — keep it dependency-free.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    if (root) root.LoopProofMatch = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    const TRACKS = 16, STEPS = 16;

    // §3h: a song's states may be wider than the factory 16 steps
    // (Rising Sun's sequential re-encode is 48). Every loop below
    // iterates the width of the state it is actually reading.
    const widthOf = (state) => (state.pattern[0] || []).length || STEPS;

    const normNotes = (ns) => (ns && ns.length ? [...ns].sort((a, b) => a - b) : null);
    const notesEq = (a, b) => JSON.stringify(normNotes(a)) === JSON.stringify(normNotes(b));

    const emptyState = (width) => ({
        pattern: Array.from({ length: TRACKS }, () => new Array(width || STEPS).fill(false)),
        patternNotes: Array.from({ length: TRACKS }, () => new Array(width || STEPS).fill(null)),
    });

    /** All sounding cells of a state: [{track, step, notes}] (notes null = unpitched). */
    function cellsOf(state) {
        const out = [];
        const W = widthOf(state);
        for (let t = 0; t < TRACKS; t++) for (let s = 0; s < W; s++) {
            if (state.pattern[t][s]) out.push({ track: t, step: s, notes: normNotes(state.patternNotes[t][s]) });
        }
        return out;
    }

    const cellKey = (t, s) => t + "," + s;

    /**
     * Cells that state `next` has and state `prev` does not (or has
     * with different pitches) — the layer one tutorial step adds.
     */
    function layerDiff(prev, next) {
        const out = [];
        const W = widthOf(next);
        for (let t = 0; t < TRACKS; t++) for (let s = 0; s < W; s++) {
            if (!next.pattern[t][s]) continue;
            if (prev.pattern[t][s] && notesEq(prev.patternNotes[t][s], next.patternNotes[t][s])) continue;
            out.push({ track: t, step: s, notes: normNotes(next.patternNotes[t][s]) });
        }
        return out;
    }

    /** Pitch-class set (0–11) the song's reference itself plays. */
    function deriveKeySet(song) {
        const pcs = new Set();
        const ref = song.reference;
        const W = widthOf(ref);
        for (let t = 0; t < TRACKS; t++) for (let s = 0; s < W; s++) {
            const ns = ref.pattern[t][s] ? ref.patternNotes[t][s] : null;
            if (ns) ns.forEach(n => pcs.add(((n % 12) + 12) % 12));
        }
        return pcs;
    }

    const HINTS = [
        [/drum|kick|snare|hat/i, "Drums first: this pulse is the grid every later layer locks onto."],
        [/broken/i, "Broken chords roll the same harmony one note at a time — motion without changing chords."],
        [/sparkle/i, "Sparkle is decoration over the chords — same harmony, extra shine on top."],
        [/picking/i, "Picking walks through the chords note by note — the harmony, arpeggiated."],
        [/bass/i, "The bass roots each chord — its notes hold everything up. In 16 LEVEL the root note sits on Pad 5."],
        [/phrase/i, "One phrase at a time — the melody in chunks small enough to hold in your head."],
        [/melod/i, "The melody is the part you hum — it rides on top of everything you have built."],
        [/chord/i, "Chords lay the harmony — the bass and the melody will lean on these notes."],
    ];
    const hintFor = (name) => {
        for (const [re, hint] of HINTS) if (re.test(name)) return hint;
        return "One layer at a time — listen for what this layer adds to the loop.";
    };

    /**
     * Build the staircase for one song.
     * Returns [{index, kind: "layer"|"checkpoint", name, hint,
     *           tracks: [..], newCells: [..], requiredCells: [..],
     *           targetState}] — targetState is the full machine state
     * after this stage (accumulated layers), requiredCells are the
     * cells the learner must reproduce on the stage's tracks (for a
     * layer stage: everything the target has on those tracks, so an
     * erased earlier instalment on the same track also counts as
     * missing; for a checkpoint: the whole accumulated loop).
     * Checkpoint rule (documented interpretation): a checkpoint
     * follows every second layer, and if the staircase does not end
     * on a checkpoint a final full-rebuild checkpoint is appended.
     */
    function deriveStages(song) {
        const states = [...song.starts.map(st => st.state), song.reference];
        const layers = [];
        for (let i = 1; i < states.length; i++) {
            const cells = layerDiff(states[i - 1], states[i]);
            if (!cells.length) continue;
            const tracks = [...new Set(cells.map(c => c.track))].sort((a, b) => a - b);
            // The layer added between start[i-1] and start[i] is the
            // one start[i-1]'s label calls "before the X" (that start
            // is the state where X is still missing). The first start
            // ("start: an empty loop" / "the finished Part 1 loop")
            // names nothing, so fall back to the track roles.
            let name = null;
            const lbl = song.starts[i - 1] && song.starts[i - 1].label;
            const m = lbl && lbl.match(/before (?:the )?(.+)$/i);
            if (m) name = m[1].trim();
            if (!name) {
                name = tracks.map(t => (song.roles && song.roles[String(t)]) || ("track " + (t + 1)))
                    .join(" + ");
                name = name.replace(/^Drums — \w+ \+ Drums — \w+ \+ Drums — \w+$/, "Drums");
            }
            name = name.charAt(0).toUpperCase() + name.slice(1);
            layers.push({ name, tracks, newCells: cells, targetState: states[i] });
        }
        const stages = [];
        const pushStage = (kind, name, tracks, newCells, targetState) => {
            const requiredCells = cellsOf(targetState)
                .filter(c => tracks.includes(c.track));
            stages.push({
                index: stages.length, kind, name,
                hint: kind === "checkpoint"
                    ? "Checkpoint: rebuild everything so far from memory — that is how it becomes yours."
                    : hintFor(name),
                tracks, newCells, requiredCells, targetState,
            });
        };
        let covered = 0; // layers covered by the last checkpoint
        layers.forEach((layer, li) => {
            pushStage("layer", layer.name, layer.tracks, layer.newCells, layer.targetState);
            if ((li + 1) % 2 === 0) {
                const upto = layers[li].targetState;
                const tracks = [...new Set(layers.slice(0, li + 1).flatMap(l => l.tracks))].sort((a, b) => a - b);
                pushStage("checkpoint", "Checkpoint — rebuild so far", tracks,
                    cellsOf(upto).filter(c => tracks.includes(c.track)), upto);
                covered = li + 1;
            }
        });
        if (layers.length && covered < layers.length) {
            const upto = layers[layers.length - 1].targetState;
            const tracks = [...new Set(layers.flatMap(l => l.tracks))].sort((a, b) => a - b);
            pushStage("checkpoint", "Final checkpoint — the whole loop from memory", tracks,
                cellsOf(upto).filter(c => tracks.includes(c.track)), upto);
        }
        return stages;
    }

    /**
     * The Musical Match check.
     *   learner:     {pattern, patternNotes} — the learner's machine.
     *   stage:       a stage from deriveStages (uses requiredCells,
     *                tracks, targetState).
     *   keySet:      Set of pitch classes from deriveKeySet.
     * Returns {pass, missing, wrongPitch, offKeyExtras, okExtras} —
     * cell lists of {track, step, ...}; missing/wrongPitch carry the
     * target notes, extras carry the learner's notes.
     */
    function checkAttempt(learner, stage, keySet) {
        const missing = [], wrongPitch = [], offKeyExtras = [], okExtras = [];
        const targetOnTracks = new Set();
        for (const c of cellsOf(stage.targetState)) {
            if (stage.tracks.includes(c.track)) targetOnTracks.add(cellKey(c.track, c.step));
        }
        for (const cell of stage.requiredCells) {
            const hit = learner.pattern[cell.track][cell.step];
            if (!hit) { missing.push({ ...cell }); continue; }
            const mine = normNotes(learner.patternNotes[cell.track][cell.step]);
            if (JSON.stringify(mine) !== JSON.stringify(cell.notes)) {
                wrongPitch.push({ ...cell, mine });
            }
        }
        const W = widthOf(learner);
        for (let t = 0; t < TRACKS; t++) {
            if (!stage.tracks.includes(t)) continue;
            for (let s = 0; s < W; s++) {
                if (!learner.pattern[t][s]) continue;
                if (targetOnTracks.has(cellKey(t, s))) continue;
                const notes = normNotes(learner.patternNotes[t][s]);
                if (!notes) { okExtras.push({ track: t, step: s, notes }); continue; }
                const off = notes.filter(n => !keySet.has(((n % 12) + 12) % 12));
                if (off.length) offKeyExtras.push({ track: t, step: s, notes, offKey: off });
                else okExtras.push({ track: t, step: s, notes });
            }
        }
        return {
            pass: missing.length === 0 && wrongPitch.length === 0 && offKeyExtras.length === 0,
            missing, wrongPitch, offKeyExtras, okExtras,
        };
    }

    return { TRACKS, STEPS, widthOf, normNotes, notesEq, emptyState, cellsOf, layerDiff, deriveKeySet, deriveStages, checkAttempt, hintFor };
});
