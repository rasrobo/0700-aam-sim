/**
 * End-to-end test for LEARN Stages mode (web/stages.js + match.js).
 * Drives the real page in headless Chrome over a local static
 * server, with real pad strikes, through Für Elise:
 *   Listen → Try (tempo ramp on a clean loop) → drums advance →
 *   chords: empty check fails + heatmap, wrong pitch fails,
 *   retry-just-those-steps, full layer advances → checkpoint
 *   (empty machine, cumulative rebuild) advances → Bass stage.
 * Run:  NODE_PATH=/tmp/harness/node_modules node web/tests/stages.e2e.js
 * (needs puppeteer-core + a Chrome/Chromium binary; CHROME env overrides)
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

(async () => {
    const server = http.createServer((req, res) => {
        const p = path.join(WEB, decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html");
        fs.readFile(p, (err, data) => {
            if (err) { res.writeHead(404); res.end(); return; }
            res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
            res.end(data);
        });
    });
    await new Promise(r => server.listen(8901, "127.0.0.1", r));

    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: "new",
        args: ["--no-sandbox", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"],
    });
    const page = await browser.newPage();
    page.on("pageerror", e => console.log("PAGEERROR:", e.message));
    await page.goto("http://127.0.0.1:8901/index.html", { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState && window.LoopProofMatch &&
        document.querySelectorAll("#lp-song option").length >= 4 && document.getElementById("stg-start"),
        { timeout: 20000 });
    check("setup: page + stages UI mounted", true);

    const S = () => page.evaluate(() => {
        const s = window.__simState;
        return { bpm: s.bpm, playing: s.isPlaying, overdub: s.isOverdubbing, step: s.currentStep,
                 sixteen: s.sixteenLevel, kgPad: s.keygroupPad,
                 pattern: JSON.stringify(s.pattern), notes: JSON.stringify(s.patternNotes),
                 hits: s.pattern.flat().filter(Boolean).length };
    });
    const title = () => page.evaluate(() => document.getElementById("stg-title").textContent);
    const status = () => page.evaluate(() => document.getElementById("stg-status").textContent);
    // One real click first: loads the bundled samples (first-gesture rule).
    await page.click('.pad[data-pad="1"]');
    await page.waitForFunction(() => window.__audio.samplesReady, { timeout: 30000 });
    check("setup: samples ready", true);
    const root8 = await page.evaluate(() => window.__audio.sampleNotes[8]);
    const root12 = await page.evaluate(() => window.__audio.sampleNotes[12]);

    // Strike a pad (track = pad index) via its real mousedown listener.
    const strike = (track) => page.evaluate((t) => {
        const el = document.querySelector(`.pad[data-pad="${t + 1}"]`);
        el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }, track);
    // Wait for the playhead to reach a step, then strike.
    const strikeAt = async (track, step) => {
        await page.waitForFunction((st) => window.__simState.currentStep === st, { timeout: 30000 }, step);
        await strike(track);
    };
    const ref = (slug) => page.evaluate((sl) => {
        const r = window.LOOPPROOF_REFERENCES[sl].reference;
        return { pattern: r.pattern, notes: r.patternNotes, bpm: r.bpm };
    }, slug);
    const FE = await ref("fur-elise");

    // ---------- Start stages ----------
    await page.select("#lp-song", "fur-elise");
    await sleep(150);
    await page.click("#stg-start");
    await sleep(150);
    check("stages: card opens at Stage 1 — Drums", (await title()).includes("Stage 1 of 8") && (await title()).includes("Drums"), await title());
    check("stages: start status lists the build order", (await status()).includes("Drums"), (await status()).slice(0, 60));

    // ---------- Listen ----------
    await page.click("#stg-listen");
    await sleep(250);
    let s = await S();
    const stage1Target = await page.evaluate(() => {
        const st = window.LoopProofMatch.deriveStages(window.LOOPPROOF_REFERENCES["fur-elise"])[0];
        return JSON.stringify(st.targetState.pattern);
    });
    check("listen: playing the stage target (drums only)", s.playing && s.pattern === stage1Target);
    await page.click("#btn-stop");

    // ---------- Try stage 1: tempo ramp on a clean partial loop ----------
    await page.click("#stg-try");
    await sleep(250);
    s = await S();
    check("try: playing with overdub on, machine emptied for the layer", s.playing && s.overdub && s.hits === 0, `hits=${s.hits}`);
    check("try: practice tempo starts at 70%", Math.abs(s.bpm - FE.bpm * 0.7) < 0.2, `bpm=${s.bpm} song=${FE.bpm}`);
    // Loop 1: kick only (correct, partial) → clean loop → ramp +5%.
    for (const st of [0, 4, 8, 12]) await strikeAt(0, st);
    await page.waitForFunction((b) => window.__simState.bpm > b + 1, { timeout: 30000 }, FE.bpm * 0.7);
    s = await S();
    check("ramp: clean partial loop lifts tempo 5%", Math.abs(s.bpm - FE.bpm * 0.75) < 0.2, `bpm=${s.bpm}`);
    check("ramp: still on stage 1 (no advance without the full layer)", (await title()).includes("Stage 1"));
    // Loop 2+: the rest of the drums. Verify-and-retry: a strike
    // that lands a step late under load is simply struck again on
    // the next pass (overdub striking is idempotent).
    const recordHits = async (todoList, timeoutMs) => {
        const todo = new Set(todoList.map(([t, st]) => t + "," + st));
        const dl = Date.now() + timeoutMs;
        while (todo.size && Date.now() < dl) {
            const cur = (await S()).step;
            for (const key of [...todo]) {
                const [t, st] = key.split(",").map(Number);
                if (st === cur) await strike(t);
            }
            await sleep(120);
            const pat = await page.evaluate(() => window.__simState.pattern);
            for (const key of [...todo]) {
                const [t, st] = key.split(",").map(Number);
                if (pat[t][st]) todo.delete(key);
            }
        }
        return todo.size === 0;
    };
    await recordHits([[0, 0], [0, 4], [0, 8], [0, 12],
                      [2, 0], [2, 2], [2, 4], [2, 6], [2, 8], [2, 10], [2, 12], [2, 14],
                      [1, 6], [1, 14]], 120000);
    await page.waitForFunction(() => document.getElementById("stg-title").textContent.includes("Stage 2"),
        { timeout: 40000 });
    check("advance: full drums layer → Stage 2 (Chords)", (await title()).includes("Chords"), await title());
    const prog = await page.evaluate(() => JSON.parse(localStorage.getItem(
        window.__aamPlayers ? window.__aamPlayers.key("loopproof.stages.v1") : "loopproof.stages.v1") || "{}"));
    check("progress: saved client-side at stage index 1", prog["fur-elise"] && prog["fur-elise"].idx === 1);

    // ---------- Stage 2 (Chords): failure paths first ----------
    // The Chords stage teaches the first instalment of track 8
    // (the rest arrives as "Broken chords") — count it from the data.
    const chordsRequired = await page.evaluate(() =>
        window.LoopProofMatch.deriveStages(window.LOOPPROOF_REFERENCES["fur-elise"])[1].requiredCells.length);
    await page.click("#stg-showme");
    await sleep(120);
    const ghostCells = await page.evaluate(() => document.querySelectorAll("#stg-strip .stg-cell.is-target, #stg-strip .stg-cell.is-both").length);
    check("show me: ghost strip reveals the target layer", ghostCells === chordsRequired, `cells=${ghostCells} required=${chordsRequired}`);
    await page.click("#stg-showme"); // hide again

    await page.click("#stg-try");
    await sleep(250);
    s = await S();
    check("try chords: keygroup auto-armed on track 8", s.sixteen && s.kgPad === 8, `16L=${s.sixteen} kg=${s.kgPad}`);
    await page.click("#stg-check");
    await sleep(150);
    check("check: empty layer does not advance", (await title()).includes("Stage 2"));
    const heatMissed = await page.evaluate(() => document.querySelectorAll("#stg-heat .stg-cell.is-missed").length);
    check("heatmap: missed steps shown", heatMissed === chordsRequired, `missed=${heatMissed} required=${chordsRequired}`);
    // Wrong pitch: strike A#3 (58) — off the target chord — at step 0.
    await page.waitForFunction(() => window.__simState.currentStep === 0, { timeout: 30000 });
    await strike(4 + (58 - root8));
    await page.click("#stg-check");
    await sleep(150);
    const heatWrong = await page.evaluate(() => document.querySelectorAll("#stg-heat .stg-cell.is-wrong").length);
    check("check: wrong pitch does not advance, heatmap marks it", (await title()).includes("Stage 2") && heatWrong === 1, `wrong=${heatWrong}`);
    // Retry just those steps: the bad cell is cleared, Try resumes.
    await page.click("#stg-retry");
    await sleep(250);
    s = await S();
    const cell00 = await page.evaluate(() => window.__simState.pattern[8][0]);
    check("retry: missed/wrong steps cleared, playing again", cell00 === false && s.playing === true);
    await page.click("#btn-stop");
    await page.click("#stg-try"); // fresh Try for the full layer
    await sleep(200);
    // Record the whole chords layer: when the playhead reaches a
    // step, strike its whole chord in ONE in-page dispatch (several
    // evaluate round-trips would spill notes into the next step).
    // A step leaves the TODO list only when the recorded cell
    // matches the target; overdub striking is idempotent.
    const strikeChord = (step, notes, root) => page.evaluate((st, ns, rt) => {
        for (const n of ns) {
            const el = document.querySelector(`.pad[data-pad="${4 + (n - rt) + 1}"]`);
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        }
    }, step, notes, root);
    const recordLayer = async (track, targetNotes, root, timeoutMs) => {
        const todo = new Map();
        for (let st = 0; st < 16; st++) if (targetNotes[st]) todo.set(st, targetNotes[st]);
        const dl = Date.now() + timeoutMs;
        while (todo.size && Date.now() < dl) {
            const cur = (await S()).step;
            if (todo.has(cur)) {
                await strikeChord(cur, todo.get(cur), root);
                await sleep(30);
                const got = await page.evaluate((t, st) => window.__simState.patternNotes[t][st], track, cur);
                if (JSON.stringify(got) === JSON.stringify(todo.get(cur))) todo.delete(cur);
            }
            await sleep(40);
        }
        return todo.size === 0;
    };
    const stageNotes = (idx, track) => page.evaluate((i, t) =>
        window.LoopProofMatch.deriveStages(window.LOOPPROOF_REFERENCES["fur-elise"])[i].targetState.patternNotes[t], idx, track);
    await recordLayer(8, await stageNotes(1, 8), root8, 240000);
    await page.waitForFunction(() => document.getElementById("stg-title").textContent.includes("Stage 3"),
        { timeout: 60000 });
    check("advance: full chords layer → Stage 3 (Checkpoint)", (await title()).includes("Checkpoint"), await title());

    // ---------- Stage 3: checkpoint = cumulative rebuild ----------
    await page.click("#stg-try");
    await sleep(250);
    s = await S();
    check("checkpoint try: machine fully emptied", s.hits === 0, `hits=${s.hits}`);
    // Rebuild drums + chords from memory. Drums first with plain
    // pads (16 LEVEL stays off for a mixed stage — an armed
    // keygroup would capture drum strikes as pitched hits), then
    // arm the chords keygroup while stopped, as on the hardware.
    await recordHits([[0, 0], [0, 4], [0, 8], [0, 12],
                      [2, 0], [2, 2], [2, 4], [2, 6], [2, 8], [2, 10], [2, 12], [2, 14],
                      [1, 6], [1, 14]], 120000);
    await page.click("#btn-stop");
    await strike(8);
    await page.click("#btn-16-level");
    s = await S();
    check("checkpoint: keygroup armed manually for the chords rebuild", s.sixteen && s.kgPad === 8);
    await page.click("#btn-overdub");
    await page.click("#btn-play-start");
    await recordLayer(8, await stageNotes(2, 8), root8, 240000);
    await page.waitForFunction(() => document.getElementById("stg-title").textContent.includes("Stage 4"),
        { timeout: 60000 });
    check("checkpoint: cumulative rebuild advances → Stage 4 (Bass)", (await title()).includes("Bass"), await title());

    // ---------- Exit + free play non-regression ----------
    await page.click("#stg-exit");
    await page.select("#lp-song", "canon-in-d");
    // Song select SWITCHES immediately (2026-12-03 fix): the built
    // loop is stashed to the player slot and the notice bar offers
    // Undo — it is not a confirm, so do NOT click its primary (that
    // would undo the load). Dismiss it like a user moving on would.
    await sleep(200);
    const noticeShown = await page.evaluate(() =>
        !document.getElementById("loop-notice").classList.contains("hidden"));
    if (noticeShown) { await page.click("#loop-notice-secondary"); await sleep(200); }
    s = await S();
    const canon = await ref("canon-in-d");
    check("non-regression: song select still loads the finished loop",
        s.pattern === JSON.stringify(canon.pattern) && Math.abs(s.bpm - canon.bpm) < 0.06);
    check("non-regression: root12 read for the record", typeof root12 === "number", `root12=${root12}`);

    // ---------- §3h: Rising Sun stages run on the 48-step cycle ----------
    await page.select("#lp-song", "house-of-the-rising-sun");
    await sleep(200);
    // Same notice-bar contract as above: a visible bar after a song
    // select is the Undo notice, never a pending confirm.
    const notice2 = await page.evaluate(() =>
        !document.getElementById("loop-notice").classList.contains("hidden"));
    if (notice2) { await page.click("#loop-notice-secondary"); await sleep(200); }
    await page.click("#stg-start");
    await sleep(150);
    check("§3h stages: card opens at Stage 1 of 8 — Drums",
        (await title()).includes("Stage 1 of 8") && (await title()).includes("Drums"), await title());
    check("§3h stages: build order names the sequential layers",
        (await status()).includes("Drums → Chords → Bass → Picking → Melody"),
        (await status()).slice(0, 110));
    await page.click("#stg-showme");
    await sleep(120);
    const stripCells = await page.evaluate(() => document.querySelectorAll("#stg-strip .stg-cell").length);
    const drumsRequired = await page.evaluate(() =>
        window.LoopProofMatch.deriveStages(window.LOOPPROOF_REFERENCES["house-of-the-rising-sun"])[0].requiredCells.length);
    check("§3h stages: ghost strip spans the full 48-step cycle (3 drum tracks x 48)",
        stripCells === 144, `cells=${stripCells} required=${drumsRequired}`);
    await page.click("#stg-showme");
    await page.click("#stg-listen");
    await sleep(250);
    s = await S();
    const risingStage1 = await page.evaluate(() => {
        const st = window.LoopProofMatch.deriveStages(window.LOOPPROOF_REFERENCES["house-of-the-rising-sun"])[0];
        return JSON.stringify(st.targetState.pattern);
    });
    check("§3h stages: Listen plays the 48-wide stage target", s.playing && s.pattern === risingStage1);
    await page.click("#btn-stop");
    await page.click("#stg-exit");

    await browser.close();
    server.close();
    console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL E2E CHECKS PASS");
    process.exit(failures ? 1 : 0);
})().catch(e => { console.error("E2E ERROR:", e.message); process.exit(2); });
