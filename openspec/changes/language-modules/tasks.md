# Tasks

## 1. One module per language, and an installer

- [x] 1.1 Record the baseline: `list --json`, the embedded profile keys, `bun test` and `prove`
      output into the scratchpad. Proof: the files exist.
- [x] 1.2 `src/languages/index.ts`, `LanguageModule`, and the move of each language's table row,
      checkers, parsers and fixers into its directory; `registry.ts`, `findings.ts` and
      `fixers.ts` keep only the engine and the shared helpers. Proof: `list --json` equals the
      baseline; `bun test` green.
- [ ] 1.3 Profiles move into the modules; the generator reads the new paths. Proof: the embedded
      keys and bytes equal the baseline; `init` in a temp directory writes the same files.
- [ ] 1.4 The `ts` and `go` stacks move into their modules. Proof: the `create` tests green.
- [ ] 1.5 `Install` as data and `doctor --install`. Proof: the scenarios of "Doctor installs the
      missing checkers after a yes" with a test double on `PATH` for `uv`.
- [ ] 1.6 Lint, typecheck, test, `prove`, `qsm-stack check` on this repository; a review by a new
      Codex delegate and its fixes. Proof: all green, the re-check names no open finding.
