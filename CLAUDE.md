# qsm-stack

The specification is `openspec/specs/qsm-stack/spec.md`. Read it before changing behaviour, and
change it first.

## Build and test

```bash
bun install
bun run build        # embeds the profiles and kit, compiles dist/qsm-stack
bun test             # from the repository root: bunfig.toml preloads lib/fixtures/sandbox.ts
bun run lint         # oxlint and oxfmt
bun run typecheck    # bun check
PATH="$PWD/dist:$PATH" qsm-stack check   # this repository against its own checks
```

## Setup verbs

- `init` writes checks for the selected languages and profile.
- `languages` lists and updates the selection. `list` shows the checker registry.
- `install` and `uninstall` manage the project’s Git hooks.
- `create ts` and `create go` make a project in an empty directory with its checks.

## Layout

| Path | Holds |
| --- | --- |
| `qsm.json` | the binary, every verb, every argument |
| `lib/` | the shared kit: outcome, error, argument parser, manifest, paths, cleanup. `create ts` injects these files into a project, which then owns its copy |
| `src/cli.ts` | the verbs |
| `src/engine/` | the comparison: registry of checkers, the two tree sides, the result store, the gates |
| `src/languages/` | one directory per language: its detection, checkers with their parsers, fixers, `profiles/<profile>/`, the configs `init` and `create` write, and for `ts` and `go` the stack `create` makes a project from; `index.ts` is the one list the engine reads, and `bun run build` embeds the profiles |
| `openspec/` | the specification |

## Rules

- One error system: throw `QsmError` with an outcome code and a `next` step. A new failure is never
  an ad-hoc string or a second error type.
- One path: no fallback, no compatibility branch, no history in the code.
- No suppression comments and no casts that bypass a check. A rule that is wrong for this code is
  changed in its config.
- A test proves the intended use end to end or a real edge case. It waits for the end of every
  process it starts and leaves the temp directory as it found it.
- Never push to `main`. Work lands by pull request.
