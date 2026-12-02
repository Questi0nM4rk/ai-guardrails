## ADDED Requirements

### Requirement: Contract 4, two doors over one step

A flow that asks the person anything SHALL have two doors: an agent door, which is flags that never
prompt, and a TUI door, which asks in a terminal for what the flags would carry. Both doors SHALL
hand the same values to the same step: the TUI door holds no logic of its own. A verb run with
`--json` or `--no-input`, or without a terminal on stdin, SHALL never prompt. The TUI SHALL ask
only what the flags did not give: when the flags carry every choice, nothing is asked.

#### Scenario: The TUI's picks equal the flags

- **WHEN** the `init` TUI is driven with `--frames` to pick `multi`, `ts` and `strict`, and `init
  --languages ts,multi --profile strict` runs in a copy of the same directory
- **THEN** both directories SHALL hold the same files with the same bytes, and gates.json SHALL
  list the languages in the registry's order, `multi` before `ts`

#### Scenario: Flags that carry every choice ask nothing

- **WHEN** `init --languages ts --profile general --target node --frames` runs in a directory whose
  `.oxlintrc.json` differs
- **THEN** it SHALL ask nothing, keep `.oxlintrc.json`, and name it as `kept` with
  `--replace .oxlintrc.json`

#### Scenario: No prompt without a terminal

- **WHEN** `init` runs with stdin closed and without `--languages`
- **THEN** it SHALL end `usage` naming `--languages`, and SHALL not wait

### Requirement: Init sets up the checks of the languages the person picks

`qsm-stack init [dir]` SHALL take the languages to check and the profile from `--languages`,
`--profile` and, for TypeScript, `--target`, or ask them in a terminal with the detected languages
recommended. It SHALL write the picked languages' configs and `.qsm-stack/gates.json`, and nothing
else: no project file, no kit, no git hook, no `.git`. A second run SHALL change nothing.

#### Scenario: The agent door writes the configs and the gates

- **WHEN** `init --languages go --profile strict` runs in a directory holding a `go.mod` and `.go`
  files
- **THEN** it SHALL write `.golangci.json` and `.qsm-stack/gates.json` naming `go` and `strict`,
  and no `.go` file, `go.mod`, `go.sum`, `.git` or `.githooks` SHALL be created or changed

#### Scenario: Checking TypeScript in a Go repository writes no kit

- **WHEN** `init --languages go,ts --profile general` runs in a repository that holds a `go.mod`
  and `.ts` files
- **THEN** no file under `lib/` and no `src/cli.ts`, `package.json` or `qsm.json` SHALL be created

#### Scenario: A language the registry does not know is usage

- **WHEN** `init --languages cobol --profile general` runs
- **THEN** it SHALL exit 2, name `cobol` and the known languages, and write nothing

### Requirement: Docs and multi are picked like any other language

`docs` (Markdown, YAML, TOML) and `multi` (suppressions, complexity and Dockerfiles in every
language) SHALL be languages like any other: recommended in the terminal when their files are
found, and written and gated only when picked. No language runs a checker unless gates.json names
it.

#### Scenario: An unpicked docs language writes and gates nothing

- **WHEN** `init --languages go --profile general` runs in a directory holding a `README.md`
- **THEN** no `.markdownlint-cli2.yaml`, `.yamllint.yaml` or `taplo.toml` SHALL be written, and a
  staged Markdown finding SHALL not make `check` exit 3

### Requirement: A config that exists with other content is kept unless the person replaces it

Where a config `init` or `languages add` would write exists with other content, it SHALL keep the
file, leave its bytes, and print it as `kept` with the step that replaces it. It SHALL replace the
file only when the person picked `replace` for it in the terminal or passed `--replace <path>`.

#### Scenario: A differing config is kept and named

- **WHEN** the directory holds an `.oxlintrc.json` of its own and `init --languages ts --profile
  general` runs
- **THEN** the file's bytes SHALL stay, and the output SHALL name `.oxlintrc.json` as `kept` with
  `--replace .oxlintrc.json`

#### Scenario: A config the person replaces is written

- **WHEN** the same run is given `--replace .oxlintrc.json`
- **THEN** `.oxlintrc.json` SHALL hold the profile's config and be printed as `replaced`

### Requirement: Languages are added and removed by name

