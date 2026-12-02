# Design

## Context

`src/engine/registry.ts` holds `LANGUAGE_TABLE` and 44 `CheckSpec` entries, each with an
`install: string`. `src/engine/findings.ts` holds 31 count parsers. `src/engine/fixers.ts` holds 11
fixers keyed by language. `profiles/` is embedded by `scripts/generate-profiles-data.ts`. The
stacks live in `src/init/project.ts` and `stack-go.ts`.

## Decisions

1. **The module.** `src/languages/<language>/index.ts` exports one `LanguageModule`:
   `{ name, detects, aliases, checkers, fixers, stack? }`. A checker keeps today's `CheckSpec`
   shape with its parser beside it in the same directory. A fixer names the checker it belongs
   to, so `off` turns both off. Shared helpers (`countNonZeroExits`, the SARIF and JSON parsers
   used by several languages) stay in `src/engine/`.
2. **The list.** `src/languages/index.ts` exports `MODULES`, in today's language order. The engine
   derives `LANGUAGES`, `LANGUAGE_TABLE`, `SPECS` and the fixer list from it; nothing else
   imports a language directory.
3. **Profiles.** `profiles/<profile>/<language>/` moves to `src/languages/<language>/profiles/
   <profile>/`; the generator walks the new paths and the embedded data keeps its keys, so `init`
   writes the same bytes.
4. **Install steps.** `type Install = { run: string[] } | { system: string } | { ships: string }`.
   `doctor` prints `run` joined by spaces, `system` as `your package manager: <pkg>`, and `ships`
   as `ships with <what>`, as today. `shellmetrics`' curl becomes a `run` of `curl -fsSL ... -o
   ~/.local/bin/shellmetrics` followed by a second step `chmod +x`.
5. **`doctor --install`.** It collects the `run` steps of the missing checkers, prints them, asks
   one yes in a terminal (or takes `--yes`), runs them in order with the owner mark, and ends with
   a fresh doctor table. A failed step is `failed` with its stderr and stops the rest.

## Risks

- `profiles-data.ts` keys must not change; a test compares the embedded keys before and after.
- The Go stack imports the Go kit data; it moves with the Go module.
