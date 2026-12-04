/**
 * GATE — the removed demo song stays removed.
 *
 * Stephan's directive (2026-12-03): the old built-in demo song was
 * removed ENTIRELY — its data, its loader, and every reference to it,
 * anywhere in the repo: the shipped web sources, the changelog, the
 * docs and the dev tooling. This gate walks the whole repo tree and
 * fails if the song's name appears anywhere in it (case-insensitive).
 * Only .git itself is excluded — commit history is not rewritten, so
 * the name may survive inside old commits, but never in the tree at
 * HEAD. The needle is assembled at runtime so this file does not trip
 * its own gate; the file also excludes itself by name.
 * Run:  node web/tests/demo-removed.gate.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const NEEDLE = ("sai" + "nts").toLowerCase();
const SELF = path.basename(__filename);
let failures = 0;

const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            if (ent.name === ".git") continue;
            walk(p); continue;
        }
        if (ent.name === SELF) continue;
        const buf = fs.readFileSync(p);
        if (buf.toString("latin1").toLowerCase().includes(NEEDLE)) {
            console.log(`FAIL  ${path.relative(ROOT, p)} mentions the removed demo song`);
            failures++;
        }
    }
};
walk(ROOT);
console.log(failures ? `\n${failures} FAILURE(S)` : "PASS  no trace of the removed demo song in the repo tree");
process.exit(failures ? 1 : 0);