`qsm-stack languages` SHALL list the languages `.qsm-stack/gates.json` records (the default
action). `languages add <name>` SHALL record the language and write its configs, as `init` does for
it; `languages remove <name>` SHALL take it out of the record and leave its configs on disk. Both
SHALL end `usage` in a directory with no `.qsm-stack/gates.json`, naming `init`.

#### Scenario: A language change keeps every other field

- **WHEN** `languages add py` and then `languages remove py` run on a gates.json that holds a field
  qsm-stack does not know between `hooks` and `languages`
- **THEN** each SHALL change only `languages`, and every other field SHALL keep its value and place

#### Scenario: A language added is checked

- **WHEN** `languages add py` runs in a repository whose gates record `ts`, and a staged `.py`
  change adds a `ruff` finding
- **THEN** gates.json SHALL record `ts` and `py`, and `check` SHALL exit 3 naming `ruff`

#### Scenario: A language removed leaves its configs

- **WHEN** `languages remove py` runs
- **THEN** gates.json SHALL no longer record `py`, and `ruff.toml` SHALL stay

### Requirement: A language change needs the profile init recorded

`languages add` and `languages remove` SHALL end `usage` naming `init --profile`, and write
nothing, when gates.json records no profile; they never pick a profile themselves.

#### Scenario: A gates.json without a profile is usage

- **WHEN** `languages add ts` runs on a gates.json with no `profile`
- **THEN** it SHALL exit 2 naming `init --profile`, and gates.json SHALL keep its bytes

### Requirement: Install and uninstall handle the git hooks

`qsm-stack install` SHALL write `.githooks/pre-commit` and `.githooks/pre-push`, executable, and
set `core.hooksPath` to `.githooks`. It SHALL refuse, naming each and leaving it as it was, a hook
in git's own hooks directory that qsm-stack did not write, or a `core.hooksPath` that points
elsewhere. `qsm-stack uninstall` SHALL remove the hook files whose bytes are still those `install`
wrote, and unset `core.hooksPath`.

#### Scenario: The installed hook gates the commit

- **WHEN** `install` runs in a repository set up by `init` and a commit then stages a change with a
  new finding
- **THEN** `.githooks/pre-commit` SHALL be executable, `git config core.hooksPath` SHALL say
  `.githooks`, and `git commit` SHALL exit 1

#### Scenario: A hook git already runs is named and kept

- **WHEN** `.git/hooks/pre-commit` holds a hook of the project's own and `install` runs
- **THEN** it SHALL fail naming `.git/hooks/pre-commit`, the hook's bytes SHALL stay, and
  `core.hooksPath` SHALL stay unset

#### Scenario: Uninstall takes back what install wrote

- **WHEN** `uninstall` runs after `install`
- **THEN** `.githooks/pre-commit` and `.githooks/pre-push` SHALL be gone, `core.hooksPath` SHALL
  be unset, and a hook the person edited since SHALL be kept and named

### Requirement: Install activates no hook it did not write

Setting `core.hooksPath` makes git run every hook in `.githooks/`, so `install` SHALL refuse,
naming each and writing nothing, while `.githooks/` holds an entry named after a git hook (the
names of githooks(5)) other than the two files it writes; one of those two with the bytes
`install` writes is no conflict, and neither is a README or a directory, which git never runs.

#### Scenario: A hook of the project's own in .githooks is named and kept

- **WHEN** `.githooks/post-commit` holds a hook of the project's own and `install` runs
- **THEN** it SHALL fail naming `.githooks/post-commit`, `.githooks/` SHALL hold only that file
  with its bytes, and `core.hooksPath` SHALL stay unset

#### Scenario: A README and a directory in .githooks are no conflict

- **WHEN** `.githooks/` holds a `README` and a directory `lib`, and `install` runs
- **THEN** it SHALL exit 0 and both entries SHALL stay

### Requirement: List shows the checker registry

`qsm-stack list` SHALL print one row per checker of the registry: its name, language, points,
extensions and install line, and with `--json` the same rows in `data.checkers`.

#### Scenario: The Go checkers are listed

- **WHEN** `list --json` runs
- **THEN** `data.checkers` SHALL hold a row named `golangci-lint` with the language `go`

### Requirement: Create makes a new project in one language

`qsm-stack create <ts|go> [dir]` SHALL make a new project of one language in a directory that is
empty or holds only `.git`, and refuse any other entry as `usage` before writing. It SHALL write
the project, set up its checks as `init` does, run the stack's setup commands, and run `git init`
where no repository is. The project SHALL build, and `check` SHALL pass on its first commit.

