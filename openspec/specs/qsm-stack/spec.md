# qsm-stack Specification

## Purpose

qsm-stack is one documented, top-tier project setup (profiles, test setups and layers, checkers,
git hooks, rules, architecture, contracts, examples) and the tool that copies the parts a person
picks into a new or an existing project, then can measure a change against them. After the copy the
project owns every file: qsm-stack keeps nothing there and never writes or enforces a rule the
project did not choose. It proves a change did not make a project worse by running the project's own
checkers, never by reading its source for rules of its own. It refuses to be a framework a project
must stay in line with, a source of rules nobody asked for, or a gate that blocks without saying
where.

A tool, in this specification, is a project with a `qsm.json` at its root. "The binary" is the
binary that `qsm.json` names. The ten contracts below describe what qsm-stack's own binary does and
what a CLI `init` creates starts out doing; qsm-stack judges no project by them.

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

### Requirement: Contract 4, two doors over one logic

A flow that asks the person anything SHALL have two doors: an agent door, which is CLI verbs that
never prompt, and a TUI door. The TUI door SHALL hold no logic of its own: it renders the questions
the agent door returns and writes the same answers file the agent door takes. A verb run with
`--json` or `--no-input`, or without a terminal on stdin, SHALL never prompt.

#### Scenario: The TUI's answers go through the agent door

- **WHEN** the TUI of `init` is driven to its end
- **THEN** it SHALL have written an answers file, and `init apply --answers <that file>` SHALL be
  the only thing that changed the project

#### Scenario: No prompt without a terminal

- **WHEN** a verb that needs an answer runs with stdin closed
- **THEN** it SHALL end `usage` naming what is missing, and SHALL not wait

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

Every TUI of a tool SHALL be built on the one TUI kit `init` injects, on the library `@clack/core`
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

### Requirement: Init creates a project that keeps the contracts

For a new project `init apply` SHALL write: the shared lib files, which the project owns from then
on; the TUI kit; a `qsm.json` with one binary, the verb `doctor` and `qsm.build`; the configs of the
chosen languages and profile; the repository's gate selection; and, when chosen, the git hooks and
the harness wiring. The created project SHALL build, and `qsm-stack check` SHALL pass on its first
commit and on an unchanged tree after it.

#### Scenario: A new TypeScript CLI project passes

- **WHEN** `init apply` creates a TypeScript project in an empty directory, and it is built and
  committed
- **THEN** `qsm-stack check` SHALL exit 0 there, and its binary SHALL answer `nope --json` with one
  envelope of code `usage` and exit 2

### Requirement: Init names a qsm-stack it cannot find on PATH

The hooks and the checks call `qsm-stack` by that name, so when none is on `PATH` what
`init apply` prints SHALL say so.

#### Scenario: A qsm-stack off PATH is named

- **WHEN** `init apply` runs by an absolute path and no `qsm-stack` is on `PATH`
- **THEN** it SHALL print a `note` line that names `qsm-stack` and `PATH`

### Requirement: Harness wiring is one named file per chosen harness

Harness wiring SHALL live in one named file per harness, SHALL name the installed
`qsm-stack-guard`, and SHALL be written only for a chosen harness: `opencode.json` for OpenCode,
`.pi/extensions/hook-kit.ts` for Pi. What a harness leaves to the person is said once in what
`init apply` prints.

#### Scenario: OpenCode's file keeps the project's own entries

- **WHEN** `init apply` runs with the harness `opencode` on an `opencode.json` the project already
  holds, answered `merge`
- **THEN** the file SHALL keep the project's keys and plugins and gain one plugin entry naming the
  installed guard, and a second run SHALL report it `unchanged`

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

### Requirement: The guard keeps the git hooks in the loop

The guard, built by hook-kit from qsm-stack's one rule file, SHALL hold only rules that protect the
checks. It SHALL deny `git commit` and `git push` with `--no-verify` or `-n` (commit), a
`core.hooksPath` override (`git -c` or `git config`), a command that sets `QSM_STACK_ALLOW` (as a
prefix, by `export`, or through `env`), and any command its parser cannot read or whose name is
not a literal.

#### Scenario: A bypass is denied

- **WHEN** the guard receives a PreToolUse event whose command is `git commit --no-verify -m x`
- **THEN** it SHALL answer deny and name the rule

#### Scenario: A command the parser cannot read is denied

- **WHEN** the guard receives a command that does not parse
- **THEN** it SHALL answer deny

### Requirement: The session-stop gate blocks a worsened tree, capped

A hook-kit Stop rule SHALL call `qsm-stack session stop`, and a SessionStart rule calls
`qsm-stack session start`, which records `HEAD` as the session's start. The stop gate compares the
index against that commit; a session with no recorded start records it at its first stop and
compares nothing then. A worse measured checker SHALL block the stop, naming the checker and the
findings, at most 3 times per session; a missing or unmeasured checker is only a warning there.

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

