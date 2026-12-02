# Tasks

## 1. Back to the qsm-langdev shape

- [x] 1.1 Remove the harness wiring and the guard: `src/init/harness.ts`, `guard/`, `build:guard`,
      the hook-kit dependency, the `harnesses` answer, the guard steps of `scripts/prove.ts`, the
      README text. Proof: `bun install` on a clean clone resolves; `bun test` green; `rg
      'qsm-stack-guard|opencode|\.pi/'` finds nothing in `src/`, `scripts/`, `README.md`.
- [x] 1.2 `src/init/plan.ts`, `types.ts`, `verbs.ts`, `qsm.json`, `src/cli.ts`: `Choices` replaces
      the answers; `init [dir] --languages --profile --target --replace` with the TUI door;
      `init questions` and `init apply` removed. Proof: the scenarios of "Init sets up the checks
      of the languages the person picks", "A config that exists with other content is kept unless
      the person replaces it" and "Contract 4, two doors over one step" as tests through the CLI.
- [x] 1.3 `languages list|add|remove` and `list`. Proof: the scenarios of "Languages are added and
      removed by name" and "List shows the checker registry".
- [x] 1.4 `install` and `uninstall` from `src/engine/git-hooks.ts`. Proof: the scenarios of
      "Install and uninstall handle the git hooks"; the PATH note scenario.
- [x] 1.5 `create <ts|go>` from `stacks.ts`, `project.ts`, `stack-go.ts`, with the stack TUI; seed
      and marker code removed; the module rule refuses a trailing `/`. Proof: the scenarios of
      "Create makes a new project in one language", "Create makes a Go project of its kinds and
      offers", "Create asks the module path and the minimum Go version", the module path and
      failed setup scenarios; `init-go.test.ts` moved to `create`.
- [x] 1.6 `scripts/prove.ts`, `README.md`, `CLAUDE.md`, spec Purpose paragraph: the new verbs.
      Proof: `bun run prove` green; `bun run lint`, `typecheck`, `test`, and `qsm-stack check` on
      this repository report nothing worse.
- [x] 1.7 Review by a new delegate (Claude, Codex was over its limit); fix what holds. Proof: the re-check names no open
      finding.
