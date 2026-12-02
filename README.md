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
```

Put `dist/qsm-stack` on `PATH` so the hooks and checks can call it. With the checker tools
installed, `bun run prove` exercises both project stacks and the Git hooks in temporary directories.

## Set up checks

```bash
qsm-stack init                                             # pick languages and profile in a terminal
qsm-stack init --languages docs,multi,go --profile strict  # set up checks from flags
qsm-stack languages                                       # show the languages recorded in gates.json
qsm-stack languages add py
qsm-stack languages remove py
qsm-stack list                                            # show the checker registry and install commands
qsm-stack doctor                                          # check whether the selected checker binaries are installed
qsm-stack doctor --install                                # install the missing ones after a yes; --yes without a terminal
qsm-stack check                                           # compare the staged content against HEAD
qsm-stack check --against main                            # compare against another commit
```

`init` writes checker configs and `.qsm-stack/gates.json`. A language runs only when it is
picked, `docs` (Markdown, YAML, TOML) and `multi` (suppressions, complexity and Dockerfiles in
every language) included. It keeps differing configs and prints the `--replace <path>` option for
each. `languages add` writes the added language's configs.
`languages remove` leaves those configs on disk.

A repository set up before `docs` and `multi` were languages must run `qsm-stack languages add docs`
and `qsm-stack languages add multi` to keep their checks; until then `check` only warns that the
language is off.

## Create a project

Run `create` in an existing empty directory or one holding only `.git`. In a terminal it asks
for the profile and stack choices. Supply flags for a non-interactive run.

```bash
qsm-stack create ts --profile strict
qsm-stack create go --profile strict --module example.com/my-tool \
  --go-version 1.26.0 --kinds cli,library --offers fuzz,go-cmp,apidiff
```

Build and test the project using the commands in its generated README. Go offers with tool
dependencies keep them in `tools/go.mod`.

## Manage Git hooks

`qsm-stack install` writes the executable `.githooks/pre-commit` and `.githooks/pre-push` and
sets the local Git `core.hooksPath` to `.githooks`. Commit the hook files with the project so each
worktree can run its branch's hooks. `qsm-stack uninstall` clears the setting and removes the
unchanged installed hook files. It names any edited hooks it keeps.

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
- The process cleanup and the test preload read `/proc`: Linux only for now.