### Requirement: A language init can create a project in is one stack

Each language `init` can create a new project in SHALL be one entry of one table, a stack: the
kinds a project of it can be, the offers a person may add, the files it writes for the chosen
kinds and offers, and the commands that finish the setup. For a new project `init` SHALL ask the
kinds and the offers of that language's stack, with each option's reason and the recommended ones
marked. A new project is written in exactly one stack language; Go and TypeScript are stacks.

#### Scenario: A new project names one stack language

- **WHEN** `init apply` gets `use` `new` and languages holding both `go` and `ts`
- **THEN** it SHALL exit 2 and say that a new project is written in one of `go`, `ts`

### Requirement: An offer sets a test tool up and qsm-stack never runs it

qsm-stack SHALL run no test, fuzz or mutation run of a project's own: an offer writes its files and
tools, `init apply` prints the command that runs it, and the project runs it.

#### Scenario: Offers apply to their kinds

- **WHEN** `init questions` runs for a new Go project whose `kinds:go` answer is `cli`
- **THEN** the question `offers:go` SHALL not hold the offers of the kind `library` alone

### Requirement: Init creates a Go project of its kinds and offers

For a new Go project `init apply` SHALL run `go mod init` with the module path, write the files of
the chosen kinds and offers, put each chosen tool into `tools/go.mod` and never into `go.mod`, and
finish with `go mod tidy`. The kind `cli` gets the Go kit in `cmd/<name>/`, named by the
module path's last element without a `/vN`, and a `qsm.json`; the kind `library` gets a package at
the module root. The project SHALL build, and `qsm-stack check` SHALL
pass on its first commit.

#### Scenario: The build output is ignored, a command named dist is not

- **WHEN** `init apply` creates a Go project of the kind `cli` with the module path
  `example.com/dist`
- **THEN** `.gitignore` SHALL ignore `/dist/` only, and `git add -A` SHALL stage `cmd/dist/`

#### Scenario: The binary is named by the module

- **WHEN** `init apply` creates a Go project of the kind `cli` with the module path
  `example.com/hook-kit/v2` in a directory named `go-try`
- **THEN** it SHALL write `cmd/hook-kit/`, and `qsm.json` SHALL declare the binary `hook-kit`

#### Scenario: A new Go project of both kinds passes

- **WHEN** `init apply` creates a Go project of the kinds `cli` and `library` with the recommended
  offers in an empty directory, and it is committed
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

- **WHEN** `init apply` sets up a Go project whose `kinds:go` answer is `library` alone
- **THEN** no `qsm.json`, no `cmd/` and no kit SHALL be written

### Requirement: A kind writes no rule, a chosen offer does

A Go kind SHALL write no rule into `.golangci.json`: an import rule SHALL be written only for the
offer that names it (`imports`, `pure`), because a project carries no rule it did not choose.

#### Scenario: A kind writes no rule

- **WHEN** `init apply` creates a Go project of the kinds `cli` and `library` with no offer, and a
  staged change makes the library and the kit import a third-party module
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

A setup command of `init apply` that fails SHALL be reported `failed` with its stderr, the run
SHALL end `failed`, and no later command SHALL run.

#### Scenario: No network for go get

- **WHEN** `go get` cannot reach the module proxy during `init apply`
- **THEN** its action SHALL be `failed` with the stderr of `go get`, and `go mod tidy` SHALL not run

### Requirement: Init asks the minimum Go version a new module names

For a new Go project `init` SHALL ask for the minimum Go version as a question `version:go` of kind
`text`, with the language version of the go on `PATH` as the recommended answer, and `go.mod` SHALL
name the answer, never the patch of the local toolchain.

#### Scenario: The local patch is not the minimum

- **WHEN** the go on `PATH` is go1.27.4 and `init questions` runs for a new Go project
- **THEN** `version:go` SHALL recommend `1.27.0`, and the answer `1.26.0` SHALL make `go.mod` say
  `go 1.26.0`

### Requirement: A module path Go cannot name the project by is usage

`init` SHALL refuse, as `usage` naming `module:go`, a module path Go refuses (one ending in `/v0`,
`/v1` or a `vN` with a leading zero) or whose names Go cannot use: a library package named by a Go
keyword or `main`, and a binary in a directory `go build ./...` skips or cannot import from (a
name starting with `_` or `.`, `testdata`, `vendor`) or that `go install` names otherwise (`v2`
and up).

#### Scenario: A library named main is refused

- **WHEN** `init apply` runs for a new Go library with the module path `example.com/main/v2`
- **THEN** it SHALL exit 2, name `module:go`, and write no file

#### Scenario: A command go skips is refused

