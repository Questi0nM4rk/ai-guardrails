# qsm-stack Specification

## Purpose

qsm-stack sets up and runs checks for the languages a project chooses. `init` writes checker
configs and a gate selection, `languages` updates that selection, and `list` and `doctor` show
the checkers and their availability. `create` starts a TypeScript or Go project with its checks.
`install` and `uninstall` manage the project’s Git hooks. The project owns every file qsm-stack
writes, and qsm-stack measures changes through the project’s checkers.

A tool, in this specification, is a project with a `qsm.json` at its root. "The binary" is the
binary that `qsm.json` names. The ten contracts below describe what qsm-stack's own binary does and
what a CLI `create` creates starts out doing; qsm-stack judges no project by them.

## Requirements

### Requirement: Contract 1, the manifest names the binary, every verb and every argument

A tool SHALL carry a `qsm.json` whose `qsm.bin` names exactly one binary and whose `qsm.commands`
declares every verb as `"<bin> <verb>"` with a description and each argument's name, type and
description. The binary SHALL accept every declared verb and refuse every other one. A `qsm.json`
with an unknown field or a field of the wrong type SHALL fail with the path of that field.

#### Scenario: A declared verb has help

- **WHEN** the binary runs `<verb> --help` for each declared verb
- **THEN** it SHALL exit 0 and name every declared flag of that verb on stdout

#### Scenario: An undeclared verb is refused

- **WHEN** the binary runs a verb `qsm.json` does not declare
- **THEN** it SHALL exit 2 with the outcome `usage`

#### Scenario: A manifest with a wrong field names it

- **WHEN** `qsm.commands["x y"].args[0].type` is `"text"`
- **THEN** reading the manifest SHALL fail and the message SHALL hold
  `qsm.commands.x y.args.0.type`

### Requirement: Contract 2, six outcomes, one exit code each

Every run of the binary SHALL end in one of six outcomes, and each outcome has one exit code:

| code | exit |
| --- | --- |
| `ok` | 0 |
| `failed` | 1 |
| `usage` | 2 |
| `worse` | 3 |
| `missing` | 4 |
| `blocked` | 5 |

A run a signal ended keeps the signal's exit, 128 to 255.

#### Scenario: The exit follows the code

- **WHEN** any run prints an envelope
- **THEN** the process exit SHALL equal the envelope's `exit`, and `exit` SHALL be the table's
  value for `code`

### Requirement: Contract 2, one JSON shape with --json

