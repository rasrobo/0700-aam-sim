/**
 * LoopProof LEARN — Stages mode (browser layer over match.js).
 *
 * Turns a LEARN song into a staircase (Stephan's architecture,
 * 2026-12-01): one new layer per stage in the LoopProof build
 * order, mastery-checked advancement, cumulative-rebuild
 * checkpoints, on-demand ghosts, the Musical Match rule, a mistake
 * heatmap with retry-just-those-steps, and a practice tempo ramp.
 *
 * Built entirely on the sim's existing, verified surface:
 *   window.__simState    — the live machine state
 *   window.__loopproof   — snapshot/apply/encode/decode
 *   the transport buttons (#btn-play-start / #btn-stop / #btn-overdub)
 * Nothing here writes to a server or the repo; progress persists in
 * localStorage only (the sim's client-side storage rule).
 */
document.addEventListener("DOMContentLoaded", () => {
    const M = window.LoopProofMatch;
    const LP = window.__loopproof;
    const S = window.__simState;
    const refs = window.LOOPPROOF_REFERENCES;
    const panel = document.getElementById("learner-panel");
    const songSel = document.getElementById("lp-song");
    if (!M || !LP || !S || !refs || !panel || !songSel) return;

    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const noteName = (n) => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const $ = (id) => document.getElementById(id);
    const click = (id) => { const el = $(id); if (el) el.click(); };

    // ---------- mount ----------
    const mount = document.createElement("div");
    mount.id = "lp-stages";
    mount.innerHTML = `
        <div class="lp-stages-head">
            <span class="out-label">LEARN IN STAGES</span>
            <button type="button" id="stg-start" class="lp-btn">Start stages for this song</button>
            <span class="lp-stages-tag">One layer at a time — Play only advances when your layer matches.</span>
        </div>
        <div id="stg-card" hidden>
            <div class="stg-title" id="stg-title"></div>
            <div class="stg-hint" id="stg-hint"></div>
            <div class="lp-row stg-actions">
                <button type="button" id="stg-listen" class="lp-btn">▶ Listen</button>
                <button type="button" id="stg-try" class="lp-btn">✎ Try it</button>
                <button type="button" id="stg-showme" class="lp-btn">Show me</button>
                <button type="button" id="stg-check" class="lp-btn">Check my layer</button>
                <button type="button" id="stg-goal" class="lp-btn">Hear the goal</button>
                <button type="button" id="stg-restart" class="lp-btn">Restart song</button>
                <button type="button" id="stg-exit" class="lp-btn">Exit stages</button>
            </div>
            <div class="stg-status" id="stg-status" aria-live="polite"></div>
            <div class="stg-tempo" id="stg-tempo"></div>
            <div id="stg-strip"></div>
            <div id="stg-heat"></div>
        </div>`;
    const result = $("lp-result");
    result.parentNode.insertBefore(mount, result.nextSibling);

    // ---------- session ----------
    const LS_KEY = (window.__aamPlayers && window.__aamPlayers.key)
        ? window.__aamPlayers.key("loopproof.stages.v1") : "loopproof.stages.v1";
    let ses = null; // {slug, song, stages, keySet, idx, accumulated, phase, backing, practiceBpm, cleanLoops, ghosts, watcher, prevStep, finished}
    // §3k: app.js's PLAY gate (inert on an empty grid) exempts an
    // active Stages session — Try phases start the transport on an
    // empty grid so the learner can overdub into the running loop.
    window.__stagesActive = () => !!ses && !ses.finished;

    const loadProgress = () => {
        try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch (e) { return {}; }
    };
    const saveProgress = () => {
        if (!ses) return;
        const all = loadProgress();
        all[ses.slug] = { idx: ses.idx, finished: !!ses.finished, accumulated: LP.encode(ses.accumulated) };
        try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (e) {}
    };
    const clearProgress = (slug) => {
        const all = loadProgress();
        delete all[slug];
        try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (e) {}
    };

    const status = (msg, ok) => {
        const el = $("stg-status");
        if (el) { el.textContent = msg; el.className = "stg-status" + (ok ? " ok" : ""); }
    };
    const tempoLine = () => {
        const el = $("stg-tempo");
        if (!el || !ses) return;
        el.textContent = ses.phase === "try"
            ? `Practice tempo: ${Math.round(S.bpm * 10) / 10} BPM (song tempo ${ses.song.reference.bpm} BPM) — a clean loop with no wrong notes lifts it 5%.`
            : "";
    };

    // ---------- transport helpers (verified sim surface) ----------
    const stopTransport = () => { if (S.isPlaying) click("btn-stop"); };
    const playFromTop = () => click("btn-play-start");
    const setBpm = (bpm) => {
        S.bpm = bpm;
        const lcd = $("lcd-bpm");
        if (lcd) lcd.innerText = `${bpm.toFixed(1)} BPM`;
    };
    const restartClockAtCurrentBpm = () => { if (S.isPlaying) click("btn-play"); };
    const ensureOverdub = (on) => { if (!!S.isOverdubbing !== on) click("btn-overdub"); };

    // Auto-arm 16 LEVEL for a pitched layer: strike the source pad
    // once while stopped (no recording happens — the transport is
    // stopped), then press 16 LEVEL so the pads become that sound's
    // pitches with the root on Pad 5, exactly as on the hardware.
    const armKeygroup = (track) => {
        if (S.sixteenLevel && S.keygroupPad === track) return;
        if (S.sixteenLevel) click("btn-16-level"); // off first
        const pad = document.querySelector(`.pad[data-pad="${track + 1}"]`);
        if (pad) {
            pad.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            pad.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        }
        click("btn-16-level");
    };
    const disarmKeygroup = () => { if (S.sixteenLevel) click("btn-16-level"); };

    // ---------- strips (ghost view + heatmap) ----------
    const stripHTML = (classify) => {
        if (!ses) return "";
        const stage = ses.stages[ses.idx];
        const mine = LP.snapshot();
        // §3h: the strip spans the stage target's own width (48
        // steps for Rising Sun's sequential re-encode).
        const W = stage.targetState.pattern[0].length;
        let html = "";
        for (const t of stage.tracks) {
            const role = (ses.song.roles && ses.song.roles[String(t)]) || ("track " + (t + 1));
            html += `<div class="stg-strip-row"><span class="stg-strip-label">${role}</span><span class="stg-cells">`;
            for (let s = 0; s < W; s++) {
                html += `<span class="stg-cell ${classify(t, s, mine)}" title="step ${s + 1}">${s + 1}</span>`;
            }
            html += `</span></div>`;
        }
        return html;
    };
    const clearGridGhosts = () => {
        document.querySelectorAll(".step-btn.stages-ghost").forEach(b => b.classList.remove("stages-ghost"));
    };
    const renderGhosts = () => {
        const box = $("stg-strip");
        clearGridGhosts();
        if (!ses || !ses.ghosts) { box.innerHTML = ""; return; }
        const stage = ses.stages[ses.idx];
        const required = new Set(stage.requiredCells.map(c => c.track + "," + c.step));
        box.innerHTML = `<div class="stg-strip-cap">The ${stage.name} layer — filled = the target, outlined = already in your loop:</div>` +
            stripHTML((t, s, mine) => {
                const isReq = required.has(t + "," + s);
                const has = mine.pattern[t][s];
                return isReq ? (has ? "is-both" : "is-target") : (has ? "is-hit" : "");
            });
        for (const c of stage.requiredCells) {
            const btn = document.querySelector(`.step-btn[data-track="${c.track}"][data-step="${c.step}"]`);
            if (btn) btn.classList.add("stages-ghost");
        }
    };
    const renderHeat = (res) => {
        const box = $("stg-heat");
        if (!ses || !res) { box.innerHTML = ""; return; }
        const stage = ses.stages[ses.idx];
        const mark = new Map();
        res.missing.forEach(c => mark.set(c.track + "," + c.step, "is-missed"));
        res.wrongPitch.forEach(c => mark.set(c.track + "," + c.step, "is-wrong"));
        res.offKeyExtras.forEach(c => mark.set(c.track + "," + c.step, "is-offkey"));
        const bits = [];
        if (res.missing.length) bits.push(`${res.missing.length} missing`);
        if (res.wrongPitch.length) bits.push(`${res.wrongPitch.length} wrong pitch`);
        if (res.offKeyExtras.length) bits.push(`${res.offKeyExtras.length} off-key extra`);
        if (res.okExtras.length) bits.push(`${res.okExtras.length} extra in key — allowed, it stays yours`);
        box.innerHTML = `<div class="stg-strip-cap">Heatmap — ${bits.join(" · ")}:</div>` +
            stripHTML((t, s) => mark.get(t + "," + s) || "") +
            (res.pass ? "" : `<div class="lp-row"><button type="button" id="stg-retry" class="lp-btn">Retry just those steps</button></div>`);
        const retry = $("stg-retry");
        if (retry) retry.addEventListener("click", retryMissed);
    };

    // ---------- stage flow ----------
    const stageStateBefore = () => {
        // The taught state the machine should hold when this stage's
        // Try begins: the learner's own accumulated loop, with the
        // stage's layer not yet added (layer) or fully emptied
        // (checkpoint — rebuild from memory).
        if (ses.stages[ses.idx].kind === "checkpoint") {
            const empty = M.emptyState(M.widthOf(ses.song.reference));
            return { bpm: ses.song.reference.bpm, pattern: empty.pattern, patternNotes: empty.patternNotes };
        }
        return clone(ses.accumulated);
    };

    const startListen = () => {
        if (!ses || ses.finished) return;
        stopTransport();
        disarmKeygroup();
        ses.phase = "listen";
        LP.apply(clone(ses.stages[ses.idx].targetState));
        playFromTop();
        status(`Listening — stage ${ses.idx + 1} of ${ses.stages.length}: ${ses.stages[ses.idx].name}. This is your loop plus the new layer. Stop anytime, then Try it.`);
        tempoLine();
    };

    const startTry = (keepTempo) => {
        if (!ses || ses.finished) return;
        stopTransport();
        const stage = ses.stages[ses.idx];
        const tryState = stageStateBefore();
        ses.backing = clone(tryState);
        LP.apply(tryState);
        if (!keepTempo) {
            ses.cleanLoops = 0;
            ses.practiceBpm = Math.round(ses.song.reference.bpm * 0.7 * 10) / 10;
        }
        ses.stepsInTry = 0;
        ses.prevStep = S.currentStep;
        setBpm(ses.practiceBpm);
        // Pure pitched layer? Arm the keygroup on its noted track.
        // A MIXED stage (checkpoints: plain drum pads + pitched
        // layers) must NOT be armed — with 16 LEVEL on, a drum-pad
        // strike would record as a pitched hit on the keygroup
        // track instead of a drum hit. There the learner arms each
        // pitched layer as they reach it, as on the hardware.
        const noted = stage.newCells.find(c => c.notes && c.notes.length);
        const hasUnpitched = stage.newCells.some(c => !c.notes || !c.notes.length);
        const mixed = !!(noted && hasUnpitched);
        if (noted && !mixed) armKeygroup(noted.track); else disarmKeygroup();
        ses.phase = "try";
        ensureOverdub(true);
        playFromTop();
        status(stage.kind === "checkpoint"
            ? `Checkpoint — the loop is empty. Rebuild everything so far from memory, layer by layer, as it loops.`
            : `Your turn — the backing plays; record the ${stage.name} layer in with the pads as it loops. Play advances when it matches.`);
        if (mixed) {
            status(`Checkpoint — rebuild from memory: plain pads first. For a pitched layer: STOP, strike its pad once, press 16 LEVEL, then OVERDUB and PLAY START, and play its notes in.`);
        }
        if (window.__audio && !window.__audio.samplesReady) {
            status("Samples are still loading — give it a second, then Try it again if the pitched pads sound thin.");
        }
        tempoLine();
        renderGhosts();
    };

    const restoreBacking = (snap) => {
        // Stray strikes/erases on non-stage tracks never cost the
        // learner their backing: restore those tracks from the
        // state Try began with.
        const stage = ses.stages[ses.idx];
        for (let t = 0; t < 16; t++) {
            if (stage.tracks.includes(t)) continue;
            snap.pattern[t] = clone(ses.backing.pattern[t]);
            snap.patternNotes[t] = clone(ses.backing.patternNotes[t]);
            // §3e: stored velocities follow their notes.
            if (snap.patternVels && ses.backing.patternVels) {
                snap.patternVels[t] = clone(ses.backing.patternVels[t]);
            }
        }
        return snap;
    };

    const runCheck = (fromLoopEnd) => {
        if (!ses) return null;
        const stage = ses.stages[ses.idx];
        const res = M.checkAttempt(LP.snapshot(), stage, ses.keySet);
        if (res.pass) { completeStage(); return res; }
        if (!fromLoopEnd) {
            renderHeat(res);
            const need = stage.requiredCells.length;
            const got = need - res.missing.length - res.wrongPitch.length;
            status(`Not yet — ${got} of ${need} target hits in place. The heatmap shows exactly what to fix; “Retry just those steps” clears only those steps.`);
        }
        return res;
    };

    const completeStage = () => {
        const stage = ses.stages[ses.idx];
        const mine = restoreBacking(LP.snapshot());
        stopTransport();
        ensureOverdub(false);
        disarmKeygroup();
        ses.accumulated = mine;
        ses.phase = "idle";
        renderHeat(null);
        if (ses.idx >= ses.stages.length - 1) {
            ses.finished = true;
            LP.apply(clone(ses.accumulated));
            saveProgress();
            renderCard();
            status(`🎉 Song complete — you built “${ses.song.title}” layer by layer, and the machine is now holding YOUR loop. Press PLAY to hear your version, or “Hear the goal” to compare with the reference.`, true);
            return;
        }
        ses.idx += 1;
        saveProgress();
        LP.apply(clone(ses.accumulated));
        renderCard();
        status(`✓ Stage complete — ${stage.name} is in the loop, your version of it. Next: ${ses.stages[ses.idx].name}. Listen first, or go straight to Try it.`, true);
    };

    function retryMissed() {
        if (!ses || ses.finished) return;
        const stage = ses.stages[ses.idx];
        const res = M.checkAttempt(LP.snapshot(), stage, ses.keySet);
        const steps = new Set([...res.missing, ...res.wrongPitch, ...res.offKeyExtras].map(c => c.step));
        if (!steps.size) return;
        const snap = LP.snapshot();
        for (const t of stage.tracks) for (const s of steps) {
            snap.pattern[t][s] = false;
            snap.patternNotes[t][s] = null;
            if (snap.patternVels) snap.patternVels[t][s] = null;
        }
        LP.apply(snap);
        renderHeat(null);
        startTry(true);
        status(`Retrying just steps ${[...steps].sort((a, b) => a - b).map(s => s + 1).join(", ")} — the rest of your layer stays.`);
    }

    // Loop-end watcher: at each wrap during Try, a full pass of the
    // layer is judged — a pass completes the stage; a loop with no
    // wrong notes is "clean" and lifts the practice tempo by 5%.
    const tickWatcher = () => {
        if (!ses) return;
        const step = S.currentStep;
        if (step !== ses.prevStep) ses.stepsInTry = (ses.stepsInTry || 0) + 1;
        // A wrap only counts once a full cycle of THIS Try has
        // been seen — otherwise the stale playhead position from
        // before Try started reads as an instant "clean loop".
        // (§3h: the cycle is the song's own width, 48 for Rising.)
        if (ses.phase === "try" && S.isPlaying && ses.prevStep > step && ses.stepsInTry >= M.widthOf(ses.song.reference)) {
            const res = M.checkAttempt(LP.snapshot(), ses.stages[ses.idx], ses.keySet);
            if (res.pass) { completeStage(); return; }
            const errors = res.wrongPitch.length + res.offKeyExtras.length;
            if (errors === 0) {
                ses.cleanLoops += 1;
                const next = Math.min(ses.song.reference.bpm,
                    Math.round(ses.song.reference.bpm * (0.7 + 0.05 * ses.cleanLoops) * 10) / 10);
                if (next > ses.practiceBpm) {
                    ses.practiceBpm = next;
                    setBpm(next);
                    restartClockAtCurrentBpm();
                }
                const need = ses.stages[ses.idx].requiredCells.length;
                const got = need - res.missing.length;
                status(`Clean loop ✓ — ${got} of ${need} target hits in place${next >= ses.song.reference.bpm ? ", now at full song tempo" : ""}. Keep building.`);
            } else {
                status(`That loop had ${errors} wrong note${errors === 1 ? "" : "s"} — tempo holds. Check my layer shows where.`);
            }
            tempoLine();
        }
        ses.prevStep = step;
    };

    // ---------- card rendering ----------
    const renderCard = () => {
        const card = $("stg-card");
        if (!ses) { card.hidden = true; return; }
        card.hidden = false;
        const stage = ses.stages[ses.idx];
        const done = ses.stages.slice(0, ses.idx).map(s => s.name).join(" ✓ · ");
        $("stg-title").textContent = ses.finished
            ? `“${ses.song.title}” — built ✓`
            : `Stage ${ses.idx + 1} of ${ses.stages.length} — ${stage.name}${stage.kind === "checkpoint" ? " (checkpoint)" : ""}`;
        $("stg-hint").textContent = ses.finished
            ? "The loop in the machine is yours — every layer recorded by you."
            : (done ? `In your loop so far: ${done} ✓. ` : "") + stage.hint +
              (stage.newCells.some(c => c.notes && c.notes.length)
                  ? " Pitched layer: Try it arms 16 LEVEL for you — the pads become the pitches, root on Pad 5."
                  : "");
        tempoLine();
        renderGhosts();
    };

    // ---------- session lifecycle ----------
    const teardown = () => {
        if (!ses) return;
        stopTransport();
        ensureOverdub(false);
        disarmKeygroup();
        clearGridGhosts();
        ses = null;
        $("stg-card").hidden = true;
    };

    const startStages = () => {
        teardown();
        const slug = songSel.value;
        const song = refs[slug];
        if (!song) return;
        const stages = M.deriveStages(song);
        ses = {
            slug, song, stages,
            keySet: M.deriveKeySet(song),
            idx: 0, finished: false, phase: "idle",
            accumulated: clone(song.starts[0].state),
            backing: null, practiceBpm: song.reference.bpm,
            cleanLoops: 0, ghosts: false, prevStep: 0,
        };
        // The session's states go through LP.apply, which carries no
        // song identity — set the playback layer context (gates + lead
        // staging) for this song explicitly.
        if (LP.setLayerContext) LP.setLayerContext(slug);
        const saved = loadProgress()[slug];
        let resumed = false;
        if (saved && saved.accumulated) {
            try {
                ses.idx = Math.min(saved.idx || 0, stages.length - 1);
                ses.finished = !!saved.finished && saved.idx >= stages.length - 1;
                ses.accumulated = LP.decode(saved.accumulated);
                resumed = ses.idx > 0 || ses.finished;
            } catch (e) { /* stale progress — start fresh */ }
        }
        LP.apply(clone(ses.accumulated));
        renderCard();
        status(ses.finished
            ? `You already built “${song.title}” once — the machine holds your finished loop. Restart song runs it again from the top.`
            : resumed
                ? `Resumed “${song.title}” at stage ${ses.idx + 1} of ${stages.length} — your loop so far is in the machine.`
                : `Stages for “${song.title}”: ${stages.filter(s => s.kind === "layer").map(s => s.name).join(" → ")}, with checkpoints. Start with Listen.`);
    };

    // ---------- wiring ----------
    $("stg-start").addEventListener("click", startStages);
    $("stg-listen").addEventListener("click", startListen);
    $("stg-try").addEventListener("click", () => startTry(false));
    $("stg-check").addEventListener("click", () => { if (ses && ses.phase !== "listen") runCheck(false); });
    $("stg-showme").addEventListener("click", (ev) => {
        if (!ses) return;
        ses.ghosts = !ses.ghosts;
        ev.currentTarget.textContent = ses.ghosts ? "Hide the layer" : "Show me";
        renderGhosts();
    });
    $("stg-goal").addEventListener("click", () => {
        if (!ses) return;
        stopTransport();
        LP.apply(clone(ses.song.reference));
        playFromTop();
        status("The goal — the finished reference loop. Stop, then Listen or Try it to return to your stage.");
    });
    $("stg-restart").addEventListener("click", () => {
        if (!ses) return;
        const slug = ses.slug;
        clearProgress(slug);
        startStages();
    });
    $("stg-exit").addEventListener("click", () => { teardown(); });
    songSel.addEventListener("change", () => {
        if (ses) { saveProgress(); teardown(); }
        $("stg-start").textContent = "Start stages for this song";
    });
    setInterval(tickWatcher, 40);
});
