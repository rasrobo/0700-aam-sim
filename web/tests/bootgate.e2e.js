/**
 * End-to-end test for §3k (Stephan's directive, 2026-12-03): the
 * machine boots EMPTY (the "When the Saints Go Marching In" boot
 * default is gone) and PLAY is inert on an empty grid.
 *   - fresh load: the pattern is all-false; PLAY and PLAY START
 *     produce zero strikes and the transport never starts;
 *   - LEARN Moonlight: PLAY sounds it at the established audit
 *     medians (melody 107 / chords 48 / bass 60 / triplets 54);
 *   - Stephan's v1 Moonlight share link: PLAY works with the same
 *     §3i/§3j medians (the fuzzy restore identifies the song);
 *   - free play: one cell tapped into the grid by hand is enough —
 *     PLAY starts and sounds it.
 * The Stages exemption (Try phases start the transport on an empty
 * grid) is covered by stages.e2e.js, whose checkpoint flow depends
 * on it.
 * Run:  NODE_PATH=<dir with puppeteer-core> node web/tests/bootgate.e2e.js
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
const BASE = "http://127.0.0.1:8917/index.html";

// Stephan's own v1 Moonlight link (the one from his 2026-12-02
// report; the same payload linkvels.e2e.js pins).
const STEPHAN_LINK = "eyJ2IjoxLCJicG0iOjU0LjEsImNlbGxzIjp7IjAsMCI6W10sIjAsNiI6W10sIjEsNiI6W10sIjIsMCI6W10sIjIsMyI6W10sIjIsNiI6W10sIjIsOSI6W10sIjYsMCI6WzY0XSwiNiwxIjpbNjddLCI2LDIiOls2Nl0sIjYsMyI6WzY3XSwiNiw0IjpbNjhdLCI2LDUiOls2OF0sIjYsNiI6WzY3XSwiNiw3IjpbNjhdLCI2LDgiOls2OF0sIjYsOSI6WzY4XSwiNiwxMCI6WzY2XSwiNiwxMSI6WzY4XSwiNiwxMiI6WzY4XSwiNiwxMyI6WzcxXSwiNiwxNCI6WzY5XSwiNywwIjpbNTksNjEsNjIsNjQsNjYsNjhdLCI3LDIiOls1OCw2MSw2Nl0sIjcsNCI6WzU2LDU5LDYwLDYzLDY0LDY3XSwiNyw2IjpbNTUsNTksNjRdLCI3LDciOls1OSw2NCw2N10sIjcsOCI6WzU3LDU5LDYxLDYyLDY0LDY3LDY4XSwiNywxMCI6WzU4LDYxLDY0XSwiNywxMiI6WzU2LDU5LDYwLDYxLDYyLDYzLDY0LDY3LDY4XSwiNywxNCI6WzU3LDUxLDYyLDY2XSwiMTMsMCI6WzM3LDQwLDQ0LDQ3LDQ5XSwiMTMsMiI6WzQyXSwiMTMsNCI6WzM2LDQ0LDQ3LDQ4XSwiMTMsNiI6WzQwXSwiMTMsNyI6WzQ3XSwiMTMsOCI6WzM3LDM4LDQ1LDQ5LDUwXSwiMTMsOSI6WzQzXSwiMTMsMTAiOls0NCw0Niw0N10sIjEzLDEyIjpbMzYsNDAsNDIsNDQsNDcsNDhdLCIxMywxNCI6WzQyXSwiMTUsMCI6WzUyLDU0LDU2LDU5LDYxLDYzLDY1XSwiMTUsMSI6WzU1LDU2LDU3LDU5LDYxLDYyLDY0XSwiMTUsMiI6WzU0LDU1LDU2LDU5LDYxLDYyLDY0XSwiMTUsMyI6WzU0LDU2LDU4LDU5LDYxLDYzLDY1XSwiMTUsNCI6WzU1LDU2LDU5LDYxLDY0XSwiMTUsNSI6WzU0LDU1LDU2LDU5LDYwLDYyLDY0XSwiMTUsNiI6WzU1LDU2LDU4LDU5LDYxLDYzLDY1XSwiMTUsNyI6WzU1LDU2LDU5LDYxLDY0XSwiMTUsOCI6WzU1LDU2LDU3LDU5LDYxLDY0XSwiMTUsOSI6WzUyLDU2LDU5LDYxLDY0XSwiMTUsMTUiOls1NSw1Niw1Nyw1OSw2MSw2NCw2NV0sIjE1LDExIjpbNTUsNTYsNTcsNTksNjEsNjRdLCIxNSwxMiI6WzU0LDU1LDU2LDU5LDYxLDYzLDY0XSwiMTUsMTMiOls1NCw1Nyw1OSw2MSw2Myw2NCw2NV0sIjE1LDE0IjpbNTUsNTcsNTksNjAsNjEsNjIsNjRdLCIxNSwxNSI6WzU0LDU1LDU2LDU5LDYxLDYyLDYzLDY0XX19";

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
    await new Promise(r => server.listen(8917, "127.0.0.1", r));

    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: "new",
        args: ["--no-sandbox", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"],
    });
    const page = await browser.newPage();
    page.on("pageerror", e => console.log("PAGEERROR:", e.message));

    // Same strike capture as playback.e2e: schedulePitch for pitched
    // strikes, the _sampleVoice funnel for everything else.
    await page.evaluateOnNewDocument(() => {
        window.__gateLog = [];
        window.__velLog = [];
        const poll = () => {
            if (window.AudioEngine && !window.__gateWrapped) {
                window.__gateWrapped = true;
                const proto = window.AudioEngine.prototype;
                const orig = proto.schedulePitch;
                proto.schedulePitch = function (pad, note, when, vel, opts) {
                    window.__gateLog.push({ track: pad, note, vel, gateSec: opts ? opts.gateSec : null });
                    return orig.call(this, pad, note, when, vel, opts);
                };
                const origVoice = proto._sampleVoice;
                proto._sampleVoice = function (name, velNorm, when, rate, opts) {
                    window.__velLog.push({ name, vel: velNorm });
                    return origVoice.call(this, name, velNorm, when, rate, opts);
                };
            } else if (!window.AudioEngine) setTimeout(poll, 5);
        };
        poll();
    });

    const state = () => page.evaluate(() => {
        const s = window.__simState;
        return { playing: s.isPlaying, step: s.currentStep,
                 hits: s.pattern.flat().filter(Boolean).length };
    });
    const strikeCount = () => page.evaluate(() =>
        window.__gateLog.length + window.__velLog.length);
    const clearLogs = () => page.evaluate(() => {
        window.__gateLog.length = 0; window.__velLog.length = 0;
    });
    // Sounded per-role medians from the pitched strike log, the
    // linkvels.e2e method; Moonlight's leadGain is 1.0 (no lift).
    const moonMedians = () => page.evaluate(() => {
        const song = window.LOOPPROOF_REFERENCES["moonlight-sonata"];
        const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
        const got = {};
        for (const e of window.__gateLog) {
            const role = song.roles[String(e.track)];
            if (!role || role.startsWith("Drums")) continue;
            (got[role] = got[role] || []).push(Math.round(e.vel * 127));
        }
        return Object.fromEntries(Object.entries(got).map(([k, v]) => [k, med(v)]));
    });
    const expectMoon = { Melody: 107, Chords: 48, Bass: 60, Triplets: 54 };
    const moonOk = (m) => ["Melody", "Chords", "Bass", "Triplets"]
        .every(r => m[r] != null && Math.abs(m[r] - expectMoon[r]) <= 5);

    // ---------- 1) Fresh load: empty grid, PLAY inert ----------
    await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState &&
        document.querySelectorAll("#lp-song option").length >= 5, { timeout: 20000 });
    let s = await state();
    check("boot: pattern is empty on a fresh load (no Saints default)", s.hits === 0, `hits=${s.hits}`);
    await clearLogs();
    await page.click("#btn-play");
    await sleep(1500);
    s = await state();
    check("boot: PLAY on an empty grid never starts the transport",
        s.playing === false && s.step === 0, `playing=${s.playing} step=${s.step}`);
    check("boot: PLAY on an empty grid produces zero strikes",
        (await strikeCount()) === 0, `strikes=${await strikeCount()}`);
    await page.click("#btn-play-start");
    await sleep(800);
    s = await state();
    check("boot: PLAY START on an empty grid is inert too",
        s.playing === false && (await strikeCount()) === 0,
        `playing=${s.playing} strikes=${await strikeCount()}`);

    // ---------- 2) LEARN Moonlight plays at the audit medians ----------
    await page.select("#lp-song", "moonlight-sonata");
    await sleep(300);
    s = await state();
    check("learn: Moonlight load fills the grid", s.hits > 0, `hits=${s.hits}`);
    await clearLogs();
    await page.click("#btn-play-start");
    // §3l: 13 s at 81 BPM covers steps 0-70 — past the melody's
    // first onsets (step 57), so all four pitched roles sound.
    await sleep(13000);
    await page.click("#btn-stop");
    const mLearn = await moonMedians();
    check("learn: Moonlight sounded medians match 107/48/60/54 (±5)",
        moonOk(mLearn), JSON.stringify(mLearn));

    // ---------- 3) Stephan's v1 link plays with the same medians ----------
    await page.goto(BASE + "#s=" + STEPHAN_LINK, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState &&
        window.__simState.pattern.flat().filter(Boolean).length > 0, { timeout: 20000 });
    await clearLogs();
    await page.click("#btn-play");
    // §3l: the v1 fold link upgrades to the 168-step state at
    // load (lpFoldMatch); same 13 s window as the LEARN leg.
    await sleep(13000);
    await page.click("#btn-stop");
    const mLink = await moonMedians();
    check("link: Stephan's v1 Moonlight link plays at 107/48/60/54 (±5)",
        moonOk(mLink), JSON.stringify(mLink));

    // ---------- 4) Free play: one hand-tapped cell is enough ----------
    await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState &&
        document.querySelector(".step-btn"), { timeout: 20000 });
    await page.evaluate(() => { window.__simState.bpm = 240; });
    // Tap one step cell in the grid, as a user would.
    await page.evaluate(() => {
        const btn = document.querySelector('.step-btn[data-step="0"]') ||
                    document.querySelector(".step-btn");
        btn.click();
    });
    s = await state();
    check("free play: one tapped cell lands in the pattern", s.hits === 1, `hits=${s.hits}`);
    await clearLogs();
    await page.click("#btn-play");
    s = await state();
    check("free play: PLAY starts with a single user cell", s.playing === true,
        `playing=${s.playing}`);
    // The cell strikes once per 1 s loop; the sampler path (what the
    // capture wraps) takes over once the bundled samples finish
    // loading after the PLAY gesture, so poll for the first captured
    // strike rather than assuming it lands in the first loop.
    let sounded = true;
    try {
        await page.waitForFunction(() =>
            window.__gateLog.length + window.__velLog.length >= 1, { timeout: 12000 });
    } catch (e) { sounded = false; }
    check("free play: the user's cell sounds", sounded,
        `strikes=${await strikeCount()}`);
    await page.click("#btn-stop");

    await browser.close();
    server.close();
    console.log(failures === 0 ? "\nALL BOOT-GATE CHECKS PASS" : `\n${failures} CHECK(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error("E2E ERROR:", e.message); process.exit(2); });