With `--json` the binary SHALL print exactly one line on stdout, a JSON object with exactly these
keys: `code` (one of the six), `exit` (the process exit), `reason` (the code's fixed line),
`message` (string), `warnings` (list of strings), `data` (any value or null). This holds for every
call, a request for help included.

#### Scenario: The envelope of a wrong call

- **WHEN** the binary runs `nope --json`
- **THEN** stdout SHALL be one line that parses to
  `{"code":"usage","exit":2,"reason":…,"message":…,"warnings":[],"data":{"next":"run <bin> --help"}}`
  and the process
  SHALL exit 2

### Requirement: Contract 2, without --json a failure is told on stderr

Without `--json`, a non-ok outcome SHALL print nothing on stdout and, on stderr, `<code>: <message>`
for a message of one line; a message of several lines is printed whole, followed by the line
`<code>: <reason>`.

#### Scenario: A wrong call in text mode

- **WHEN** the binary runs `nope`
- **THEN** stdout SHALL be empty, stderr SHALL start with `usage: unknown verb nope`, and the
  process SHALL exit 2

### Requirement: Contract 3, an error carries a code, a message and a next step

Every non-ok outcome SHALL carry a message that is not empty. A `usage` outcome SHALL print the
help of the verb it failed on to stderr, and its `data.next` SHALL name the help call
(`run <bin> <verb> --help`). Every other non-ok outcome SHALL carry the one thing to do next as
`data.next`, printed in text mode as a line `next: …`. A
failure names the exact place it failed (the field path, the argument, the file) and never a cut
dump of the input.

#### Scenario: A missing prerequisite names its next step

- **WHEN** a verb ends `missing`
- **THEN** `data.next` SHALL be a non-empty string, and text mode SHALL print it as `next: …`

### Requirement: Contract 5, every tool has a doctor that starts nothing

A tool SHALL declare the verb `doctor`. `doctor` SHALL start no process and change no file: it reads
what is present from `PATH` and from the files of the project. It SHALL end `ok` when every
prerequisite is present, else `missing`, with one row per prerequisite in `data` saying whether it
is present and how to install it.

#### Scenario: Doctor with a prerequisite absent

- **WHEN** `doctor --json` runs and one of the tool's prerequisites is absent
- **THEN** it SHALL exit 4 with `code` `missing`, and `data` SHALL name each absent prerequisite

#### Scenario: Doctor of a tool that needs nothing

- **WHEN** `doctor --json` runs for a tool with no prerequisite
- **THEN** it SHALL exit 0 with `code` `ok`

### Requirement: Contract 6, a run leaves no process and no temp entry

Every process a tool starts SHALL carry `QSM_OWNER=<tool>:<pid of the run>` in its environment.
When a run ends, no process carrying that run's mark SHALL be alive, and the temp directory SHALL
hold the same entries as before the run. A run that finds what a crashed run left SHALL remove it
and name each removal on stderr.

#### Scenario: Doctor leaves nothing

- **WHEN** `doctor` runs with `TMPDIR` set to an empty directory
- **THEN** after it exits that directory SHALL be empty, and no live process SHALL carry
  `QSM_OWNER=<tool>:<its pid>`

### Requirement: Contract 7, machine paths come from the environment only

A tool SHALL write its config, state and cache only under `XDG_CONFIG_HOME`, `XDG_STATE_HOME` and
`XDG_CACHE_HOME`, in a directory named after the tool, and its temp files only under `TMPDIR`. With
one of the three unset it SHALL use the XDG default under `HOME`. It SHALL hold no other absolute
machine path. What a tool remembers about a checkout, such as a result it scored, is cache: it
lives under the cache directory, keyed by the checkout's path, never inside the checkout.

#### Scenario: Three directories redirect everything

- **WHEN** the binary runs each verb with `HOME` set to an empty directory and the three variables
  set to three other empty directories
- **THEN** `HOME` SHALL still be empty afterwards

### Requirement: Contract 8, a tool ships its guard rules as one rule file for hook-kit

A tool that restricts commands SHALL name one rule file as `qsm.guard` in `qsm.json`; a tool that
restricts none names none. The file SHALL export hook-kit rules that judge the command itself and
assume no harness: the harness adapter is hook-kit's. A rule that needs the person's answer SHALL
ask through the program named by `HOOK_KIT_ASKPASS` and deny when it is unset. The rule file
resolves hook-kit from the tool that owns it.

#### Scenario: The rule file builds into a guard

- **WHEN** hook-kit builds the file `qsm.guard` names
- **THEN** the build SHALL succeed and the guard binary SHALL answer a PreToolUse event on stdin

#### Scenario: A tool without rules names no guard

- **WHEN** a tool's `qsm.json` has no `qsm.guard`
- **THEN** the manifest SHALL be accepted

### Requirement: Contract 9, fuzzed inputs, and no rerun to green

Every call a tool's binary receives, built from `qsm.json` or not (declared and undeclared verbs,
flags with missing, wrong-typed and random values), SHALL end in one of the six exits within its
time limit, and with `--json` SHALL print one valid envelope. A tool's own tests fuzz it. A tool's
test command SHALL carry no retry: a test that failed once has a cause.

#### Scenario: A strange argument ends in the table

- **WHEN** the binary runs a declared verb with a flag of a random value
- **THEN** it SHALL exit with a code of the table, and with `--json` print one envelope

### Requirement: Contract 10, one TUI look across every tool

Every TUI of a tool SHALL be built on the one TUI kit `create` injects, on the library `@clack/core`
at exactly `1.6.0`. The kit is named by what it exports, wherever a tool keeps the file. Its
palette is the named roles `title`, `accent`, `good`, `warn`, `danger` and `muted`, used through
`paint`, never a colour a tool picks itself. Two painted bodies SHALL never touch: a badge keeps a
gap from the label it follows.

#### Scenario: The recommended mark keeps its gap

- **WHEN** a question frame shows the recommended option
- **THEN** the mark `recommended` SHALL follow the option's label after two spaces

### Requirement: Contract 10, one key map and one way to ask