#### Scenario: A new TypeScript CLI project passes

- **WHEN** `create ts` makes a project in an empty directory, and it is built and committed
- **THEN** `qsm-stack check` SHALL exit 0 there, and its binary SHALL answer `nope --json` with one
  envelope of code `usage` and exit 2

#### Scenario: A directory with files is refused

- **WHEN** `create go` runs in a directory that holds a `README.md`
- **THEN** it SHALL exit 2, name `README.md`, and write nothing

#### Scenario: One language per project

- **WHEN** `create` is given `ts,go` or a language that is no stack
- **THEN** it SHALL exit 2 and say that a project is created in one of `go`, `ts`

### Requirement: Create changes the directory only when it succeeded

`create` SHALL write the project and run its setup commands in its stage inside the directory, run
`git init` there when the directory holds no repository, and move the result into the directory
only when every write and command succeeded. On any failure, a failed move included, it SHALL put
back what it moved and remove the stage, so the directory is left as it was.

#### Scenario: A created project holds no staging directory

- **WHEN** `create ts` succeeds in an empty directory
- **THEN** the directory SHALL hold the project and `.git`, and no stage

#### Scenario: A move that fails halfway leaves the directory as it was

- **WHEN** the move of the staged entries into the directory fails on one entry after others moved
- **THEN** the entries already moved SHALL be back in the staging directory, the directory SHALL
  hold what it held before, and `create` SHALL fail with the entry's error

### Requirement: A move that cannot be undone keeps the stage

When an entry of the project cannot be put back after a failed move, `create` SHALL end `failed`
naming the entries left in the directory and the stage's path, and SHALL keep the stage.

#### Scenario: A move that cannot be undone keeps the stage

- **WHEN** the move fails on one entry and an entry already moved cannot be put back
- **THEN** `create` SHALL end `failed` naming that entry and the stage's path, and the stage SHALL
  stay with the entries not yet moved

### Requirement: Create removes the stage an earlier create left, and only that

A create SHALL name its stage `.qsm-stack-create.<pid>.<random>` after its own process. Once its
arguments are valid, `create` SHALL remove each such stage whose pid is no longer alive and print a
line naming each removal. Any other entry, including a live create's stage and a directory named
`.qsm-stack-create`, is refused by the empty-directory rule and SHALL never be removed or changed.

#### Scenario: A create that was killed is cleaned up by the next

- **WHEN** a `create go` is killed after it made its stage, and `create go` runs again in that
  directory
- **THEN** it SHALL print a line naming the stage it removes, exit 0, and make the project

#### Scenario: A directory the person made is never removed

- **WHEN** the directory holds `.qsm-stack-create/notes.txt` and `create ts` runs
- **THEN** it SHALL exit 2 naming `.qsm-stack-create`, and `notes.txt` SHALL keep its bytes

#### Scenario: A live stage is named and kept

- **WHEN** the directory holds `.qsm-stack-create.<pid>.<random>` of a live process and `create ts`
  runs
- **THEN** it SHALL exit 2 naming that stage, and the stage SHALL stay

#### Scenario: A refused argument removes nothing

- **WHEN** the directory holds the stage of a dead create and `create ts --kinds nope` runs
- **THEN** it SHALL exit 2 and the stage SHALL stay

### Requirement: Setup names a qsm-stack it cannot find on PATH

The hooks and the checks call `qsm-stack` by that name, so when none is on `PATH` what `init`,
`create` and `install` print SHALL say so.

#### Scenario: A qsm-stack off PATH is named

- **WHEN** `install` runs by an absolute path and no `qsm-stack` is on `PATH`
- **THEN** it SHALL print a `note` line that names `qsm-stack` and `PATH`

### Requirement: Setup acts on the target directory alone

Every git command of `init`, `languages`, `install`, `uninstall` and `create` SHALL run as `git -C
<target>` with `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR` and the other
variables that name a repository removed from its environment, so a repository the caller's
environment names is never read or written. `hook` and `check` keep those variables, because git
sets them for a hook on purpose.

#### Scenario: A GIT_DIR of another repository is not followed

- **WHEN** `install <dir>` runs with `GIT_DIR` naming another repository
- **THEN** `core.hooksPath` SHALL be set in `<dir>` and SHALL stay unset in the other repository

