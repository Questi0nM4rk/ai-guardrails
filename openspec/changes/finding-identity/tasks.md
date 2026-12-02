# Tasks

## 1. A finding is its rule

- [ ] 1.1 `src/engine/findings.ts`, `compare.ts`, `result-store.ts`: rule id as identity, message
      to print, store version bumped. Proof: the two scenarios of "A finding is matched by its
      rule and its files, never its wording" as CLI tests on a temp Go repository; `bun test`
      green.
- [ ] 1.2 A test of qsm-stack's own contracts 7 and 9 (task ag-xvy): every verb with `HOME` and
      the three XDG variables set to empty directories leaves `HOME` empty; every declared verb
      with a random flag value ends in the exit table with one envelope under `--json`. Proof: the
      test passes against `dist/qsm-stack`.