The kit SHALL hold one key map: `↑`/`↓` or `j`/`k` move, space ticks, enter confirms, escape
cancels, and where a list is shown `q` cancels and `?` shows the help. It SHALL hold one way to
show a question, `ask`: the prompt, each option with its reason under it, the recommended option
marked, the key map under them; and `askText` for one line of text, where every letter is text.

#### Scenario: A letter is text where text is typed

- **WHEN** a text prompt of the kit receives the keys `q`, `u`, `e`, `r`, `y`, enter
- **THEN** it SHALL answer `query` and SHALL not cancel

#### Scenario: q cancels a list

- **WHEN** a list question of the kit receives the key `q`
- **THEN** it SHALL cancel

### Requirement: Contract 10, a TUI runs without a terminal

The kit SHALL hold `withScriptedKeys`, which feeds any prompt its keys without a terminal. With
`--frames` a TUI SHALL read its keys from stdin and print each frame as plain text, so a frame can
be captured and compared.

#### Scenario: A frame is captured

- **WHEN** the `init` TUI runs with `--frames` and scripted keys on stdin
- **THEN** it SHALL print each frame, and each question frame SHALL show every option, mark the
  recommended one, and show the key map

### Requirement: Check compares the shipped tree against its reference tree

`qsm-stack check` SHALL score every selected checker on two sides: the reference, a commit (`HEAD`
by default, `--against <commit>` otherwise), and the shipped side, the index. An unstaged change and
an untracked file are measured nowhere. A checker passes only when the shipped side has no more
findings than the reference, in total, per file, and per finding (identified by what its checker
names it by, the rule or the message, never by its line).

#### Scenario: A new finding is worse

- **WHEN** the index carries one more finding of a checker than `HEAD`
- **THEN** `check` SHALL exit 3, name the checker, both totals and the new finding's place

#### Scenario: An old finding is not worse

- **WHEN** the reference already carries 5 findings and the index carries the same 5
- **THEN** `check` SHALL exit 0

#### Scenario: An unstaged change is not measured

- **WHEN** a file is edited and not staged
- **THEN** `check` SHALL not hand it to any checker

#### Scenario: An unstaged attribute cannot hide a staged finding

- **WHEN** a staged change introduces a finding and an untracked or unstaged `.gitattributes`
  marks its path `export-ignore`
- **THEN** `check` SHALL use the staged attributes and SHALL still report the finding

### Requirement: A checker config change selects the whole checker scope

A change to a path matching a checker's declared config patterns SHALL select that checker at
its configured points when enabled. The checker SHALL score every eligible file on both sides,
including unchanged files.

#### Scenario: A rule is enabled on unchanged code

- **WHEN** only `.oxlintrc.json` changes and enables a rule that existing code violates
- **THEN** `check` SHALL exit 3 and name `oxlint` and the unchanged file

### Requirement: Check ends in one outcome, and a side is scored once

A side scored once SHALL be read from the result store by its content. `check` SHALL end `worse`
when a measured checker is worse, `missing` when a checker's binary or config is absent, `blocked`
when a checker could not be measured, and `ok` otherwise. A tree with no commit yet is a starting
point: it is reported and never `worse`. A repository `init` never ran in ends `missing`.

#### Scenario: A missing checker fails

- **WHEN** a selected checker's binary is not on `PATH`
- **THEN** `check` SHALL exit 4 and name the binary and its install line, and SHALL never skip it

#### Scenario: Git cannot list a tree

- **WHEN** a Git listing needed by the comparison fails
- **THEN** `check` SHALL exit 1 with outcome `failed` and name the Git command and its stderr

### Requirement: Suppression comments are a checker, and their count cannot grow

The registry SHALL hold a checker `suppressions` for every language: it counts the comments that
silence another checker (`biome-ignore`, `eslint-disable`, `oxlint-disable`, `@ts-ignore`,
`@ts-expect-error`, `noqa`, `type: ignore`, `shellcheck disable`, `#[allow(`, `nolint`). It is
scored like every other checker, so a file's count cannot rise above its reference. There is no
allow syntax.

#### Scenario: A new suppression is worse

- **WHEN** a staged change adds `// biome-ignore lint/x: reason` to a file
- **THEN** `check` SHALL exit 3 and name `suppressions`, the file and the line

#### Scenario: A directive is read one line at a time

- **WHEN** a directive stands on a line of its own inside a block comment of several lines, and
  another stands inside a string
