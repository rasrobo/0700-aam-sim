/**
 * End-to-end test for the STOP AFTER (loop-stop) transport control
 * (web/index.html #loop-stop-count + web/app.js loop-stop logic).
 * Drives the real page in headless Chrome over a local static server.
 * Pins the contract (Stephan's decision, 2026-12-01):
 *   (a) OFF by default — playback loops forever until stopped by hand;
 *   (b) armed with N=2, playback stops on its own exactly at the end of
 *       the 2nd full loop (step wrapped to 0, pattern intact, STOP's
 *       end state), with the countdown shown while it runs;
 *   (c) pressing STOP mid-run resets the countdown to the full count;
 *   (d) pressing PLAY mid-run restarts the countdown;
 *   (e) disarming (OFF) mid-run lets playback run on.
 * §3k note: this suite used to run on the Saints boot pattern. The
 * machine now boots empty and PLAY is inert on an empty grid, so the
 * setup seeds a minimal groove of its own before pressing PLAY.
 * Run:  NODE_PATH=/tmp/harness/node_modules node web/tests/loopstop.e2e.js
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
        const p = path.join(WEB, decodeURIComponent(req.url.split("?")[0]).replace(/^\//, "") || "index.html");
        fs.readFile(p, (err, data) => {
            if (err) { res.writeHead(404); res.end(); return; }
            res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
            res.end(data);
        });
    });
    await new Promise(r => server.listen(8903, "127.0.0.1", r));

    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: "new",
        args: ["--no-sandbox", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"],
    });
    const page = await browser.newPage();
    page.on("pageerror", e => console.log("PAGEERROR:", e.message));
    await page.goto("http://127.0.0.1:8903/index.html", { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__simState && document.getElementById("loop-stop-count"),
        { timeout: 20000 });
    check("setup: page + STOP AFTER control mounted", true);

    const S = () => page.evaluate(() => {
        const s = window.__simState;
        return { playing: s.isPlaying, step: s.currentStep, loopStop: s.loopStop,
                 loopsLeft: s.loopsLeft, hits: s.pattern.flat().filter(Boolean).length,
                 sel: document.getElementById("loop-stop-count").value,
                 left: document.getElementById("loop-stop-left").textContent,
                 stopActive: document.getElementById("btn-stop").classList.contains("active") };
    });
    const click = (id) => page.evaluate((i) => document.getElementById(i).click(), id);
    const setBpm = (bpm) => page.evaluate((b) => { window.__simState.bpm = b; }, bpm);
    const armWraps = () => page.evaluate(() => {
        window.__wraps = 0;
        let prev = window.__simState.currentStep;
        if (window.__wrapTimer) clearInterval(window.__wrapTimer);
        window.__wrapTimer = setInterval(() => {
            const s = window.__simState.currentStep;
            if (prev > s) window.__wraps++;
            prev = s;
        }, 10);
    });
    const wraps = () => page.evaluate(() => window.__wraps);
    const waitFor = async (fn, timeout, label) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) { if (await fn()) return true; await sleep(60); }
        throw new Error("timeout waiting for " + label);
    };

    // 280 BPM -> step = 53.6ms, one 16-step loop ~= 857ms.
    await setBpm(280);

    // §3k: no boot pattern any more — seed a minimal groove (kick on
    // 1 and 3, snare on 2 and 4) so PLAY has something to play.
    await page.evaluate(() => {
        const st = window.__simState;
        [0, 8].forEach(s => { st.pattern[0][s] = true; });
        [4, 12].forEach(s => { st.pattern[1][s] = true; });
    });

    // (a) OFF by default: never stops on its own.
    let s = await S();
    check("default: control OFF, state disarmed", s.sel === "0" && s.loopStop === 0 && s.left === "",
        `sel=${s.sel} loopStop=${s.loopStop}`);
    await armWraps();
    await click("btn-play");
    // Poll for 2 full loops instead of sleeping a fixed ~2.5 loops:
    // this VM's timers run at variable rate under load, and the
    // pinned contract is "never stops on its own", not a wall-clock
    // duration. (Same waitFor style as scenario (b).)
    await waitFor(async () => (await wraps()) >= 2, 12000, "2 full loops");
    s = await S();
    check("off: still playing after 2 full loops", s.playing === true && (await wraps()) >= 2,
        `playing=${s.playing} wraps=${await wraps()}`);
    await click("btn-stop");

    // (b) Armed N=2: stops at the 2nd loop boundary, countdown visible.
    const hitsBefore = (await S()).hits;
    await page.select("#loop-stop-count", "2");
    s = await S();
    check("arm: selecting 2 sets loopStop + readout", s.loopStop === 2 && s.loopsLeft === 2 && s.left === "STOPS AFTER 2",
        `loopStop=${s.loopStop} left="${s.left}"`);
    await click("btn-play-start");
    await armWraps(); // baseline AFTER play-start zeroes the step (its jump to 0 is not a loop)
    await waitFor(async () => (await S()).left === "1 LEFT", 2500, "countdown to 1 LEFT");
    check("countdown: readout shows 1 LEFT during the final loop", true);
    await waitFor(async () => !(await S()).playing, 4000, "auto-stop");
    s = await S();
    check("auto-stop: playback stopped by itself", s.playing === false);
    check("auto-stop: exactly 2 full loops played", (await wraps()) === 2, `wraps=${await wraps()}`);
    check("auto-stop: stopped on the boundary (step 0, STOP active)",
        s.step === 0 && s.stopActive === true, `step=${s.step} stopActive=${s.stopActive}`);
    check("auto-stop: pattern intact, countdown reset for the next run",
        s.hits === hitsBefore && s.loopsLeft === 2 && s.left === "STOPS AFTER 2",
        `hits=${s.hits}/${hitsBefore} loopsLeft=${s.loopsLeft}`);

    // (c) Manual STOP mid-run resets the countdown.
    await page.select("#loop-stop-count", "8");
    await click("btn-play");
    await waitFor(async () => (await S()).loopsLeft === 7, 2500, "first loop counted down");
    await click("btn-stop");
    s = await S();
    check("manual STOP: countdown reset to the full count", s.playing === false && s.loopsLeft === 8,
        `loopsLeft=${s.loopsLeft}`);

    // (d) Manual PLAY mid-run restarts the countdown.
    await page.select("#loop-stop-count", "2");
    await click("btn-play");
    await waitFor(async () => (await S()).loopsLeft === 1, 2500, "counted down to 1");
    await click("btn-play");
    s = await S();
    check("manual PLAY: countdown restarted at the full count", s.playing === true && s.loopsLeft === 2,
        `loopsLeft=${s.loopsLeft}`);
    await click("btn-stop");

    // (e) Disarming mid-run lets playback run on past the count.
    await page.select("#loop-stop-count", "1");
    await armWraps();
    await click("btn-play");
    await sleep(300); // mid first (and only armed) loop
    await page.select("#loop-stop-count", "0");
    // The armed stop would have fired at the first loop boundary;
    // poll until the playhead has wrapped twice (well past it),
    // however long this VM's timers take to get there.
    await waitFor(async () => (await wraps()) >= 2, 12000, "2 wraps past the disarm");
    s = await S();
    check("disarm mid-run: playback runs on", s.playing === true && (await wraps()) >= 2,
        `playing=${s.playing} wraps=${await wraps()}`);
    await click("btn-stop");

    await browser.close();
    server.close();
    console.log(failures === 0 ? "\nALL LOOP-STOP CHECKS PASS" : `\n${failures} CHECK(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error("E2E ERROR:", e.message); process.exit(2); });
