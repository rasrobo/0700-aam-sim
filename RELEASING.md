# Releasing the simulator

Release notes are **built in**, not written after the fact. Every version
bump ships its notes in the same commit, in three places that must agree:

1. `CHANGELOG.md` (repo root) — the canonical record, Keep-a-Changelog style.
2. `web/release-notes.js` — the data array behind the in-sim RELEASE NOTES
   panel. Newest version first, written for the person playing the
   instrument, not the person who wrote the code.
3. The GitHub Release for the tag — created from the same notes once the
   tag is pushed (`gh release create`).

## The flow

1. Decide the new version (semver) and set it in `VERSION`.
2. Add the entry to `CHANGELOG.md` and to the `RELEASE_NOTES` array in
   `web/release-notes.js`, in the same commit as the change itself.
3. Commit, then update the page's BUILD stamp (`web/index.html`,
   `#build-stamp`) to the new commit's short hash in a follow-up commit.
4. Tag the stamp commit with an annotated tag (`git tag -a vX.Y.Z`) and
   push commits + tag; verify with `git ls-remote`.
5. Create the GitHub Release for the tag with the changelog entry as its
   notes.
6. After the Pages deploy, verify the served files are hash-identical to
   the pushed tree before calling the release live.

If a release ever goes out without its notes, that is a defect to fix in
the next commit — not a precedent.