- **THEN** the first SHALL not be counted and the second SHALL be counted

### Requirement: Doctor names every checker of the selected languages

`qsm-stack doctor` SHALL probe the binary of every checker the repository's languages select and
report one row each: present, or missing with its install line. It SHALL end `missing` when any is
absent.

#### Scenario: A missing checker is named

- **WHEN** `oxlint` is neither in the project's `node_modules/.bin` nor on `PATH` in a TypeScript
  project
- **THEN** `doctor --json` SHALL exit 4 and `data.checks` SHALL hold the row
  `{"check":"oxlint","present":false,…}` with its install line

### Requirement: The git hooks run the gates

`qsm-stack hook <pre-commit|pre-push>` SHALL run the comparison at that point: the index against
`HEAD` at a commit, and at a push the tip of each pushed ref against what the remote holds for
it. Before the check at a commit it SHALL apply enabled checkers' safe fixes to staged files that
carry no unstaged change. Only regular files under the repository root are eligible. Fixers SHALL
leave symlinks untouched, including paths below a symlinked directory.

#### Scenario: A first push is scored as a new tree

- **WHEN** Git supplies an all-zero remote OID for a pushed ref
- **THEN** the checks gate SHALL score the pushed tip as a starting point, regardless of local
  remote-tracking refs. Compared checkers report their counts and absolute checkers can still fail.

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

### Requirement: Go is a language of the registry

The registry SHALL hold the language `go`, detected by `.go` files, with the checkers
`golangci-lint`, `go-build`, `go-test`, `go-mod` and `govulncheck`. Each is compared like every
other checker, except `govulncheck`. A Go checker whose binary is absent ends `check` as `missing`.

#### Scenario: A new lint finding in a Go file is worse

- **WHEN** a staged change adds a finding of `golangci-lint` to a `.go` file
- **THEN** `check` SHALL exit 3 and name `golangci-lint`, the file and the line

#### Scenario: An unformatted Go file is worse

- **WHEN** a staged `.go` file is not in the format the profile's formatters keep, and its
  reference was
- **THEN** `check` SHALL exit 3 and name `golangci-lint` and the file

#### Scenario: A missing Go checker is named

- **WHEN** `golangci-lint` is not on `PATH` in a repository whose languages hold `go`
- **THEN** `doctor --json` SHALL exit 4, and `data.checks` SHALL hold the row
  `{"check":"golangci-lint","present":false,…}` with its install line

### Requirement: Each Go checker has its point and needs a module

`golangci-lint`, `go-build` and `go-mod` SHALL run at a commit and a push, `go-test` and
`govulncheck` at a push. The Go checkers SHALL run only in a repository with a `go.mod` at its
root; without one each is skipped with that reason.

#### Scenario: Go files without a module are skipped, with the reason

- **WHEN** a staged change holds a `.go` file in a repository with no `go.mod` at its root
- **THEN** `check` SHALL report each Go checker as skipped because there is no `go.mod`, and SHALL
  not end `worse` or `missing` because of them

### Requirement: The Go gates run on the toolchain the module names

Every Go checker SHALL run with `GOTOOLCHAIN=local`, so no gate downloads another toolchain. A
`go.mod` that asks for a newer Go than the one on `PATH` ends `check` as `missing`, with the
version it asks for. `go-build` SHALL build with `CGO_ENABLED=0`, `go-test` SHALL run with the race
detector, and `go-mod` SHALL count what `go mod tidy -diff` would change.

#### Scenario: An older Go is missing, not a download

- **WHEN** `go.mod` says `go 1.99.0` and the `go` on `PATH` is older
- **THEN** `check` SHALL exit 4 and name the version `go.mod` asks for

#### Scenario: A stale go.mod is worse

- **WHEN** a staged change imports a module that `go.mod` does not require
- **THEN** `check` SHALL exit 3 and name `go-mod` or `go-build`

### Requirement: Known vulnerabilities fail a push, whoever brought them

`govulncheck` SHALL run at a push only and SHALL not be compared with a reference: any
vulnerability whose code the project calls ends the push `worse`, also when the pushed change did
not bring it. When it cannot reach its database it SHALL be a warning and SHALL not block.

#### Scenario: A first push is scanned