- **WHEN** `init apply` runs for a new Go CLI with the module path `example.com/_tool`
- **THEN** it SHALL exit 2, name `module:go`, and write no file

### Requirement: Init asks for the module path and leaves an existing Go repository's files alone

For a new Go project `init` SHALL ask for the module path as a question `module:go` of kind
`text`, with the directory's name as the recommended answer. In an existing repository `init`
SHALL write no `go.mod`, `go.sum`, `.go` file or anything under `testdata/`, run no command and use
no network: it writes the profile's configs and the gate selection.

#### Scenario: The module path is asked

- **WHEN** `init questions` runs for a new project in the language `go`
- **THEN** it SHALL hold a question `module:go` of kind `text` whose recommended answer is the
  directory's name

#### Scenario: An existing Go repository keeps its sources

- **WHEN** `init apply` runs with `use` `existing` in a repository that holds `.go` files
- **THEN** no `.go` file, no `go.mod` and no `go.sum` SHALL be created, replaced or merged

### Requirement: An existing Go repository is asked its kinds

When an existing repository has a `go.mod` that names its module, `init` SHALL ask the kinds
(`kinds:go`) and recommend them from its files: a non-test `.go` file at the root recommends
`library`, one under `cmd/` recommends `cli`, and neither recommends nothing. Once `kinds:go` holds
`library` it SHALL offer the Go offers that write only rules (`imports`, `pure`), recommending none,
and write the rules of the chosen ones into `.golangci.json`, and no rule when none is chosen.

#### Scenario: An existing Go library gets its import rule

- **WHEN** `init apply` runs with `use` `existing`, `kinds:go` `["library"]` and `offers:go`
  `["imports"]` in a repository whose `go.mod` names a module, and a staged change then imports a
  third-party module in the library's code
- **THEN** `check` SHALL exit 3 and name the `depguard` finding

#### Scenario: The kinds are recommended from the files

- **WHEN** `init questions` runs with `use` `existing` in a repository whose `go.mod` names a
  module, with a non-test `.go` file at the root and no `cmd/`
- **THEN** the question `kinds:go` SHALL recommend `["library"]`, and the question `offers:go`
  SHALL offer `imports` and `pure`, recommending none, once `kinds:go` holds `library`

### Requirement: An existing Go repository's tests keep the modules its go.mod requires

With the offer `imports`, the `depguard` rule on an existing library's test imports SHALL allow the
modules its `go.mod` requires when `init` runs, because its tests keep the modules they already use, and a module new to
the `go.mod` is a decision.

#### Scenario: A test keeps the modules the go.mod requires

- **WHEN** an existing library whose `go.mod` requires `github.com/google/go-cmp` is set up with
  `kinds:go` `["library"]` and `offers:go` `["imports"]`, and a staged change adds a test that imports `go-cmp`, then one that
  imports a module the `go.mod` does not require
- **THEN** the first `check` SHALL exit 0 and the second SHALL exit 3 and name the `depguard`
  finding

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

### Requirement: One guard serves every project

qsm-stack SHALL build one guard binary, `qsm-stack-guard`, from its one rule file with the profile
`strict-deny`, and install it beside `qsm-stack`. A project of any language SHALL use that binary;
`init` SHALL write no rule file and no guard build into a project. A command the guard can read and
that bypasses no gate SHALL pass.

#### Scenario: A Go project is guarded without a JavaScript toolchain

- **WHEN** `init apply` sets up a Go project with a harness chosen
- **THEN** the project SHALL hold no `guard/rules.ts`, no `package.json` and no `node_modules`, and
  what `init` prints SHALL name `qsm-stack-guard` to register

#### Scenario: The Go commands of a project pass the guard

- **WHEN** the guard receives `go test -run X -fuzz FuzzY -fuzztime 20000x ./...` or
  `go tool -modfile=tools/go.mod apidiff -h`
- **THEN** it SHALL allow it

### Requirement: A file init seeds is the project's after the first run