#### Scenario: Create makes the target's own repository

- **WHEN** `create ts <dir>` runs with `GIT_DIR` and `GIT_WORK_TREE` naming another repository
- **THEN** it SHALL exit 0, `<dir>` SHALL be the top level of its own repository, and the other
  repository SHALL be left as it was

### Requirement: Setup writes a file only where a regular file or nothing stands

Where `init`, `languages add` or `install` would write a file and a directory, a symlink or any
entry that is no regular file stands, or a symlink or a file stands at a directory above it, the
verb SHALL end `usage` naming the path, before anything is written.

#### Scenario: A symlinked directory above a written path stops init

- **WHEN** `.qsm-stack` is a symlink to another project's directory and `init` would write
  `.qsm-stack/gates.json`
- **THEN** it SHALL exit 2, name `.qsm-stack`, and write nothing in either project

### Requirement: A language create can make a project in is one stack

Each language `create` can make a project in SHALL be one entry of one table, a stack: the kinds a
project of it can be, the offers a person may add, the files it writes for the chosen kinds and
offers, and the commands that finish the setup. `create` SHALL ask the kinds and the offers of that
stack, with each option's reason and the recommended ones marked; Go and TypeScript are stacks.

#### Scenario: The stack's recommended kind is marked

- **WHEN** `create ts` asks its questions in a terminal
- **THEN** the kinds question SHALL mark `cli` as recommended

### Requirement: Create makes a Go project of its kinds and offers

For a Go project `create` SHALL run `go mod init` with the module path, write the files of the
chosen kinds and offers, put each chosen tool into `tools/go.mod` and never into `go.mod`, and
finish with `go mod tidy`. The kind `cli` gets the Go kit in `cmd/<name>/`, named by the module
path's last element without a `/vN`, and a `qsm.json`; the kind `library` gets a package at the
module root.

#### Scenario: The build output is ignored, a command named dist is not

- **WHEN** `create go` makes a project of the kind `cli` with the module path `example.com/dist`
- **THEN** `.gitignore` SHALL ignore `/dist/` only, and `git add -A` SHALL stage `cmd/dist/`

#### Scenario: The binary is named by the module

- **WHEN** `create go` makes a project of the kind `cli` with the module path
  `example.com/hook-kit/v2` in a directory named `go-try`
- **THEN** it SHALL write `cmd/hook-kit/`, and `qsm.json` SHALL declare the binary `hook-kit`

#### Scenario: A new Go project of both kinds passes

- **WHEN** `create go` makes a project of the kinds `cli` and `library` with the recommended offers
  in an empty directory, and it is committed
- **THEN** `qsm-stack check` SHALL exit 0 there, and its binary SHALL answer `nope --json` with one
  envelope of code `usage` and exit 2

#### Scenario: The kit adds no module to the library

- **WHEN** the created project's library package is listed with `go list -deps`
- **THEN** no package under `cmd/` SHALL be in the list, and `go.mod` SHALL require no tool

#### Scenario: A pure library cannot reach the world

- **WHEN** the offer `pure` is chosen and a staged change makes a non-test file of the library
  import `os` or call `time.Now`
- **THEN** `check` SHALL exit 3 and name `golangci-lint` with `depguard` or `forbidigo`, and
  `net/url` SHALL stay allowed

#### Scenario: A library only gets no binary

- **WHEN** `create go` makes a project of the kind `library` alone
- **THEN** no `qsm.json`, no `cmd/` and no kit SHALL be written

### Requirement: Create asks the module path and the minimum Go version

`create go` SHALL take the module path (`--module`, asked in a terminal with the directory's name
recommended) and the minimum Go version (`--go-version`, asked with the language version of the go
on `PATH` recommended), and `go.mod` SHALL name that version, never the patch of the local
toolchain. A version that is not `1.N.P` without leading zeros, or older than `1.24.0`, the oldest
Go the created files build with, SHALL be `usage` naming `--go-version` before anything is written.

#### Scenario: The local patch is not the minimum

- **WHEN** the go on `PATH` is go1.27.4 and `create go` asks its questions
- **THEN** the version question SHALL recommend `1.27.0`, and `--go-version 1.26.0` SHALL make
  `go.mod` say `go 1.26.0`

#### Scenario: A version Go cannot name or the files cannot build with is usage

