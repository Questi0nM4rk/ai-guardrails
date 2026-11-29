# qsm-stack

The one way every qsm tool is built, and the tool that creates such a project and proves a change
did not make it worse.

## Why it exists

QSM Stack is the one way every qsm tool is built: the rules, the contracts between tools, the error
states and the tests. Tools built on it know nothing of each other, and the Stack is all they share.
The tool `qsm-stack` creates a project that keeps the contracts, and proves by running it, never by
reading its source, that a change did not make it worse. It refuses to be a linter run for its own
sake, a template a project must stay identical to, or a gate that blocks without saying where. It
has no reason to exist once a single qsm tool is the only one left.

## What it is

One binary, `qsm-stack`, on Linux and macOS. It compares the staged tree of a repository against a
reference commit through every checker the repository's languages select, and keeps each side's
result in a store, so a tree is scored once. The contracts a tool must keep are in
[the specification](openspec/specs/qsm-stack/spec.md).

## Install

```bash
bun install
bun run build        # writes dist/qsm-stack
```

Put `dist/qsm-stack` on `PATH`: the `suppressions` checker and the git hooks call it by name.

## Use

```bash
qsm-stack doctor                  # which checker binaries are missing, with the install line of each
qsm-stack check                   # the staged content against HEAD
qsm-stack check --against main    # the staged content against another commit
```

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