- **WHEN** a branch is pushed to a remote that holds nothing for it yet
- **THEN** the push SHALL be scored as a new tree, so a called vulnerability SHALL end it `worse`
  while every compared checker only reports its counts

#### Scenario: Offline is a warning

- **WHEN** `govulncheck` cannot reach its database at a push
- **THEN** the push SHALL not be blocked by it, and a warning SHALL say it was not measured

### Requirement: The manifest names how the tool is built

A tool's `qsm.json` SHALL name, as `qsm.build`, the command that builds its binary (`run`) and the
path that command writes (`out`), relative to the tool's root, whatever language the tool is
written in. A `qsm.json` without `qsm.build` SHALL be refused with the path `qsm.build`.

#### Scenario: A manifest without a build is refused

- **WHEN** a `qsm.json` declares a binary and its verbs and no `qsm.build`
- **THEN** reading it SHALL fail and name `qsm.build`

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

### Requirement: The Go kit gives a verb its standard input and every value of a repeated flag

`kit.Run` SHALL take the standard input and hand it to the verb as `Call.Stdin`. A flag declared
with `Repeats` SHALL collect every value given in `Call.Lists`, in order; any other flag given twice
SHALL end `usage` with exit 2 and name the flag.

#### Scenario: A verb reads stdin and a repeated flag

- **WHEN** a verb with a repeating flag `tag` is called as `printf 'hi' | <bin> echo --tag a
  --tag=b --json`
- **THEN** it SHALL read `hi` from `Call.Stdin` and `["a","b"]` from `Call.Lists["tag"]`

#### Scenario: A flag given twice that does not repeat

- **WHEN** a verb's flag `from`, which does not repeat, is given twice
- **THEN** the binary SHALL exit 2 with code `usage` and a message naming `--from`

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

### Requirement: A Go checker is judged by the side's own go.mod, and its version costs no network

The `go.mod` that decides whether a Go checker applies, and which Go version it asks for, SHALL be
the judged side's: the staged one at a commit, the pushed one at a push, never the checkout's. The
version of `govulncheck` SHALL be read from its binary file (`go version -m`), because
`govulncheck -version` asks the vulnerability database over the network.

#### Scenario: The staged go.mod decides, not the checkout's

- **WHEN** the staged `go.mod` says `go 1.99.0` and the checkout's file says `go 1.26.0`
- **THEN** `check` SHALL exit 4 and name `go 1.99.0`

### Requirement: A reference a checker cannot measure is a starting point