- **WHEN** `create go` runs with `--go-version 1.026.00` or `--go-version 1.23.9`
- **THEN** it SHALL exit 2, name `--go-version`, and write nothing

## MODIFIED Requirements

### Requirement: Contract 10, one TUI look across every tool

Every TUI of a tool SHALL be built on the one TUI kit `create` injects, on the library `@clack/core`
at exactly `1.6.0`. The kit is named by what it exports, wherever a tool keeps the file. Its
palette is the named roles `title`, `accent`, `good`, `warn`, `danger` and `muted`, used through
`paint`, never a colour a tool picks itself. Two painted bodies SHALL never touch: a badge keeps a
gap from the label it follows.

#### Scenario: The recommended mark keeps its gap

- **WHEN** a question frame shows the recommended option
- **THEN** the mark `recommended` SHALL follow the option's label after two spaces

### Requirement: The session-stop gate blocks a worsened tree, capped

`qsm-stack session start` SHALL record `HEAD` as the session's start, and `qsm-stack session stop`
SHALL compare the index against that commit; a session with no recorded start records it at its
first stop and compares nothing then. A worse measured checker SHALL block the stop, naming the
checker and the findings, at most 3 times per session; a missing or unmeasured checker is only a
warning there. Which harness calls the two verbs is not qsm-stack's.

#### Scenario: A worse tree blocks the stop

- **WHEN** a session staged a change with a new finding and the Stop event arrives
- **THEN** the gate SHALL answer block with the checker's name

#### Scenario: The fourth block is not given

- **WHEN** the gate has blocked the same session 3 times
- **THEN** the next Stop SHALL pass with a warning

### Requirement: Each caller reads the outcome by one written table

The six outcomes are the one set of codes. Each caller that turns an outcome into a decision of
its own SHALL do it by this table, and by no other rule:

| outcome | exit | git hook | `session stop` |
| --- | --- | --- | --- |
| `ok` | 0 | passes | says nothing, or the warnings |
| `failed` | 1 | blocks | warns |
| `usage` | 2 | blocks | warns |
| `worse` | 3 | blocks | denies the stop |
| `missing` | 4 | blocks | warns |
| `blocked` | 5 | blocks | warns |

#### Scenario: A worse push blocks through git

- **WHEN** the pre-push gate ends `worse`
- **THEN** `qsm-stack hook pre-push` SHALL exit 3, the installed hook line SHALL end `|| exit 1`
  because git reads only whether a hook exited 0, git SHALL refuse the push, and stderr SHALL
  name the gate

### Requirement: An offer sets a test tool up and qsm-stack never runs it

qsm-stack SHALL run no test, fuzz or mutation run of a project's own: an offer writes its files and
tools, `create` prints the command that runs it, and the project runs it.

#### Scenario: Offers apply to their kinds

- **WHEN** `create go` asks its questions for the kind `cli`
- **THEN** the offers question SHALL not hold the offers of the kind `library` alone

### Requirement: A kind writes no rule, a chosen offer does

A Go kind SHALL write no rule into `.golangci.json`: an import rule SHALL be written only for the
offer that names it (`imports`, `pure`), because a project carries no rule it did not choose.

#### Scenario: A kind writes no rule

- **WHEN** `create go` makes a project of the kinds `cli` and `library` with no offer, and a staged
  change makes the library and the kit import a third-party module
- **THEN** `.golangci.json` SHALL hold no `depguard` setting, and `check` SHALL name no `depguard`
  finding

#### Scenario: The imports offer writes the library's import rule

- **WHEN** the offer `imports` is chosen and a staged change makes a non-test file of the library
  import a third-party module
- **THEN** `check` SHALL exit 3 and name the `depguard` finding

### Requirement: A failed setup command stops the setup

A setup command of `create` that fails SHALL be reported `failed` with its stderr, no later
command SHALL run, and the run SHALL end `failed` with the directory left as it was: the staged
project is removed and nothing is moved into the directory.

#### Scenario: No network for go get

- **WHEN** `go get` cannot reach the module proxy during `create go`
- **THEN** its action SHALL be `failed` with the stderr of `go get`, `go mod tidy` SHALL not run,
  and the directory SHALL be left as it was

#### Scenario: A module path Go refuses leaves the directory as it was

