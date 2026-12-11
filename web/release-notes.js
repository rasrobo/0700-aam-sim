/* Release notes — built into the simulator page.
 *
 * STANDING FLOW (see RELEASING.md): every version bump adds its entry
 * HERE and to CHANGELOG.md in the same commit, so the notes a player
 * reads in the sim never drift from the repo. Newest version first.
 * Keep entries short and written for the person playing the instrument,
 * not for the person who wrote the code.
 */
(function () {
    "use strict";

    var RELEASE_NOTES = [
        {
            version: "1.3.1",
            date: "2026-12-10",
            notes: [
                "Kit completion for the Moonlight 3rd Movement: " +
                "pitches 51, 53 and 77 now have native recorded " +
                "layers too, so every note of the storm plays at " +
                "its true pitch from a real recording."
            ]
        },
        {
            version: "1.3.0",
            date: "2026-12-10",
            notes: [
                "New LEARN song: Moonlight Sonata \u2014 3rd Movement. " +
                "Beethoven's Presto agitato storm as a 128-step loop: " +
                "drums, bass, the rolling arpeggios, the crest chords, " +
                "and the melody hiding on top of the wave.",
                "The grand piano kit grows upward \u2014 pitches 79 to 85 " +
                "are now native recorded layers, so the storm's highest " +
                "notes sound at their true pitch."
            ]
        },
        {
            version: "1.2.2",
            date: "2026-12-03",
            notes: [
                "Housekeeping \u2014 the retired demo tune's name removed " +
                "from the changelog history and the dev tooling; the " +
                "removal gate now covers the whole repo."
            ]
        },
        {
            version: "1.2.1",
            date: "2026-12-03",
            notes: [
                "The old built-in demo song is gone. Watch the Demo now " +
                "plays the song loaded in the machine — on an empty " +
                "machine it loads the finished loop of your LEARN song " +
                "first — with the keys lighting as it plays."
            ]
        },
        {
            version: "1.2.0",
            date: "2026-12-03",
            notes: [
                "Keyboard map rebuilt — every shortcut in the map actually " +
                "works, and the demo song now lights up the keys as it " +
                "plays, so you learn the map by watching.",
                "The LEARN panel now always names the song that's actually " +
                "in the machine — load a shared link and it tells you what " +
                "you're hearing."
            ]
        },
        {
            version: "1.1.0",
            date: "2026-12-03",
            notes: [
                "New ALL TRACKS panel under the device — watch every layer " +
                "of the loop at once while it plays, and click a lane to " +
                "open that track on the device.",
                "Release notes are now built into the simulator — this panel. " +
                "The same notes live in CHANGELOG.md in the repo and on the " +
                "GitHub releases page, and every future version adds its entry " +
                "here as part of the release itself."
            ]
        },
        {
            version: "1.0.0",
            date: "2026-12-03",
            notes: [
                "Grid view now renders correctly at any pattern width. Wide " +
                "patterns — Moonlight Sonata's 168 steps, House of the Rising " +
                "Sun's 48 — no longer wrap and crush the note blocks into " +
                "invisible stripes, and the beat ruler spans the full pattern.",
                "Switching songs in the LEARN panel now switches right away. " +
                "Your previous loop is saved to your player slot first, and " +
                "the notice bar offers Undo if you want it back.",
                "First versioned release: the simulator now carries a VERSION " +
                "file and tagged releases, so the build stamp in the top bar " +
                "can always be matched to a known release."
            ]
        }
    ];

    function render() {
        var host = document.getElementById("relnotes-list");
        if (!host) return;
        host.innerHTML = "";
        RELEASE_NOTES.forEach(function (rel) {
            var entry = document.createElement("div");
            entry.className = "relnotes-entry";

            var head = document.createElement("div");
            head.className = "relnotes-head";
            var v = document.createElement("span");
            v.className = "relnotes-version";
            v.textContent = "v" + rel.version;
            var d = document.createElement("span");
            d.className = "relnotes-date";
            d.textContent = rel.date;
            head.appendChild(v);
            head.appendChild(d);
            entry.appendChild(head);

            var ul = document.createElement("ul");
            ul.className = "relnotes-notes";
            rel.notes.forEach(function (note) {
                var li = document.createElement("li");
                li.textContent = note;
                ul.appendChild(li);
            });
            entry.appendChild(ul);
            host.appendChild(entry);
        });
    }

    function wire() {
        var modal = document.getElementById("modal-release-notes");
        var openBtn = document.getElementById("btn-release-notes");
        var closeBtn = document.getElementById("relnotes-close");
        if (!modal || !openBtn) return;

        function open() { modal.classList.remove("hidden"); }
        function close() { modal.classList.add("hidden"); }

        openBtn.addEventListener("click", open);
        if (closeBtn) closeBtn.addEventListener("click", close);
        modal.addEventListener("click", function (ev) {
            if (ev.target === modal) close();
        });
        document.addEventListener("keydown", function (ev) {
            if (ev.key === "Escape" && !modal.classList.contains("hidden")) close();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { render(); wire(); });
    } else {
        render();
        wire();
    }
})();