When the reference tree, read from git, lacks a checker's own config (such as `.golangci.json`) or
a file the tool cannot run without (such as `go.mod`), `check` SHALL
treat that checker as having no reference: it says the shipped side's counts, marked `a starting
point`, and finds nothing worse, as for a tree with no commit. Whether the judged side has a
checker's config SHALL be read from that side's tree, never from the checkout on disk.

#### Scenario: init's config and new code in one commit

- **WHEN** `HEAD` holds Go code and no `.golangci.json`, and the staged tree adds the config `init`
  wrote together with a new Go file
- **THEN** `check` SHALL exit 0 and name `golangci-lint: 0 -> <count>; a starting point`, and after
  that commit a new finding SHALL be worse

#### Scenario: The commit that adds go.mod

- **WHEN** `HEAD` holds Go files and the profile's `.golangci.json` and no `go.mod`, and the staged
  tree adds `go.mod`
- **THEN** `check` SHALL exit 0 and name `go-build: 0 -> <count>; a starting point`

#### Scenario: A config removed from the index is missing, whatever the disk holds

- **WHEN** `.golangci.json` is removed from the index with `git rm --cached` and its file stays on
  disk, and a Go file is staged
- **THEN** `check` SHALL exit 4 and name `.golangci.json` as missing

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

### Requirement: A checker the project turned off is never selected

`.qsm-stack/gates.json` MAY hold `off`, a list of checker names; a name that is no checker SHALL
fail the read. `check`, the hooks and the session stop SHALL select no checker it names.
The pre-commit hook SHALL also skip every fixer belonging to such a checker.

#### Scenario: A checker turned off is never run

- **WHEN** `.qsm-stack/gates.json` holds `"off": ["lizard"]` and a change to a `.ts` file is staged
- **THEN** `check` SHALL name no `lizard` verdict

### Requirement: An improvement is named by file

A measured checker with a reference SHALL name each path whose count went down, a renamed or
deleted one included, as `better: <path> <before> -> <after>`, beside the `worse:` paths.

#### Scenario: A fix names its file

- **WHEN** the reference has one finding in `bad.go` and the staged change removes it
- **THEN** `check` SHALL print `golangci-lint: 1 -> 0; better: bad.go 1 -> 0`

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

### Requirement: A finding is matched by its rule and its files, never its wording

Where a checker's output names the rule of a finding, the finding's identity SHALL be that rule id,
and its message SHALL only be printed. Where the output names no rule, the identity SHALL be the
message. `check` SHALL match the findings of the two sides by identity and files.

#### Scenario: A reworded rule message is not a new finding

- **WHEN** `HEAD` holds a Go file with a `forbidigo` finding, and the staged change only rewrites
  that pattern's `msg` in `.golangci.json`
- **THEN** `check` SHALL exit 0 and name `golangci-lint` with no `worse:` path

#### Scenario: The same rule in a new file is worse

- **WHEN** a staged change adds a second Go file with a finding of the same `forbidigo` rule
- **THEN** `check` SHALL exit 3 and name that file under `worse:`

#### Scenario: Another rule of the same linter in the same file is worse

- **WHEN** `HEAD` holds a Go file with a `staticcheck` finding `SA1019`, and a staged change
  replaces it with a `staticcheck` finding `SA4006` in the same file
- **THEN** `check` SHALL exit 3 and name `staticcheck SA4006` as new

### Requirement: A language is one module

Every language qsm-stack checks SHALL be one directory `src/languages/<language>/` that holds its
detection, its checkers and their parsers, its fixers, its install steps and its profiles, and,
for a language `create` can make a project in, its stack. The engine SHALL read the languages
from one list and from no other place.

#### Scenario: A language is added in one place

- **WHEN** a directory `src/languages/<new>/` with a module is added and named in the list
- **THEN** `list --json` SHALL show its checkers, and `init --languages <new>` SHALL write its
  profile, with no other hand-written source file changed (`bun run build` rebuilds the generated
  `src/engine/profiles-data.ts`)

### Requirement: A fixer belongs to a checker

Each fixer SHALL name the checker it belongs to, and SHALL run only when that checker is selected:
a checker in `off` turns its fixer off too.

#### Scenario: An off formatter does not rewrite

- **WHEN** `.qsm-stack/gates.json` holds `"off": ["oxfmt"]` and an unformatted `.ts` file is
  staged
- **THEN** the pre-commit hook SHALL leave the file's bytes as they were

### Requirement: Doctor installs the missing checkers after a yes

`doctor --install` SHALL run the install command of each missing checker of the recorded
languages that is not in `off`, in order, after the person says yes in a terminal or passes
`--yes`, and SHALL never run `sudo` or a system package manager: a checker the system installs is
printed with its package name. A failed command SHALL end `failed` with its stderr, and no later
command SHALL run. Every command SHALL run in the user's home directory, so no file of the project
steers a global install.

#### Scenario: A missing checker is installed

- **WHEN** `ruff` is missing in a repository that records `py`, and `doctor --install --yes` runs
  with a `uv` on `PATH`
- **THEN** `uv tool install ruff` SHALL run, and the doctor table printed after SHALL show `ruff`
  present

#### Scenario: A step runs in the home directory

- **WHEN** `doctor --install --yes` runs a step in a repository that holds a `.npmrc`
- **THEN** the step's working directory SHALL be the user's home directory, not the repository

#### Scenario: A checker turned off is not installed

- **WHEN** `vulture` is missing, `.qsm-stack/gates.json` holds `"off": ["vulture"]`, and
  `doctor --install --yes` runs
- **THEN** `uv tool install vulture` SHALL not run

#### Scenario: A missing bun is named, not installed by a command

- **WHEN** `bun` is missing and `doctor --install --yes` runs for a TypeScript repository
- **THEN** it SHALL print `your package manager: bun` and run no command for it

#### Scenario: Without a yes nothing runs

- **WHEN** `doctor --install` runs without a terminal and without `--yes`
- **THEN** it SHALL end `usage` naming `--yes`, and run no command

#### Scenario: A system package is only named

- **WHEN** `shellcheck` is missing and `doctor --install --yes` runs
- **THEN** it SHALL print `your package manager: shellcheck` and run nothing for it
