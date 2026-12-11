# Changelog

All notable changes to the 0700-AAM simulator are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The same notes appear in the simulator's built-in RELEASE NOTES panel
(`web/release-notes.js`) and on the
[GitHub releases page](https://github.com/rasrobo/0700-aam-sim/releases).
Every version bump updates all three in the same commit — see
[RELEASING.md](RELEASING.md) for the standing flow.

## [1.3.1] - 2026-12-10

### Added

- Kit completion for the Moonlight 3rd Movement: native VCSL
  velocity layers for pitches 51, 53 and 77 (keycenters 50/52/76),
  the three remaining pitches the song strikes. Every pitch in
  the song now plays from a native recorded layer — no
  rate-shifted keygroup strikes anywhere in it.

## [1.3.0] - 2026-12-10

### Added

- New LEARN song: "Moonlight Sonata — 3rd Movement" (Beethoven,
  Presto agitato) — bars 1-8 as a 128-step loop at 154 BPM, built
  note-for-note from the verified Mutopia score (cross-checked
  against KernScores): the editorial drum pulse, the left hand as
  written, the semiquaver arpeggio stream, the crest chords, and
  the rolling top-line melody, in five build stages.
- Grand piano kit extended upward (§3m of
  `scripts/make_piano_layers.py`): native VCSL velocity layers for
  pitches 79, 80, 81 and 85 (keycenters 78/80/84), so every note
  of the new song strikes at native pitch.

## [1.2.2] - 2026-12-03

### Changed

- Housekeeping — the retired demo tune's name removed from the
  changelog history and the dev tooling; the removal gate now covers
  the whole repo.

## [1.2.1] - 2026-12-03

### Removed

- The old built-in demo song is gone — removed entirely, data and all
  (Stephan's call: full removal, not a swap). Watch the Demo now plays
  the song loaded in the machine; on an empty machine it loads the
  finished loop of your LEARN song first. The keyboard strip still
  lights each key as its pad sounds, and the LEARN panel names what
  is playing.

## [1.2.0] - 2026-12-03

### Added

- Keyboard map rebuilt — every shortcut in the map actually works, and
  the demo song now lights up the keys as it plays, so you learn the
  map by watching. The map is now defined once, in one table the
  handler dispatches from; the key-map modal, the pads' hint letters
  and the demo's keyboard strip are all generated from that table.
  Transport sits on Shift+letter (Record/Overdub/Stop), banks cycle
  with , and ., and the built-in demo — the old boot song, gone from
  boot since the machine started booting empty — returns as an
  on-demand demo in the key-map modal: it plays itself on a keyboard
  strip under the top bar, and any key press hands control back.
- The LEARN panel now always names the song that's actually in the
  machine — load a shared link and it tells you what you're hearing.
  The displayed song is derived from the live pattern and tempo after
  every load and edit: a finished loop and each tutorial start state
  are named exactly, a song edited away from its tutorial states is
  marked "(edited)", and anything else reads as a Custom loop.

## [1.1.0] - 2026-12-03

### Added

- New ALL TRACKS panel under the device — watch every layer of the loop
  at once while it plays, and click a lane to open that track on the
  device. One lane per track that has notes, across the full pattern
  width, with a playhead that follows the sequencer.
- Built-in release notes: a RELEASE NOTES button in the page's top bar
  opens the full version history without leaving the simulator. The same
  notes live in this changelog and on the GitHub releases page, and every
  future version adds its entry as part of the release itself.

## [1.0.0] - 2026-12-03

### Fixed

- Grid view now renders correctly at any pattern width. Wide patterns —
  Moonlight Sonata's 168 steps, House of the Rising Sun's 48 — no longer
  wrap and crush the note blocks into invisible stripes; the beat ruler
  rebuilds to span the full pattern.
- Switching songs in the LEARN panel now switches right away. The
  replacement guard no longer parks a deliberate song pick behind a
  confirm; the outgoing loop is saved to the player's slot first, and the
  notice bar offers Undo.

### Added

- `VERSION` file and annotated version tags — releases are versioned from
  here on, and the page's BUILD stamp can always be matched to a release.