- **WHEN** Go refuses the module path `gopkg.in/demo.v0-unstable` in `go mod init` during `create
  go` in a directory holding only `.git`
- **THEN** the run SHALL end `failed`, and the directory SHALL hold only `.git`, unchanged

### Requirement: A module path Go cannot name the project by is usage

`create go` SHALL refuse, as `usage` naming `--module`, a module path Go refuses (one ending in
`/`, `/v0`, `/v1` or a `vN` with a leading zero) or whose names Go cannot use: a library package
named by a Go keyword or `main`, and a binary in a directory `go build ./...` skips or cannot
import from (a name starting with `_` or `.`, `testdata`, `vendor`) or that `go install` names
otherwise (`v2` and up), before anything is written.

#### Scenario: A library named main is refused

- **WHEN** `create go` runs for a library with the module path `example.com/main/v2`
- **THEN** it SHALL exit 2, name `--module`, and write no file

#### Scenario: A command go skips is refused

- **WHEN** `create go` runs for a CLI with the module path `example.com/_tool`
- **THEN** it SHALL exit 2, name `--module`, and write no file

## REMOVED Requirements

### Requirement: Contract 4, two doors over one logic

**Reason**: the answers file is gone; replaced by "Contract 4, two doors over one step".
**Migration**: run `init --languages <list> --profile <name>` instead of `init apply --answers`.

### Requirement: Init creates a project that keeps the contracts

**Reason**: creating a project is the verb `create`.
**Migration**: `qsm-stack create ts`.

### Requirement: Init names a qsm-stack it cannot find on PATH

**Reason**: replaced by "Setup names a qsm-stack it cannot find on PATH".
**Migration**: none.

### Requirement: Harness wiring is one named file per chosen harness

**Reason**: the owner decided qsm-stack wires no agent harness; hook-kit will.
**Migration**: remove the OpenCode plugin entry or `.pi/extensions/hook-kit.ts` by hand if wanted.

### Requirement: The guard keeps the git hooks in the loop

**Reason**: qsm-stack ships no guard.
**Migration**: none; hook-kit will own the guard.

### Requirement: One guard serves every project

**Reason**: qsm-stack ships no guard.
**Migration**: none.

### Requirement: A language init can create a project in is one stack

**Reason**: replaced by "A language create can make a project in is one stack".
**Migration**: `qsm-stack create <language>`.

### Requirement: Init creates a Go project of its kinds and offers

**Reason**: replaced by "Create makes a Go project of its kinds and offers".
**Migration**: `qsm-stack create go`.

### Requirement: A file init seeds is the project's after the first run

**Reason**: `create` runs once, in an empty directory; there is nothing to seed a second time.
**Migration**: none.

### Requirement: Init is three pure steps behind two doors, and asks no question about a hook

**Reason**: the questions and answers protocol is gone.
**Migration**: `init` flags.

### Requirement: Init asks about every choice

**Reason**: `init` asks only the languages, the profile and the TypeScript target.
**Migration**: none.

### Requirement: An existing repository gets no kit

**Reason**: `init` never writes a kit; the scenario moved to "Init sets up the checks of the
languages the person picks".
**Migration**: none.

### Requirement: Init writes a file only where no other kind of entry stands

**Reason**: replaced by "Setup writes a file only where a regular file or nothing stands".
**Migration**: none.

### Requirement: An answer init cannot use is usage

**Reason**: there are no answers files; a wrong flag is usage by the argument parser.
**Migration**: none.

### Requirement: The git hooks are files of the project

**Reason**: replaced by "Install and uninstall handle the git hooks".
**Migration**: `qsm-stack install`.

### Requirement: Init asks the minimum Go version a new module names

**Reason**: replaced by "Create asks the module path and the minimum Go version".
**Migration**: `create go --go-version`.

### Requirement: Init asks for the module path and leaves an existing Go repository's files alone

**Reason**: replaced by "Create asks the module path and the minimum Go version" and "Init sets up
the checks of the languages the person picks".
**Migration**: `create go --module`.

### Requirement: An existing Go repository is asked its kinds

**Reason**: `init` sets up checks only; the import rules of an existing library are the person's
to write into their `.golangci.json`.
**Migration**: copy the `depguard` rule from a `create go --offers imports` project.

### Requirement: An existing Go repository's tests keep the modules its go.mod requires

**Reason**: goes with "An existing Go repository is asked its kinds".
**Migration**: none.
