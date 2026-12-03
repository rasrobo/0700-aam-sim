/**
 * End-to-end test for §3i link-velocity survival in web/app.js:
 *   - v2 share links carry the velocity lane: encodeLink -> decode
 *     round-trips every song's patternVels pitch-aligned.
 *   - v1 links (cells only) for ANY of the five songs restore that
 *     song's velocities at load (PR #12's Moonlight-only exact
 *     restore, generalized), and the URL the app rewrites after the
 *     load is a v2 link carrying them (self-healing).
 *   - A v1 link that ALMOST matches a song (Stephan's Moonlight
 *     link of 2026-12-02: 54/57 non-empty cells, 94.7%) restores
 *     the velocities of the cells that match exactly, identifies
 *     the song for the layer context (gates), and SOUNDS at the
 *     reference's layer medians when played.
 *   - A state that matches no song (35% of cells scrambled) gains
 *     no velocities and no song identity.
 *   - The player-switch path restores a stashed v1 song state the
 *     same way (it previously applied the raw snapshot).
 * Run:  NODE_PATH=<dir with puppeteer-core> node web/tests/linkvels.e2e.js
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

// Stephan's Moonlight link as transcribed in chat, 2026-12-02 —
// the fixture for the fuzzy restore. It differs from the stored
// reference in exactly 3 of 57 non-empty cells.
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
    await new Promise(r => server.listen(8913, "127.0.0.1", r));

    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: "new",
        args: ["--no-sandbox", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--no-proxy-server"],
    });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push("pageerror: " + e.message));
    page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
    await page.evaluateOnNewDocument(() => {
        window.__gateLog = [];
        const poll = () => {
            if (window.AudioEngine && !window.__gateWrapped) {
                window.__gateWrapped = true;
                const proto = window.AudioEngine.prototype;
                const orig = proto.schedulePitch;
                proto.schedulePitch = function (pad, note, when, vel, opts) {
                    window.__gateLog.push({ track: pad, note, vel, gateSec: opts ? opts.gateSec : null });
                    return orig.call(this, pad, note, when, vel, opts);
                };
            } else if (!window.AudioEngine) setTimeout(poll, 5);
        };
        poll();
    });

    const BASE = "http://127.0.0.1:8913/index.html";
    await page.goto(BASE, { waitUntil: "networkidle2", timeout: 60000 });
    await page.waitForFunction(() => window.__loopproof &&
        document.querySelectorAll("#lp-song option").length >= 5, { timeout: 20000 });
    check("setup: page + LEARN mounted (5 songs)", true);

    // Pitch-aligned velocity comparison between two snapshots:
    // for every cell, the note->velocity maps must agree.
    const velsEqual = (a, b) => page.evaluate((x, y) => {
        const map = (snap, t, s) => {
            const m = {};
            const ns = snap.patternNotes && snap.patternNotes[t][s];
            const vs = snap.patternVels && snap.patternVels[t][s];
            if (Array.isArray(ns) && Array.isArray(vs))
                ns.forEach((n, i) => { if (typeof vs[i] === "number") m[n] = vs[i]; });
            return m;
        };
        for (let t = 0; t < 16; t++) {
            const w = Math.max(x.pattern[t].length, y.pattern[t].length);
            for (let s = 0; s < w; s++) {
                const ma = map(x, t, s), mb = map(y, t, s);
                const ka = Object.keys(ma), kb = Object.keys(mb);
                if (ka.length !== kb.length) return `cell ${t},${s}: ${ka.length} vs ${kb.length} velocities`;
                for (const k of ka) if (ma[k] !== mb[k]) return `cell ${t},${s} note ${k}: ${ma[k]} vs ${mb[k]}`;
            }
        }
        return null;
    }, a, b);

    const slugs = await page.evaluate(() => Object.keys(window.LOOPPROOF_REFERENCES));

    // ---------- v2 round-trip + v1 restore, every song ----------
    for (const slug of slugs) {
        const ref = await page.evaluate((s) => window.LOOPPROOF_REFERENCES[s].reference, slug);
        const rt = await page.evaluate((s) => {
            const LP = window.__loopproof;
            const r = window.LOOPPROOF_REFERENCES[s].reference;
            return { v2: LP.encodeLink(r), dec2: LP.decode(LP.encodeLink(r)),
                     v1: LP.encode(r) };
        }, slug);
        check(`${slug}: v2 link round-trips the full velocity lane`,
            (await velsEqual(rt.dec2, ref)) === null, await velsEqual(rt.dec2, ref) || "");
        // Load the v1 link (cells only) — velocities must be restored.
        await page.evaluate((h) => { location.hash = "s=" + h; }, rt.v1);
        await sleep(250);
        const cur = await page.evaluate(() => window.__loopproof.snapshot());
        check(`${slug}: v1 link load restores the song's velocities`,
            (await velsEqual(cur, ref)) === null, await velsEqual(cur, ref) || "");
        const ident = await page.evaluate(() => window.__loopproof.identifySong(window.__loopproof.snapshot()));
        check(`${slug}: v1 link load identifies the song`, ident === slug, String(ident));
        // The rewritten URL is a v2 link that itself carries the lane.
        const rewritten = await page.evaluate(() => location.hash.slice(3));
        const decRe = await page.evaluate((h) => window.__loopproof.decode(h), rewritten);
        check(`${slug}: post-load URL is a self-healing v2 link`,
            (await velsEqual(decRe, ref)) === null, await velsEqual(decRe, ref) || "");
    }

    // ---------- Stephan's link: fuzzy restore + sounded medians ----------
    await page.goto(BASE + "#s=" + STEPHAN_LINK, { waitUntil: "networkidle2", timeout: 60000 });
    // §3l: the fold link now UPGRADES at load (lpFoldMatch) to
    // the 168-step sequential reference — wait for its first
    // melody onset (step 57) to exist in the loaded snapshot.
    await page.waitForFunction(() => window.__loopproof &&
        window.__loopproof.snapshot().patternNotes[6][57] != null,
        { timeout: 20000 }).catch(() => {});
    await sleep(300);
    const sIdent = await page.evaluate(() => window.__loopproof.fuzzyMatch(window.__loopproof.snapshot()));
    check("stephan link: identifies as moonlight-sonata (§3l fold upgrade, then exact)",
        !!sIdent && sIdent.slug === "moonlight-sonata" && sIdent.agreement > 0.9,
        JSON.stringify(sIdent));
    const sDiff = await page.evaluate(() => {
        const LP = window.__loopproof;
        const cur = LP.snapshot();
        const ref = window.LOOPPROOF_REFERENCES["moonlight-sonata"].reference;
        let matchedCells = 0, matchedNotes = 0, wrong = [];
        for (let t = 0; t < 16; t++) for (let s = 0; s < cur.pattern[0].length; s++) {
            const a = cur.patternNotes[t][s], b = ref.patternNotes[t][s];
            const key = (x) => x ? [...x].sort((p, q) => p - q).join(",") : "";
            if (key(a) !== key(b) || !a) continue;
            matchedCells++;
            a.forEach((n, i) => {
                const rv = ref.patternVels[t][s] && ref.patternVels[t][s][b.indexOf(n)];
                const cv = cur.patternVels && cur.patternVels[t][s] && cur.patternVels[t][s][i];
                if (typeof rv === "number") { matchedNotes++; if (cv !== rv) wrong.push(`${t},${s}:${n}`); }
            });
        }
        return { matchedCells, matchedNotes, wrong: wrong.slice(0, 5) };
    });
    check("stephan link: every matched cell carries the reference's velocities",
        sDiff.wrong.length === 0 && sDiff.matchedNotes > 150,
        `${sDiff.matchedCells} cells, ${sDiff.matchedNotes} notes, wrong: ${sDiff.wrong.join(" ")}`);

    // Sounded: play past the melody's first onsets (step 57 at
    // 81 BPM ≈ 10.6 s); per-layer medians vs the reference's.
    await page.evaluate(() => { window.__gateLog.length = 0; });
    await page.click("#btn-play");
    await sleep(12500);
    await page.click("#btn-stop");
    const sounded = await page.evaluate(() => {
        const song = window.LOOPPROOF_REFERENCES["moonlight-sonata"];
        const ref = song.reference;
        const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
        const exp = {}, got = {}, gates = {};
        for (const [t, role] of Object.entries(song.roles)) {
            const vs = [];
            (ref.patternVels[Number(t)] || []).forEach((c) => { if (Array.isArray(c)) c.forEach((v) => { if (typeof v === "number") vs.push(v); }); });
            if (vs.length) exp[role] = med(vs);
        }
        for (const e of window.__gateLog) {
            const role = song.roles[String(e.track)];
            if (!role) continue;
            (got[role] = got[role] || []).push(Math.round(e.vel * 127));
            if (e.gateSec != null) (gates[role] = gates[role] || []).push(e.gateSec);
        }
        return { exp, got: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, med(v)])),
                 gates: Object.fromEntries(Object.entries(gates).map(([k, v]) => [k, med(v)])) };
    });
    // Only pitched layers pass through schedulePitch (drums use
    // scheduleSample), so compare the roles the capture covers.
    const medOk = Object.entries(sounded.got).every(([role, m]) =>
        sounded.exp[role] != null && Math.abs(m - sounded.exp[role]) <= 5) &&
        Object.keys(sounded.got).length >= 4;
    check("stephan link: sounded layer medians within ±5 of the reference's",
        medOk, JSON.stringify(sounded.got) + " vs " + JSON.stringify(sounded.exp));
    const stepDur = 60 / 81.0 / 4; // §3l: the upgraded state plays at 81 BPM
    check("stephan link: layer context active (melody gate ≈ 7.8 steps, not the 2-step default)",
        sounded.gates.Melody != null && Math.abs(sounded.gates.Melody - 7.8 * stepDur) < 0.35 * stepDur,
        JSON.stringify(sounded.gates));

    // ---------- Scramble safety: no song, no velocities ----------
    const scrambled = await page.evaluate((payload) => {
        const LP = window.__loopproof;
        const snap = LP.decode(payload);
        // Deterministically scramble ~35% of the non-empty cells.
        let n = 0;
        for (let t = 0; t < 16; t++) for (let s = 0; s < 16; s++) {
            if (snap.pattern[t][s] && (n++ % 3 === 0)) {
                snap.patternNotes[t][s] = [30 + ((t * 7 + s * 13) % 40)];
            }
        }
        return LP.encode(snap);
    }, STEPHAN_LINK);
    await page.evaluate((h) => { location.hash = "s=" + h; }, scrambled);
    await sleep(250);
    const scr = await page.evaluate(() => {
        const LP = window.__loopproof;
        const cur = LP.snapshot();
        const has = !!(cur.patternVels && cur.patternVels.some((r) => r && r.some((c) => Array.isArray(c) && c.some((v) => typeof v === "number"))));
        return { has, ident: LP.identifySong(cur), fuzzy: LP.fuzzyMatch(cur) };
    });
    check("scrambled state: gains no velocities and no song identity",
        !scr.has && scr.ident === null && scr.fuzzy === null, JSON.stringify(scr));

    // ---------- Player-switch path restores a stashed v1 song state ----------
    const ps = await page.evaluate((payload) => {
        const LP = window.__loopproof;
        const AP = window.__aamPlayers;
        const snap = LP.decode(payload); // v1 decode: no patternVels
        const p2 = AP.add("Vel Restore Tester");
        AP.switchTo(p2.id);
        const key2 = AP.lastLoopKey();
        const back = AP.list()[0].id;
        AP.switchTo(back);
        localStorage.setItem(key2, JSON.stringify({ snap, at: Date.now(), via: "test" }));
        AP.switchTo(p2.id);
        const cur = LP.snapshot();
        const has = !!(cur.patternVels && cur.patternVels.some((r) => r && r.some((c) => Array.isArray(c) && c.some((v) => typeof v === "number"))));
        const fm = LP.fuzzyMatch(cur);
        return { has, ident: fm ? fm.slug : null, back };
    }, STEPHAN_LINK);
    check("player switch: stashed v1 song state restores velocities + identity",
        ps.has && ps.ident === "moonlight-sonata", JSON.stringify(ps));
    await page.evaluate((id) => window.__aamPlayers.switchTo(id), ps.back);

    // Same local-server baseline as playback.e2e.js: the analytics
    // https fetch, the absent hardware-bridge WebSocket, and one 404
    // are pre-existing artefacts of serving the page locally.
    const baseline = [/ERR_SSL_PROTOCOL_ERROR/, /ws:\/\/127\.0\.0\.1:8080/, /404 \(Not Found\)/];
    const newErrors = errors.filter(e => !baseline.some(r => r.test(e)));
    check("no page errors beyond the local-server baseline", newErrors.length === 0,
        newErrors.slice(0, 3).join(" | "));
    await browser.close();
    server.close();
    console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASS");
    process.exit(failures ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
