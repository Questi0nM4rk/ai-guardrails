# qsm-stack

One documented, top-tier project setup that a person copies, part by part, into a new or an
existing project, and the tool that does the copy and can measure a change against it.

## Why it exists

Copying how a well-run project tests, lints, hooks and structures its code takes a week of reverse
engineering, because such a setup is custom, scattered and undocumented. qsm-stack holds one such
setup written down with the reason for each part (profiles, test setups and layers, checkers, git
hooks, rules, architecture, contracts, examples), and copies into a project only the parts a person
picks, or starts a project with them. After the copy the project owns every file and may change or
delete any of it: qsm-stack keeps nothing there and never writes or enforces a rule the project did
not choose. It refuses to be a framework a project must stay in line with, a source of rules nobody
asked for, or a gate that blocks without saying where. It has no reason to exist once a setup this
good is documented and copyable some other way.

## What it is

One binary, `qsm-stack`, on Linux and macOS. It compares the staged tree of a repository against a
reference commit through every checker the repository's languages select, and keeps each side's
result in a store, so a tree is scored once. The contracts a tool must keep are in
[the specification](openspec/specs/qsm-stack/spec.md).

## Install

```bash
bun install
bun run build          # writes dist/qsm-stack
bun run build:guard    # writes dist/qsm-stack-guard, built by hook-kit from guard/rules.ts
```

Put `dist/qsm-stack` on `PATH`: the `suppressions` checker, the git hooks and the guard's session
rules call it by name. `bun run prove` runs the whole flow below in a temp directory and prints the
line that decides each step.

## Use

```bash
qsm-stack init                       # ask every setup question in the terminal, then apply
qsm-stack init questions --json      # the same questions for an agent: options, reasons, the recommended one
qsm-stack init apply --answers a.json  # carry the answers out; a missing answer is exit 2, never a default
qsm-stack doctor                     # which checker binaries are missing, with the install line of each
qsm-stack check                      # the staged content against HEAD
qsm-stack check --against main       # the staged content against another commit
```

`init` creates a new TypeScript or Go project, or sets up an existing one, with the parts the
person picks: a new project's kit and files, the configs of the chosen languages and profile, the
gate selection, and the git hooks. An existing project gets no kit. Everything it writes is the
project's from then on. An existing file that differs is a question: keep, replace, or merge.

The git hooks are files of the project, `.githooks/pre-commit` and `.githooks/pre-push`, committed
with it. git runs them once per clone after `git config core.hooksPath .githooks`, which `init`
does; each worktree then runs the hooks of its own branch.

Every verb takes `--json` and prints one line:

```json
{"code":"usage","exit":2,"reason":"the call itself was wrong: verb, flag, or argument","message":"unknown verb nope","warnings":[],"data":null}
```

| code | exit | meaning |
| --- | --- | --- |
| `ok` | 0 | the verb did what was asked |
| `failed` | 1 | the verb ran and the work did not succeed |
| `usage` | 2 | the call itself was wrong |
| `worse` | 3 | the staged tree is worse than its reference |
| `missing` | 4 | a checker, a config or the setup is absent |
| `blocked` | 5 | a checker could not be measured, or a gate said no |

## Caveats

- Only staged and committed content is scored. An unstaged change and an untracked file decide
  nothing.
- A missing checker binary or config fails `check` with `missing`. Nothing is skipped.
- There is no suppression syntax. A comment that silences a checker is itself counted by the
  `suppressions` checker, and a file's count cannot grow.
- A tree with no commit yet is a starting point: it is reported and never `worse`.
- Choosing a harness in `init` writes the guard rule file and its build into the project. The
  registration of the built guard in the harness is not written yet.
- The process cleanup and the test preload read `/proc`: Linux only for now.
