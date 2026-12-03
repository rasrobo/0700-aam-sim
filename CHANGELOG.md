# Changelog

All notable changes to the 0700-AAM simulator are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The same notes appear in the simulator's built-in RELEASE NOTES panel
(`web/release-notes.js`) and on the
[GitHub releases page](https://github.com/rasrobo/0700-aam-sim/releases).
Every version bump updates all three in the same commit — see
[RELEASING.md](RELEASING.md) for the standing flow.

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
