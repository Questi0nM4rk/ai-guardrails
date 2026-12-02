# One module per language, and an installer

## Why

A language in qsm-stack is spread over five places: its row in `LANGUAGE_TABLE` and its checkers in
`src/engine/registry.ts` (1235 lines), its parsers in `findings.ts`, its fixers in `fixers.ts`,
its configs in `profiles/<profile>/<language>/`, and for `create` a stack in `src/init/`. Adding or
changing a language means editing all of them. qsm-langdev split the teaching side the same way it
should split here: one unit per language. And the scope says qsm-stack installs the checkers the
person picked; today `doctor` only prints an install line.

## What changes

- Each language is one directory `src/languages/<language>/`: its detection, its checkers with
  their parsers, its fixers (each naming its checker), its install steps, its profiles
  (`profiles/general/`, `profiles/strict/`), and, for `ts` and `go`, its `create` stack.
- The engine reads one list, `src/languages/index.ts`. A new language is one directory and one
  line in that list.
- An install step is data, not a sentence: a command qsm-stack may run (`bun add -g`, `uv tool
  install`, `go install`, `rustup component add`, `dotnet tool install -g`), or a package the
  person installs with the system's package manager, or a tool that ships with another.
- `doctor --install` runs the command steps of the missing checkers of the recorded languages,
  after the person says yes in a terminal or passes `--yes`, and prints the rest.

## What does not change

- What any checker runs, counts or compares, and every profile file's bytes.
- `check`, `hook`, `list`, `init`, `create`: same behaviour, the data comes from the modules.

## Critiques

- Devil's advocate: the split moves about 2500 lines and could change behaviour unseen. Kept:
  the move is mechanical, the full test suite and `prove` run before and after, and
  `list --json` before and after must be equal.
- Devil's advocate: an installer that runs `bun add -g` changes the person's machine. Kept: it
  runs only after a yes, only user-level installers, never `sudo`, and prints each command first.
- Future archaeologist: why a directory and not a workspace package per language? One binary, one
  `package.json`; a package per language adds manifests and nothing a directory does not give.
- Scope sniper: test layers (ag-1pj) are not in this change; the module leaves room for them and
  adds no field for them.
