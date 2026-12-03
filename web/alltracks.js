/* ALL TRACKS overview — page chrome below the device (not a device
 * screen). One lane per track that has notes in the current state,
 * blocks across the full pattern width, a playhead that follows the
 * sequencer's own current step, and click-a-lane track selection via
 * the device's own Grid track arrows. Reads the live machine through
 * window.__simState / window.__audio (the same objects app.js exposes
 * for its own UI and tests); renders nothing on the hardware face.
 */
(function () {
    "use strict";

    var LABEL_W = 172; // px, matches .at-label flex basis in style.css

    function pad2(n) { return (n < 10 ? "0" : "") + n; }

    function trackName(t) {
        var A = window.__audio;
        if (A && A.instruments && A.instruments[t] && A.instruments[t].name) {
            return "TRK " + pad2(t + 1) + " · " + A.instruments[t].name.toUpperCase();
        }
        return "TRK " + pad2(t + 1);
    }

    function currentViewTrack() {
        var el = document.getElementById("grid-track-name");
        if (el) {
            var m = /TRK\s+(\d+)/.exec(el.textContent || "");
            if (m) return parseInt(m[1], 10) - 1;
        }
        return 0;
    }

    function selectTrack(target) {
        var cur = currentViewTrack();
        if (target === cur) return;
        var fwd = (target - cur + 16) % 16;
        var btn = null, n = 0;
        if (fwd <= 8) { btn = document.getElementById("grid-track-next"); n = fwd; }
        else { btn = document.getElementById("grid-track-prev"); n = 16 - fwd; }
        if (!btn) return;
        for (var i = 0; i < n; i++) btn.click();
    }

    // A cheap contents signature: rebuild the lanes only when this
    // changes (song switch, start/state-link load, any edit).
    function signature(S) {
        var sig = "w" + S.totalSteps;
        for (var t = 0; t < 16; t++) {
            var row = S.pattern[t] || [];
            var h = 0, cnt = 0;
            for (var s = 0; s < row.length; s++) {
                if (row[s]) { cnt++; h = (h * 31 + s + 7) >>> 0; }
            }
            sig += "|" + cnt + ":" + h;
        }
        return sig;
    }

    function buildLanes(S, lanesEl) {
        lanesEl.innerHTML = "";
        var total = S.totalSteps || 16;
        var any = false;
        for (var t = 0; t < 16; t++) {
            var row = S.pattern[t] || [];
            var has = false;
            for (var s = 0; s < total; s++) if (row[s]) { has = true; break; }
            if (!has) continue;
            any = true;

            // Pitch range of this track's stored notes, for block height.
            var lo = Infinity, hi = -Infinity;
            var notes = S.patternNotes ? (S.patternNotes[t] || []) : [];
            for (var s2 = 0; s2 < total; s2++) {
                var ns = notes[s2];
                if (row[s2] && ns && ns.length) {
                    for (var k = 0; k < ns.length; k++) {
                        if (ns[k] < lo) lo = ns[k];
                        if (ns[k] > hi) hi = ns[k];
                    }
                }
            }

            var lane = document.createElement("div");
            lane.className = "at-lane";
            lane.dataset.track = t;
            lane.title = "Open " + trackName(t) + " on the device";

            var label = document.createElement("div");
            label.className = "at-label";
            label.textContent = trackName(t);
            lane.appendChild(label);

            var cells = document.createElement("div");
            cells.className = "at-cells";
            for (var s3 = 0; s3 < total; s3++) {
                if (!row[s3]) continue;
                var block = document.createElement("div");
                block.className = "at-block";
                block.style.left = (s3 / total * 100) + "%";
                block.style.width = "calc(" + (100 / total) + "% - 1px)";
                var cell = notes[s3];
                if (cell && cell.length && hi >= lo) {
                    // Pitched: a short block riding at the note's height
                    // within this track's own range.
                    var mid = cell.reduce(function (a, b) { return a + b; }, 0) / cell.length;
                    var frac = hi > lo ? (mid - lo) / (hi - lo) : 0.5;
                    block.classList.add("pitched");
                    block.style.bottom = (frac * 60) + "%";
                }
                cells.appendChild(block);
            }
            lane.appendChild(cells);

            (function (trackIdx) {
                lane.addEventListener("click", function () { selectTrack(trackIdx); });
            })(t);

            lanesEl.appendChild(lane);
        }
        return any;
    }

    function init() {
        var lanesEl = document.getElementById("at-lanes");
        var emptyEl = document.getElementById("at-empty");
        var phEl = document.getElementById("at-playhead");
        if (!lanesEl) return;

        var lastSig = null;
        var lastSel = -1;
        var lastStep = -2;

        function frame() {
            var S = window.__simState;
            if (S && S.pattern) {
                var sig = signature(S);
                if (sig !== lastSig) {
                    lastSig = sig;
                    var any = buildLanes(S, lanesEl);
                    // buildLanes resets innerHTML — move the playhead
                    // element back in (appendChild relocates the node).
                    if (phEl) lanesEl.appendChild(phEl);
                    if (emptyEl) emptyEl.classList.toggle("hidden", any);
                    lastSel = -1; // force selection highlight refresh
                    lastStep = -2; // and the playhead position
                }
                var sel = currentViewTrack();
                if (sel !== lastSel) {
                    lastSel = sel;
                    var lanes = lanesEl.children;
                    for (var i = 0; i < lanes.length; i++) {
                        lanes[i].classList.toggle(
                            "selected", parseInt(lanes[i].dataset.track, 10) === sel);
                    }
                }
                if (phEl) {
                    var step = S.isPlaying ? S.currentStep : -1;
                    if (step !== lastStep) {
                        lastStep = step;
                        if (step < 0) {
                            phEl.style.display = "none";
                        } else {
                            var cells = lanesEl.querySelector(".at-cells");
                            if (cells) {
                                var lr = lanesEl.getBoundingClientRect();
                                var cr = cells.getBoundingClientRect();
                                var x = (cr.left - lr.left) +
                                    (step / (S.totalSteps || 16)) * cr.width;
                                phEl.style.display = "block";
                                phEl.style.left = x + "px";
                                phEl.style.width =
                                    Math.max(2, cr.width / (S.totalSteps || 16)) + "px";
                            }
                        }
                    }
                }
            }
            requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
