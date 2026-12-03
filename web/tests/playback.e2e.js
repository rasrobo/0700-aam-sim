/**
 * End-to-end test for the playback fix (gating + lead staging) in
 * web/audio.js + web/app.js, against the real page in headless Chrome:
 *   - LEARN loads carry per-layer gates: schedulePitch receives the
 *     gate (seconds) from the song's gates map x the step duration,
 *     and the dedicated melody track is velocity-lifted.
 *   - Rising Sun's corrected data (R3/R4/R5) is what LEARN loads.
 *   - LEARN->LEARN switching mid-playback (the DAGMAS method): song A
 *     playing > 1 loop, switch to song B via the LEARN UI, playback
 *     running throughout — live state == B exactly and zero A-only
 *     (track, note) strikes are scheduled after the switch.
 *   - §3f: a Moonlight state loaded via its own #s= share link (the
 *     compact format carries no velocities) still strikes at the
 *     reference's stored velocities; a non-song link gains none.
 *   - §3i: the restore is fuzzy — a near-match link (>= 90% cell
 *     agreement) restores the matched cells' velocities and the
 *     song's layer context; only a state below the floor gains none.
 *   - §3h: Rising Sun's sequential re-encode — the loaded data is
 *     the 48-step cycle, and one full played cycle's strike stream
 *     equals the reference step for step at the produced duration.
 *   - §3l: Moonlight's sequential re-encode — the loaded data is
 *     the 168-step strain at 81 BPM (triplet eighths), velocities
 *     are the strain's exact per-onset values, and a pre-§3l fold
 *     link upgrades to the published state (lpFoldMatch).
 *   - Transport non-regression: STOP halts, CLEAR empties.
 * Run:  NODE_PATH=<dir with puppeteer-core> node web/tests/playback.e2e.js
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
let puppeteer;
try { puppeteer = require("puppeteer-core"); }
catch (e) { puppeteer = require("/tmp/harness/node_modules/puppeteer-core"); }

const WEB = path.join(__dirname, "..");
const CHROME = process.env.CHROME || "/home/hatch/.cache/puppeteer/chrome/linux-157.0.8103.78/chrome-linux64/chrome";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".png": "image/png" };

let failures = 0;
function check(name, ok, detail) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
    if (!ok) failures++;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const near = (a, b, tol) => Math.abs(a - b) <= tol;

(async () => {
    const server = http.createServer((req, res) => {
        const p = path.join(WEB, decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html");
        fs.readFile(p, (err, data) => {
            if (err) { res.writeHead(404); res.end(); return; }
            res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
            res.end(data);
        });
    });
    await new Promise(r => server.listen(8907, "127.0.0.1", r));

    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: "new",
        args: ["--no-sandbox", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"],
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push("pageerror: " + e.message));
    page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });

    // Instrument schedulePitch on the prototype before the page's own
    // scripts create the engine instance.
    await page.evaluateOnNewDocument(() => {
        window.__gateLog = [];
        window.__velLog = [];
        const poll = () => {
            if (window.AudioEngine && !window.__gateWrapped) {
                window.__gateWrapped = true;
                const proto = window.AudioEngine.prototype;
                const orig = proto.schedulePitch;
                proto.schedulePitch = function (pad, note, when, vel, opts) {
                    const st = window.__simState;
                    window.__gateLog.push({ track: pad, note, vel, gateSec: opts ? opts.gateSec : null,
                                            step: st ? st.currentStep : -1 });
                    return orig.call(this, pad, note, when, vel, opts);
                };
                // §3e: the engine funnel — the only place drum strikes
                // (which bypass schedulePitch) are observable.
                const origVoice = proto._sampleVoice;
                proto._sampleVoice = function (name, velNorm, when, rate, opts) {
                    window.__velLog.push({ name, vel: velNorm });
                    return origVoice.call(this, name, velNorm, when, rate, opts);
                };
            } else if (!window.AudioEngine) setTimeout(poll, 5);
        };
        poll();
    });

    await page.goto("http://127.0.0.1:8907/index.html", { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState &&
        document.querySelectorAll("#lp-song option").length >= 5, { timeout: 20000 });
    check("setup: page + LEARN mounted (5 songs)", true);

    const snapEq = (slug) => page.evaluate((s) => {
        const ref = window.LOOPPROOF_REFERENCES[s].reference;
        const st = window.__simState;
        const blankVels = Array.from({ length: 16 }, () => new Array(16).fill(null));
        return JSON.stringify(st.pattern) === JSON.stringify(ref.pattern) &&
               JSON.stringify(st.patternNotes) === JSON.stringify(ref.patternNotes) &&
               JSON.stringify(st.patternVels || blankVels) ===
                   JSON.stringify(ref.patternVels || blankVels) &&
               Math.abs(st.bpm - ref.bpm) < 0.06;
    }, slug);
    const gateLog = () => page.evaluate(() => window.__gateLog.splice(0));
    const stepDur = (bpm) => (60000 / bpm) / 4 / 1000;

    // ---------- Canon Part 2: gates + lead lift ----------
    await page.select("#lp-song", "canon-in-d-part-2");
    await sleep(300);
    check("canon p2: selector load applies the reference exactly", await snapEq("canon-in-d-part-2"));
    await page.evaluate(() => { window.__gateLog.length = 0; });
    await page.click("#btn-play-start");
    await sleep(6000); // > 1 full loop at 45 BPM (5.33 s)
    const log1 = await gateLog();
    const ref2 = await page.evaluate(() =>
        window.LOOPPROOF_REFERENCES["canon-in-d-part-2"].reference);
    const sd45 = stepDur(45);
    const t6 = log1.filter(e => e.track === 6);
    const t8 = log1.filter(e => e.track === 8);
    const t12 = log1.filter(e => e.track === 12);
    check("canon p2: melody strikes gated at 2.4 steps",
        t6.length >= 4 && t6.every(e => near(e.gateSec, 2.4 * sd45, 0.02)),
        `n=${t6.length} gates=${[...new Set(t6.map(e => e.gateSec && e.gateSec.toFixed(3)))]}`);
    check("canon p2: melody strikes at stored velocity, lifted x1.5 (§3f)",
        t6.length >= 4 && t6.every(e => {
            const cell = ref2.patternNotes[6][e.step];
            const vs = ref2.patternVels[6][e.step];
            const idx = cell ? cell.indexOf(e.note) : -1;
            return idx >= 0 && near(e.vel, (vs[idx] / 127) * 1.5, 0.01);
        }),
        `vel=${t6.length ? t6[0].vel.toFixed(3) : "none"}`);
    check("canon p2: chords/sparkle gates = {2.3, 1.4} steps, stored velocities, no lift (§3f)",
        t8.length >= 8 &&
        [...new Set(t8.map(e => +e.gateSec.toFixed(3)))].every(v => near(v, 2.3 * sd45, 0.02) || near(v, 1.4 * sd45, 0.02)) &&
        t8.every(e => {
            const cell = ref2.patternNotes[8][e.step];
            const vs = ref2.patternVels[8][e.step];
            const idx = cell ? cell.indexOf(e.note) : -1;
            return idx >= 0 && near(e.vel, vs[idx] / 127, 0.01);
        }),
        `gates=${[...new Set(t8.map(e => e.gateSec && e.gateSec.toFixed(3)))]}`);
    check("canon p2: bass gated at 3.6 steps",
        t12.length >= 4 && t12.every(e => near(e.gateSec, 3.6 * sd45, 0.02)),
        `n=${t12.length}`);

    // ---------- LEARN->LEARN switching mid-playback (DAGMAS method) ----------
    const canonOnly = await page.evaluate(() => {
        const pairs = (slug) => {
            const ref = window.LOOPPROOF_REFERENCES[slug].reference;
            const out = new Set();
            ref.patternNotes.forEach((row, t) => row.forEach(c => {
                if (c != null) (Array.isArray(c) ? c : [c]).forEach(n => out.add(t + ":" + n));
            }));
            return out;
        };
        const a = pairs("canon-in-d-part-2"), b = pairs("fur-elise");
        return [...a].filter(p => !b.has(p));
    });
    await page.evaluate(() => { window.__gateLog.length = 0; });
    await page.select("#lp-song", "fur-elise"); // playback running throughout
    let switched = false;
    for (let i = 0; i < 30 && !switched; i++) { switched = await snapEq("fur-elise"); if (!switched) await sleep(100); }
    check("switch: live state == Für Elise reference exactly, mid-playback", switched);
    const mark = await page.evaluate(() => window.__gateLog.length);
    await sleep(6000); // > 1 full Für loop
    const postSwitch = await page.evaluate((m) => window.__gateLog.slice(m), mark);
    const bleed = postSwitch.filter(e => canonOnly.includes(e.track + ":" + e.note));
    check("switch: zero Canon-only (track,note) strikes scheduled after the switch",
        bleed.length === 0, `post-switch strikes=${postSwitch.length} bleed=${bleed.length}`);
    await page.click("#btn-stop");
    await sleep(200);
    const stepA = await page.evaluate(() => window.__simState.currentStep);
    await sleep(800);
    const stepB = await page.evaluate(() => window.__simState.currentStep);
    check("transport: STOP halts the sequencer", stepA === stepB, `step ${stepA} -> ${stepB}`);

    // ---------- Rising Sun: §3h sequential data in the load ----------
    await page.select("#lp-song", "house-of-the-rising-sun");
    await sleep(300);
    const rising = await page.evaluate(() => {
        const st = window.__simState;
        return {
            totalSteps: st.totalSteps,
            snare: st.pattern[1].map((v, s) => v ? s : -1).filter(s => s >= 0),
            root1: st.patternNotes[12][6], fifth1: st.patternNotes[12][9],
            root5: st.patternNotes[12][30], fifth5: st.patternNotes[12][33],
            fig13: st.patternNotes[8][13], fig14: st.patternNotes[8][14],
            fig15: st.patternNotes[8][15], headE: st.patternNotes[8][30],
            mel10: st.patternNotes[8][10],
        };
    });
    check("rising §3h: the loaded pattern is the full 48-step cycle",
        rising.totalSteps === 48, `totalSteps=${rising.totalSteps}`);
    check("rising §3h: R5 snare restored, re-gridded to steps [12, 36]",
        JSON.stringify(rising.snare) === "[12,36]", JSON.stringify(rising.snare));
    check("rising §3h: bass roots on bar heads, fifths at WRITTEN pitch (no octave drop)",
        JSON.stringify(rising.root1) === "[48]" && JSON.stringify(rising.fifth1) === "[55]" &&
        JSON.stringify(rising.root5) === "[40]" && JSON.stringify(rising.fifth5) === "[47]",
        JSON.stringify(rising));
    check("rising §3h: figure strikes sequentially — D bar walks 66, 69, 74 (true top, no fifth substitution)",
        JSON.stringify(rising.fig13) === "[66]" && JSON.stringify(rising.fig14) === "[69]" &&
        JSON.stringify(rising.fig15) === "[74]",
        JSON.stringify(rising));
    check("rising §3h: produced E voicing at the bar head; melody peak E5 (76) unclamped",
        JSON.stringify(rising.headE) === "[56,59,64]" &&
        (rising.mel10 || []).includes(76),
        JSON.stringify(rising));

    // ---------- Moonlight: triplet gate + §3d sustains ----------
    await page.select("#lp-song", "moonlight-sonata");
    await sleep(300);
    check("moonlight: selector load applies the reference exactly", await snapEq("moonlight-sonata"));
    await page.evaluate(() => { window.__gateLog.length = 0; window.__velLog.length = 0; });
    await page.click("#btn-play-start");
    // §3l: the strain runs 168 steps at 81 BPM (185 ms triplet
    // eighths, 31.11 s cycle); 13.5 s covers steps 0-72, past
    // the melody's first onsets (steps 57/59/60/69/71).
    await sleep(13500);
    const logM = await gateLog();
    const sdM = stepDur(81.0);
    const m15 = logM.filter(e => e.track === 15);
    const m6 = logM.filter(e => e.track === 6);
    check("moonlight: triplets gated at 1.2 steps",
        m15.length >= 8 && m15.every(e => near(e.gateSec, 1.2 * sdM, 0.02)),
        `n=${m15.length} gates=${[...new Set(m15.map(e => e.gateSec && e.gateSec.toFixed(3)))]}`);
    // §3d: melody gate restored to the score's held band (7.8 steps)
    // and the lead plays at capture velocity — references declare
    // leadGain 1.0 for Moonlight, so no 1.5x lift. (§3e below
    // supersedes the flat-110 velocity expectation: each note now
    // strikes at its stored per-cell velocity.)
    check("moonlight: melody gated at 7.8 steps (§3d score sustain), leadGain 1.0 (not lifted)",
        m6.length >= 4 && m6.every(e => near(e.gateSec, 7.8 * sdM, 0.02)),
        `n=${m6.length} gates=${[...new Set(m6.map(e => e.gateSec && e.gateSec.toFixed(3)))]}` +
        ` vels=${[...new Set(m6.map(e => e.vel && e.vel.toFixed(3)))]}`);
    const m13 = logM.filter(e => e.track === 13);
    check("moonlight: bass gated at 11.9 steps (§3d score sustain)",
        m13.length >= 4 && m13.every(e => near(e.gateSec, 11.9 * sdM, 0.02)),
        `n=${m13.length} gates=${[...new Set(m13.map(e => e.gateSec && e.gateSec.toFixed(3)))]}`);
    // §3d natural-ring rule, probed at the engine: a gate beyond the
    // sample's own length must NOT cut the voice (it rings out in
    // full), while a short gate still cuts it.
    const ring = await page.evaluate(async () => {
        const SR = 44100;
        async function probe(gateSec) {
            const off = new OfflineAudioContext(1, SR * 2, SR);
            const eng = new window.AudioEngine();
            eng.ctx = off;
            eng.masterGain = off.createGain(); eng.masterGain.gain.value = 0.55;
            eng.filterNode = off.createBiquadFilter(); eng.filterNode.type = "lowpass";
            eng.filterNode.frequency.value = eng.params.cutoff;
            eng.filterNode.Q.value = eng.params.resonance;
            eng.analyser = off.createAnalyser();
            eng.filterNode.connect(eng.masterGain);
            eng.masterGain.connect(eng.analyser);
            eng.analyser.connect(off.destination);
            eng.isInitialized = true; eng.ensureContext = () => {};
            await eng.loadSamples("samples/");
            eng._sampleVoice("hook_gs4", 0.8, 0.1, 1, { gateSec, chokeKey: "probe" });
            const buf = await off.startRendering();
            const d = buf.getChannelData(0);
            const seg = (a, b) => {
                let s = 0; const n = Math.floor((b - a) * SR);
                for (let i = Math.floor(a * SR); i < Math.floor(b * SR); i++) s += d[i] * d[i];
                return Math.sqrt(s / Math.max(1, n));
            };
            return { head: seg(0.1, 0.35), tail: seg(1.2, 1.45) };
        }
        return { gated: await probe(0.3), natural: await probe(3.0) };
    });
    // The piano sample itself decays to ~2% by 1.2 s, so the ring
    // assertion is relative: the natural tail must sit orders of
    // magnitude above the gated (cut) tail, which is pure silence.
    check("engine: gate beyond sample length rings naturally (§3d); short gate still cuts",
        ring.natural.tail > 100 * ring.gated.tail &&
        ring.natural.tail > 0.005 * ring.natural.head &&
        ring.gated.tail < 0.001 * ring.gated.head,
        JSON.stringify(ring));
    // §3l (was §3c): the melody must never strike the G4/G#4
    // semitone pair together — every track-6 cell is a single
    // pitch, and no cell holds both 67 and 68.
    const moonCells = await page.evaluate(() =>
        window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference.patternNotes[6]);
    check("moonlight: §3l melody cells are single-pitch, no G4+G#4 cluster",
        moonCells.every(c => c == null || (c.length === 1 && !(c.includes(67) && c.includes(68)))),
        JSON.stringify(moonCells.filter(Boolean)));
    // §3l (was §3e): per-cell velocities. The reference carries
    // patternVels = the input MIDI's exact per-onset values
    // (moonlight_v2.mid strain: chords median 47, bass 60,
    // triplets 54, melody 107; drums constant 62/54/34). The
    // sequencer must strike every note at its stored velocity —
    // a flat-110 strike anywhere in Moonlight fails.
    const velData = await page.evaluate(() =>
        window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference);
    let aligned = !!velData.patternVels;
    const storedByTrack = {};
    if (aligned) {
        for (let t = 0; t < 16; t++) for (let s = 0; s < velData.pattern[0].length; s++) {
            const ns = velData.patternNotes[t][s], vs = velData.patternVels[t][s];
            if (ns) { if (!vs || vs.length !== ns.length) aligned = false; }
            else if (velData.pattern[t][s]) { if (!vs || vs.length !== 1) aligned = false; }
            if (vs) (storedByTrack[t] = storedByTrack[t] || []).push(...vs);
        }
    }
    check("moonlight: §3l patternVels present and index-aligned with patternNotes", aligned);
    const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const medExp = { 7: 47, 13: 60, 15: 54, 6: 107 };
    check("moonlight: §3l stored layer medians within ±5 of the input MIDI's",
        Object.entries(medExp).every(([t, m]) =>
            storedByTrack[t] && Math.abs(median(storedByTrack[t]) - m) <= 5),
        JSON.stringify(Object.fromEntries(Object.keys(medExp).map(t => [t, storedByTrack[t] && median(storedByTrack[t])]))));
    check("moonlight: §3l drum cells carry the input's constants (62/54/34)",
        [62, 54, 34].every((v, t) => {
            const cells = velData.patternVels[t].filter((c, s) => velData.pattern[t][s]);
            return cells.length > 0 && cells.every(c => c.length === 1 && c[0] === v);
        }));
    const velViol = [];
    for (const e of logM) {
        const cell = velData.patternNotes[e.track][e.step];
        const vs = velData.patternVels[e.track][e.step];
        const idx = cell ? cell.indexOf(e.note) : -1;
        if (idx < 0 || !vs || typeof vs[idx] !== "number" ||
            !near(e.vel, vs[idx] / 127, 0.01)) {
            velViol.push(`${e.track}:${e.step}:${e.note}@${e.vel && e.vel.toFixed(3)}`);
        }
    }
    check("moonlight: §3l every pitched strike at its stored cell velocity (no flat 110)",
        logM.length > 100 && velViol.length === 0,
        `strikes=${logM.length} violations=${velViol.slice(0, 5)}`);
    const velLogM = await page.evaluate(() => window.__velLog.splice(0));
    const drumExp = { kick: 62, snare: 54, hat_closed: 34 };
    const drumHits = velLogM.filter(e => e.name in drumExp);
    check("moonlight: §3l drum strikes at the input's velocities (62/54/34)",
        drumHits.length >= 8 && drumHits.every(e => near(e.vel * 127, drumExp[e.name], 1.5)),
        `n=${drumHits.length} vels=${[...new Set(drumHits.map(e => Math.round(e.vel * 127)))]}`);
    await page.click("#btn-stop");

    // ---------- §3f: the shared-link path keeps §3e velocities ----------
    // The compact #s= link carries bpm + cells only — no patternVels —
    // and lpSyncHash rewrites the URL to that format after ANY load,
    // so a followed link (or a plain reload) used to rebuild the song
    // with a blank velocity lane: every note struck flat at 110, the
    // exact pre-§3e sound, while the dropdown path measured clean.
    // A link whose cells ARE the song's reference must restore the
    // reference's velocities at load (lpRestoredVels in app.js).
    await page.evaluate(() => {
        const ref = window.LOOPPROOF_REFERENCES["fur-elise"].reference;
        location.hash = "s=" + window.__loopproof.encode(ref);
    });
    await sleep(600);
    await page.evaluate(() => {
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        location.hash = "s=" + window.__loopproof.encode(ref);
    });
    await sleep(600);
    // The link round-trip sorts each cell's notes, so the restore is
    // checked musically: same note sets, and every note carrying ITS
    // OWN reference velocity (the zip is by pitch, not by position).
    const linkEq = await page.evaluate(() => {
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        const st = window.__simState;
        if (JSON.stringify(st.pattern) !== JSON.stringify(ref.pattern)) return "pattern differs";
        for (let t = 0; t < 16; t++) for (let s = 0; s < ref.pattern[0].length; s++) {
            const a = st.patternNotes[t][s], b = ref.patternNotes[t][s];
            if ((a == null) !== (b == null)) return `notes null-mismatch ${t},${s}`;
            const vs = st.patternVels && st.patternVels[t][s];
            if (a) {
                const sa = [...a].sort((x, y) => x - y), sb = [...b].sort((x, y) => x - y);
                if (JSON.stringify(sa) !== JSON.stringify(sb)) return `notes ${t},${s}`;
                if (!vs || vs.length !== a.length) return `vels ${t},${s}`;
                for (let i = 0; i < a.length; i++) {
                    if (vs[i] !== ref.patternVels[t][s][b.indexOf(a[i])])
                        return `vel ${t},${s} note ${a[i]}: ${vs[i]} != ${ref.patternVels[t][s][b.indexOf(a[i])]}`;
                }
            } else if (st.pattern[t][s]) {
                if (JSON.stringify(vs) !== JSON.stringify(ref.patternVels[t][s]))
                    return `drum vel ${t},${s}`;
            }
        }
        return "ok";
    });
    check("moonlight: §3f link load restores the reference's patternVels",
        linkEq === "ok", linkEq);
    await page.evaluate(() => { window.__gateLog.length = 0; window.__velLog.length = 0; });
    await page.click("#btn-play-start");
    await sleep(13000); // steps 0-70 of the §3l 168-step cycle
    const logL = await gateLog();
    const velViolL = [];
    for (const e of logL) {
        const cell = velData.patternNotes[e.track][e.step];
        const vs = velData.patternVels[e.track][e.step];
        const idx = cell ? cell.indexOf(e.note) : -1;
        if (idx < 0 || !vs || typeof vs[idx] !== "number" ||
            !near(e.vel, vs[idx] / 127, 0.01)) {
            velViolL.push(`${e.track}:${e.step}:${e.note}@${e.vel && e.vel.toFixed(3)}`);
        }
    }
    check("moonlight: §3f link-loaded strikes at stored velocities (no flat 110)",
        logL.length > 100 && velViolL.length === 0,
        `strikes=${logL.length} violations=${velViolL.slice(0, 5)}`);
    await page.click("#btn-stop");
    // §3i supersedes the §3f negative control: exact equality was
    // too brittle a gate (a link transcribed through chat misses by
    // a cell or two and lost the whole lane — Stephan's Moonlight
    // report, 2026-12-02). A near-match (one melody note changed,
    // 56/57 cells) now restores the MATCHED cells' velocities; the
    // changed cell itself gains none. A state below the 90%
    // agreement floor still gains nothing.
    await page.evaluate(() => {
        const ref = JSON.parse(JSON.stringify(
            window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference));
        // §3l: mutate an existing melody cell (step 57, the
        // strain's first melody onset — step 0 is empty now).
        ref.patternNotes[6][57] = [65];
        location.hash = "s=" + window.__loopproof.encode(ref);
    });
    await sleep(600);
    const nearMatch = await page.evaluate(() => {
        const st = window.__simState;
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        const changed = st.patternVels[6][57];
        let restored = 0;
        for (let t = 0; t < 16; t++) for (let s = 0; s < st.pattern[0].length; s++) {
            const vs = st.patternVels[t][s];
            if (Array.isArray(vs) && vs.some((v) => typeof v === "number")) restored++;
        }
        return { changedHasVel: Array.isArray(changed) &&
            changed.some((v) => typeof v === "number"), restored };
    });
    check("moonlight: §3i near-match link restores matched cells only",
        nearMatch.restored > 300 && nearMatch.changedHasVel === false,
        JSON.stringify(nearMatch));
    // True negative: scramble a third of the cells — no published
    // state is within the agreement floor, so nothing is restored.
    await page.evaluate(() => {
        const ref = JSON.parse(JSON.stringify(
            window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference));
        let n = 0;
        for (let t = 0; t < 16; t++) for (let s = 0; s < ref.pattern[0].length; s++) {
            if (ref.pattern[t][s] && ref.patternNotes[t][s] && (n++ % 3 === 0))
                ref.patternNotes[t][s] = [30 + ((t * 7 + s * 13) % 40)];
        }
        location.hash = "s=" + window.__loopproof.encode(ref);
    });
    await sleep(600);
    const foreignVels = await page.evaluate(() =>
        window.__simState.patternVels.some((row) => row.some((c) =>
            Array.isArray(c) && c.some((v) => typeof v === "number"))));
    check("moonlight: §3i non-song link state gains no velocities",
        foreignVels === false);
    // ---------- §3l: a pre-§3l fold link upgrades wholesale ----------
    // Stephan's shared Moonlight links predate the sequential
    // re-encode: they carry the mod-16 union fold at 54.1 BPM.
    // Fold the current reference the same way, share THAT as a
    // v1 link, and the load must substitute the published
    // 168-step state — notes, velocities and bpm — not degrade
    // to flat velocities and default gates (lpFoldMatch).
    await page.evaluate(() => {
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        const W = 16;
        const fold = { bpm: 54.1,
            pattern: Array.from({ length: 16 }, () => new Array(W).fill(false)),
            patternNotes: Array.from({ length: 16 }, () => new Array(W).fill(null)),
            patternVels: null };
        for (let t = 0; t < 16; t++) {
            const acc = new Map();
            for (let s = 0; s < ref.pattern[0].length; s++) {
                if (!ref.pattern[t][s]) continue;
                const r = s % W;
                if (!acc.has(r)) acc.set(r, new Set());
                (ref.patternNotes[t][s] || []).forEach(n => acc.get(r).add(n));
            }
            for (const [r, set] of acc) {
                fold.pattern[t][r] = true;
                fold.patternNotes[t][r] = set.size ? [...set].sort((a, b) => a - b) : null;
            }
        }
        location.hash = "s=" + window.__loopproof.encode(fold);
    });
    await sleep(600);
    const foldUp = await page.evaluate(() => {
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        const st = window.__simState;
        return { bpm: st.bpm, width: st.pattern[0].length,
            notesEq: JSON.stringify(st.patternNotes) === JSON.stringify(ref.patternNotes),
            velsEq: JSON.stringify(st.patternVels) === JSON.stringify(ref.patternVels) };
    });
    check("moonlight: §3l fold link upgrades to the published 168-step state",
        foldUp.bpm === 81 && foldUp.width === 168 && foldUp.notesEq && foldUp.velsEq,
        JSON.stringify(foldUp));
    // ---------- §3f: the other four songs' velocity fold ----------
    // Each song's reference carries patternVels folded from its
    // produced MIDI (generator §3f): present and index-aligned on
    // every cell, struck layer medians within ±5 of the produced
    // performances' medians (the sounded verification's inputs —
    // the flat 110 missed them by 20–67), and NO start state
    // carries velocities (§3f lands on references only).
    const refs3f = await page.evaluate(() => window.LOOPPROOF_REFERENCES);
    // §3h: Rising's triads/figures are the PRODUCED voicings on the
    // 48-step grid (E bars [56, 59, 64] / [56, 59, 64, 68, 64, 59],
    // D figure top 74).
    const R_TRIADS = [[57, 60, 64], [60, 64, 67], [62, 66, 69], [57, 60, 65],
                      [57, 60, 64], [56, 59, 64], [57, 60, 64], [56, 59, 64]];
    const R_FIGS = [[57, 60, 64, 69, 64, 60], [60, 64, 67, 72, 67, 64],
                    [62, 66, 69, 74, 69, 66], [57, 60, 65, 69, 65, 60],
                    [57, 60, 64, 69, 64, 60], [56, 59, 64, 68, 64, 59],
                    [57, 60, 64, 69, 64, 60], [56, 59, 64, 68, 64, 59]];
    // Median-level layer classification. Canon/Für separate their
    // track-8 layers by step parity; Rising (§3h) by position in
    // the bar: bar-head triad membership = chords, the step's
    // figure pitch = picking, anything else on track 8 = melody
    // (four of its additions share a pitch with the figure at
    // their step and land in that bucket — neither median moves).
    const classify3f = (slug, t, s, p) => {
        if (t < 3) return "drums";
        if (t === 12) return "bass";
        if (slug === "house-of-the-rising-sun") {
            const bar = Math.floor(s / 6);
            if (s % 6 === 0 && R_TRIADS[bar].includes(p)) return "chords";
            if (R_FIGS[bar][s % 6] === p) return "arp";
            return "melody";
        }
        if (t === 6) return "melody";
        return s % 2 === 0 ? "chords" : "arp";
    };
    const EXP3F = {
        "canon-in-d": { chords: 76, arp: 61, bass: 81, drums: 58 },
        "canon-in-d-part-2": { chords: 76, arp: 61, bass: 81, drums: 58, melody: 108 },
        "fur-elise": { chords: 68, arp: 54, bass: 90, drums: 44, melody: 106 },
        "house-of-the-rising-sun": { chords: 73, arp: 63, bass: 81, drums: 43, melody: 105 },
    };
    for (const slug of Object.keys(EXP3F)) {
        const ref = refs3f[slug].reference;
        const layers = {};
        let ok = !!ref.patternVels;
        const W = ref.pattern[0].length; // §3h: 48 for Rising, 16 else
        for (let t = 0; t < 16 && ok; t++) for (let s = 0; s < W; s++) {
            const ns = ref.patternNotes[t][s];
            const vs = ref.patternVels && ref.patternVels[t][s];
            if (ns) {
                if (!vs || vs.length !== ns.length) { ok = false; break; }
                ns.forEach((p, j) => {
                    const L = classify3f(slug, t, s, p);
                    (layers[L] = layers[L] || []).push(vs[j]);
                });
            } else if (ref.pattern[t][s]) {
                if (!vs || vs.length !== 1) { ok = false; break; }
                (layers.drums = layers.drums || []).push(vs[0]);
            }
        }
        check(`${slug}: §3f patternVels present and index-aligned`, ok);
        check(`${slug}: §3f struck layer medians within ±5 of the produced performance`,
            Object.entries(EXP3F[slug]).every(([L, m]) =>
                layers[L] && Math.abs(median(layers[L]) - m) <= 5),
            JSON.stringify(Object.fromEntries(
                Object.keys(EXP3F[slug]).map(L => [L, layers[L] && median(layers[L])]))));
    }
    check("§3f: no start state carries patternVels (references only)",
        Object.keys(EXP3F).every(slug =>
            refs3f[slug].starts.every(st => !st.state.patternVels)));

    // ---------- §3h: Rising Sun plays the sequential cycle ----------
    // One full 48-step cycle of real playback: the strike stream
    // (step, track, pitch, velocity, gate) must equal the
    // reference cell for cell — one figure note per eighth, in
    // order — and the cycle must take the produced 15.36 s.
    const songGates8 = refs3f["house-of-the-rising-sun"].gates["8"];
    await page.evaluate(() => {
        window.__cycleLog = [];
        const proto = window.AudioEngine.prototype;
        if (!proto.__cycleWrapped) {
            const prev = proto.schedulePitch;
            proto.schedulePitch = function (pad, note, when, vel, opts) {
                const st = window.__simState;
                window.__cycleLog.push({ t: performance.now(), track: pad, note, vel,
                    gateSec: opts ? opts.gateSec : null, step: st ? st.currentStep : -1 });
                return prev.call(this, pad, note, when, vel, opts);
            };
            proto.__cycleWrapped = true;
        }
    });
    await page.select("#lp-song", "house-of-the-rising-sun");
    await sleep(300);
    await page.evaluate(() => { window.__cycleLog.length = 0; window.__velLog.length = 0; });
    await page.click("#btn-play-start");
    await sleep(17500); // one full 15.36 s cycle + margin
    await page.click("#btn-stop");
    const cyc = await page.evaluate(() => {
        const log = window.__cycleLog;
        const heads = [];
        // A cycle head is the FIRST strike of a step-0 group (the
        // bar-head cell strikes its triad + melody together).
        log.forEach((e, i) => {
            if (e.step === 0 && e.track === 8 && (i === 0 || log[i - 1].step !== 0)) heads.push(i);
        });
        if (heads.length < 2) return { error: "heads=" + heads.length, n: log.length };
        const slice = log.slice(heads[0], heads[1]);
        return { slice, dur: log[heads[1]].t - log[heads[0]].t,
                 drums: window.__velLog.length };
    });
    check("rising §3h: a full cycle of strikes captured", !cyc.error,
        cyc.error || `strikes=${cyc.slice.length} drumHits=${cyc.drums}`);
    if (!cyc.error) {
        const refR = refs3f["house-of-the-rising-sun"].reference;
        const sdR = stepDur(46.875); // 0.32 s
        const byStep = {};
        for (const e of cyc.slice) {
            (byStep[e.step] = byStep[e.step] || []).push(e);
        }
        let streamOk = true, velOk = true, gateOk = true, detail = "";
        for (let s = 0; s < 48; s++) {
            for (const t of [8, 12]) {
                const want = refR.patternNotes[t][s] || [];
                const got = (byStep[s] || []).filter(e => e.track === t);
                if (JSON.stringify(got.map(e => e.note).sort((a, b) => a - b)) !==
                    JSON.stringify([...want].sort((a, b) => a - b))) {
                    streamOk = false; detail = `step ${s} track ${t}`; break;
                }
                for (const e of got) {
                    const vs = refR.patternVels[t][s];
                    const idx = want.indexOf(e.note);
                    if (idx < 0 || !near(e.vel, vs[idx] / 127, 0.01)) velOk = false;
                    const expGate = t === 12
                        ? (s % 2 === 0 ? 3.3 : 2.9)
                        : ((refR && songGates8.steps[String(s)]) || songGates8.default);
                    if (!near(e.gateSec, expGate * sdR, 0.02)) {
                        gateOk = false; detail = `gate step ${s} track ${t}: ${e.gateSec}`;
                    }
                }
            }
            if (!streamOk) break;
        }
        check("rising §3h: played strike stream == reference, step for step (sequential figure)",
            streamOk, detail);
        check("rising §3h: every strike at its stored §3h velocity (no lead lift on the shared track)",
            velOk);
        check("rising §3h: gates follow the per-step map (melody steps 6.1, picking 1.3; bass parity 3.3/2.9)",
            gateOk, detail);
        check("rising §3h: played cycle duration ≈ the produced 15.36 s (±10%)",
            near(cyc.dur, 15360, 1536), `dur=${Math.round(cyc.dur)} ms`);
    }

    // ---------- CLEAR non-regression ----------
    await page.evaluate(() => { window.__gateLog.length = 0; });
    // #btn-clear-seq lives in the sequencer panel (hidden until that
    // view is open) — dispatch its click directly; the guard + wipe
    // path under test is the handler, not the panel tab.
    await page.evaluate(() => document.getElementById("btn-clear-seq").click());
    await sleep(300);
    const guardShown = await page.evaluate(() =>
        !document.getElementById("loop-notice").classList.contains("hidden"));
    if (guardShown) { await page.click("#loop-notice-primary"); await sleep(300); }
    const hits = await page.evaluate(() => window.__simState.pattern.flat().filter(Boolean).length);
    check("transport: CLEAR empties the machine", hits === 0, `hits=${hits} guard=${guardShown}`);

    // Baseline (verified against unmodified upstream-main on the same
    // local server): three console errors are pre-existing artefacts —
    // an https fetch (analytics) failing locally, the hardware-bridge
    // WebSocket ws://127.0.0.1:8080 being absent, and one 404. Only
    // pageerrors (JS exceptions) and NEW console errors fail here.
    const baseline = [/ERR_SSL_PROTOCOL_ERROR/, /ws:\/\/127\.0\.0\.1:8080/, /404 \(Not Found\)/];
    const newErrors = errors.filter(e => !baseline.some(r => r.test(e)));
    check("no page errors beyond the local-server baseline", newErrors.length === 0,
        newErrors.slice(0, 3).join(" | "));

    await browser.close();
    server.close();
    console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PLAYBACK CHECKS PASS");
    process.exit(failures ? 1 : 0);
})().catch(e => { console.error("E2E crashed:", e); process.exit(2); });