A file `init` writes for a new project to start from (the kit, the example code and its tests, the
binary's entry, `qsm.json`, the README) SHALL be written only when it is absent. Once it exists,
whatever its content, a later `init` SHALL keep it and SHALL ask no question about it. A setup
command whose file exists SHALL not run again, and the setup SHALL count as done only once its
last command succeeded.

#### Scenario: A changed answer does not touch the person's code

- **WHEN** the person edited the example library file and runs `init apply` again with only
  `git-hooks` changed
- **THEN** it SHALL exit 0, ask nothing about the file, and leave its bytes as they were

#### Scenario: A setup cut short is finished by the next run

- **WHEN** a setup command failed, so the setup marker was not written, and `init apply` runs again
- **THEN** the commands whose file exists SHALL not run, the rest SHALL run, and the marker SHALL
  be written after the last one succeeded

### Requirement: Each caller reads the outcome by one written table

The six outcomes are the one set of codes. Each caller that turns an outcome into a decision of
its own SHALL do it by this table, and by no other rule:

| outcome | exit | git hook | session stop rule of the guard |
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

### Requirement: Init is three pure steps behind two doors, and asks no question about a hook

`init` SHALL be three steps. `questions(repo, answers)` returns every open question, each with an
id, a kind (`one` or `many`), its options with a reason each and the recommended one, and is asked
again until it returns none. `plan(answers)` returns the actions, and `apply(plan)` runs them with
one result each. The agent door is `init questions --json` and `init apply --answers <file>`.

#### Scenario: A second run changes nothing

- **WHEN** `init apply` runs twice with the same answers
- **THEN** the second run SHALL exit 0 and report every action as `unchanged` or `kept`: nothing
  is created, replaced or merged

### Requirement: Init asks about every choice

`init` SHALL ask about every choice: the directory's use, the languages, the profile, what a
language's code runs on, the gates, the harnesses, whether the git hooks are written into the
project, and what happens to each file it would write that
exists with other content: `keep`, `replace`, or `merge` where the file has a defined merge.

#### Scenario: An existing file is a question

- **WHEN** the directory holds a `package.json` that differs from the one `init` would write
- **THEN** `init questions` SHALL hold a question `file:package.json` with the options `keep`,
  `replace` and `merge`

### Requirement: An existing repository gets no kit

In an existing repository `init` SHALL write only what its answers chose: the configs of the
languages picked for checking, the gate selection, and, when chosen, the git hooks and the harness
wiring. A language picked for checking SHALL never bring a kit or a project file.

#### Scenario: Checking TypeScript in a Go repository writes no kit

- **WHEN** `init apply` runs with `use` `existing` and the languages `go` and `ts` in a repository
  that holds a `go.mod` and `.ts` files
- **THEN** no file under `lib/` and no `src/cli.ts`, `package.json` or `qsm.json` SHALL be created

### Requirement: Init writes a file only where no other kind of entry stands

Where `init` would write a file and a directory, a symlink or any entry that is no regular file
stands, or a symlink or a file stands at a directory above it, `init questions` and `init apply`
SHALL end `usage` naming the path, before anything is written.

#### Scenario: A symlinked directory above a written path stops init

- **WHEN** `.qsm-stack` is a symlink to another project's directory and `init apply` would write
  `.qsm-stack/gates.json`
- **THEN** it SHALL exit 2, name `.qsm-stack`, and write nothing in either project

#### Scenario: A symlink at a written path stops init

- **WHEN** `cmd/tool/main.go` is a symlink and `init apply` would write that path
- **THEN** it SHALL exit 2, name `cmd/tool/main.go`, and write nothing, the symlink's target
  included

### Requirement: An answer init cannot use is usage

A missing answer SHALL be a `usage` outcome naming the question ids and SHALL never be a default. An
answer outside its question's options is `usage` too, and so is an id no question has, once no
question is open. The message of a wrong answer SHALL name the shape its question's kind takes:
one string for `one` and `text`, a list for `many`.

#### Scenario: A missing answer is named, not defaulted

- **WHEN** `init apply --answers a.json` runs and `a.json` lacks the answer `profile`
- **THEN** it SHALL exit 2, the message SHALL hold `profile`, and no file SHALL have changed

#### Scenario: A wrong shape is named

- **WHEN** `init apply` runs with `use` answered `["new"]`
- **THEN** it SHALL exit 2 and the message SHALL hold `use: must be one string, one of new,
  existing`

### Requirement: The git hooks are files of the project

With `git-hooks` `install`, `init` SHALL write `.githooks/pre-commit` and `.githooks/pre-push` into
the project, executable and written once, and SHALL set `core.hooksPath` to `.githooks`. It SHALL
remove, naming each, the hooks an earlier qsm-stack wrote into git's own hooks directory. It SHALL
refuse, naming each and leaving it as it was, while that directory holds a hook qsm-stack did not
write or `core.hooksPath` points elsewhere.

#### Scenario: The committed hook gates the commit

- **WHEN** `init apply` sets up a new project with `git-hooks` `install` and a commit then stages a
  change with a new finding
- **THEN** `.githooks/pre-commit` SHALL be executable, `git config core.hooksPath` SHALL say
  `.githooks`, and `git commit` SHALL exit 1

#### Scenario: A hook git already runs is named and kept

- **WHEN** `.git/hooks/pre-commit` holds a hook of the project's own and `init apply` runs with
  `git-hooks` `install`
- **THEN** the `git-hooks` action SHALL fail naming `.git/hooks/pre-commit`, the hook's bytes SHALL
  stay, and `core.hooksPath` SHALL stay unset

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
