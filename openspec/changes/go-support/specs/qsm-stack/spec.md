# qsm-stack: Go support

## ADDED Requirements

### Requirement: Go is a language of the registry

The registry SHALL hold the language `go`, detected by `.go` files, with the checkers `gofmt`,
`golangci-lint`, `go-build`, `go-test` and `govulncheck`. Each is compared like every other
checker: the staged tree may hold no more findings than its reference, in total, per file, and per
finding. A Go checker whose binary is absent ends `check` as `missing`.

#### Scenario: A new lint finding in a Go file is worse

- **WHEN** a staged change adds an unused variable to a `.go` file
- **THEN** `check` SHALL exit 3 and name `golangci-lint` or `go-build`, the file and the line

#### Scenario: An unformatted Go file is worse

- **WHEN** a staged `.go` file is not in `gofmt`'s format and its reference was
- **THEN** `check` SHALL exit 3 and name `gofmt` and the file

#### Scenario: A missing Go checker is named

- **WHEN** `golangci-lint` is not on `PATH` in a repository whose languages hold `go`
- **THEN** `doctor --json` SHALL exit 4, and `data.checks` SHALL hold the row
  `{"check":"golangci-lint","present":false,…}` with its install line

### Requirement: Each Go checker has its point and needs a module

`gofmt` SHALL run at every point, `golangci-lint` and `go-build` at a commit and a push, `go-test`
and `govulncheck` at a push. The Go checkers SHALL run only in a repository with a `go.mod` at its
root; without one each is reported as skipped with that reason.

#### Scenario: Go files without a module are skipped, with the reason

- **WHEN** a staged change holds a `.go` file in a repository with no `go.mod` at its root
- **THEN** `check` SHALL report each Go checker as not run because there is no `go.mod`, and SHALL
  not end `worse` or `missing` because of them

#### Scenario: A repository with Go and TypeScript runs both sets

- **WHEN** a repository's languages hold `go` and `ts`, and a staged change touches one `.go` and
  one `.ts` file
- **THEN** `check` SHALL run the Go checkers on the Go file and the TypeScript checkers on the
  TypeScript file, and a finding in either SHALL make it `worse`

### Requirement: The manifest names how the tool is built

A tool's `qsm.json` SHALL name, as `qsm.build`, the command that builds its binary (`run`) and the
path that command writes (`out`), relative to the tool's root. The contract checker SHALL build a
tool by that command and probe that path, whatever language the tool is written in. A `qsm.json`
without `qsm.build` SHALL be refused with the path `qsm.build`.

#### Scenario: A Go tool is probed like a TypeScript one

- **WHEN** the contract checker runs in a Go tool whose `qsm.build.run` is
  `go build -o dist/tool ./cmd/tool`
- **THEN** it SHALL build the binary by that command and run the same probes of contracts 1, 2, 3,
  5, 6, 7 and 9 against `dist/tool`

### Requirement: Init creates a Go project that keeps the contracts

For a new project whose languages hold `go`, `init apply` SHALL write: a `go.mod`; the Go kit under
`internal/kit/`, which the project owns from then on; a `qsm.json` with one binary, the verb
`doctor` and `qsm.build`; `cmd/<name>/main.go`; a test that runs the built binary; the Go
profile's configs; and the gate selection. The created project SHALL build with `go build`, its
tests SHALL pass, and `qsm-stack check` SHALL pass on its first commit.

#### Scenario: A new Go CLI project passes

- **WHEN** `init apply` creates a Go project in an empty directory, and it is built and committed
- **THEN** `qsm-stack check` SHALL exit 0 there, and its binary SHALL answer `nope --json` with one
  envelope of code `usage` and exit 2

#### Scenario: A Go binary's result survives a full pipe

- **WHEN** the created project's binary runs `nope --json` with a stdout pipe that is already full
- **THEN** the reader SHALL still get the one envelope

### Requirement: Init asks for the module path and leaves existing Go sources alone

For a new project `init` SHALL ask for the Go module path as a question of kind `text`, with the
directory's name as the recommended answer; a missing answer is `usage`, as for every question. An
existing Go repository gets the profile's configs and the gate selection, and none of its Go files
is written.

#### Scenario: The module path is asked

- **WHEN** `init questions` runs for a new project whose languages hold `go`
- **THEN** it SHALL hold a question `module:go` of kind `text` whose recommended answer is the
  directory's name

#### Scenario: An existing Go repository keeps its sources

- **WHEN** `init apply` runs with `use` `existing` in a repository that holds `.go` files
- **THEN** no `.go` file and no `go.mod` SHALL be created, replaced or merged

### Requirement: One guard serves every project

qsm-stack SHALL build one guard binary from its one rule file and install it beside `qsm-stack`.
A project of any language SHALL use that binary; `init` SHALL write no rule file and no guard build
into a project. The guard's rules protect qsm-stack's gates and SHALL be the same in every project.

#### Scenario: A Go project is guarded without a JavaScript toolchain

- **WHEN** `init apply` sets up a Go project with a harness chosen
- **THEN** the project SHALL hold no `guard/rules.ts`, no `package.json` and no `node_modules`, and
  what `init` prints SHALL name the guard binary to register

### Requirement: A project is one or more kinds, and a kind decides what is written and checked

`init` SHALL ask what the project builds, as the question `kinds` of kind `many`. For Go the kinds
are `cli` and `library`; a language MAY offer others. Each kind is one entry of one table: its label
and reason, the files `init` writes for it, the contracts that apply to it, and the gates it adds. A
`cli` gets `qsm.json`, the verb `doctor`, the kit and the contract checker. A `library` gets none of
those and gets the gates of its exported surface. A project of both kinds gets both.

#### Scenario: A library gets no binary contract

- **WHEN** `init apply` sets up a Go project whose `kinds` answer is `library` alone
- **THEN** no `qsm.json`, no `cmd/` and no kit SHALL be written, and the `contract` checker SHALL
  not be selected there

#### Scenario: A library's exported surface cannot change unseen

- **WHEN** a staged change removes or changes the signature of an exported name of a `library`
- **THEN** `check` SHALL exit 3 and name the checker `go-api` and the name that changed

#### Scenario: A library imports only what it is allowed to

- **WHEN** a staged change makes a package of a `library` import, in a source or a test file, a
  module that the gate selection does not list as allowed
- **THEN** `check` SHALL exit 3 and name the checker `go-imports`, the package and the import

### Requirement: In a Go module each kind judges its own part

In a Go module the library SHALL be every package outside `cmd/`, and each directory under `cmd/`
SHALL be one binary. `go-api` and `go-imports` judge the library only, and the contract checker
judges each binary. The library SHALL never import a package under `cmd/`.

#### Scenario: A project of both kinds is checked on both halves

- **WHEN** a Go module is recorded with the kinds `cli` and `library`
- **THEN** every package outside `cmd/` SHALL be judged as the library (`go-api`, `go-imports`),
  and each binary under `cmd/` SHALL be judged by the contract checker

#### Scenario: A module the allowed one needs is not a finding

- **WHEN** an allowed module itself requires another module
- **THEN** `go-imports` SHALL report no finding for it: it judges what the library's own files
  import directly, and a module is allowed as a whole, with every package in it

### Requirement: The Go kit stays out of a library's dependencies

The Go kit SHALL import the standard library only, and `init` SHALL write it under
`cmd/<name>/internal/kit/`, so that no package of a `library` in the same module can import it. A
tool that asks nothing gets no TUI part. A kit of a tool that starts no process SHALL do no
cleanup work at start.

#### Scenario: The kit adds no module

- **WHEN** `init apply` creates a Go project of the kinds `cli` and `library`
- **THEN** its `go.mod` SHALL require no module, and `go list -deps` of the library package SHALL
  hold no package under `cmd/`

### Requirement: The Go gates run on the toolchain the module names

Every Go checker SHALL run with `GOTOOLCHAIN=local`, so no gate downloads or runs another
toolchain. A `go.mod` that asks for a newer Go than the one on `PATH` ends `check` as `missing`,
with the version it asks for. The Go gates also hold: `go mod tidy -diff` and `go mod verify`
(checker `go-mod`), tests with the race detector, and a build with `CGO_ENABLED=0`.

#### Scenario: An older Go is missing, not a download

- **WHEN** `go.mod` says `go 1.99.0` and the `go` on `PATH` is older
- **THEN** `check` SHALL exit 4 and name the version `go.mod` asks for, and SHALL start no download

#### Scenario: A stale go.mod is worse

- **WHEN** a staged change imports a module that `go.mod` does not require
- **THEN** `check` SHALL exit 3 and name `go-mod`

### Requirement: Known vulnerabilities fail a push, whoever brought them

`govulncheck` SHALL run at a push only and SHALL not be compared with a reference: any
vulnerability whose code the project calls ends the push `worse`, also when the pushed change did
not bring it. Without a network it SHALL be a warning and SHALL not block.

#### Scenario: A called vulnerability stops a push of an unrelated change

- **WHEN** a dependency of the project has a known vulnerability in code the project calls, and a
  push changes only a comment
- **THEN** `hook pre-push` SHALL end `worse` and name the vulnerability

#### Scenario: Offline is a warning

- **WHEN** `govulncheck` cannot reach its database
- **THEN** the push SHALL not be blocked by it, and a warning SHALL say it was not measured

### Requirement: A verb that reads stdin is declared and fuzzed there

A verb's declaration in `qsm.json` MAY say `stdin: true`, with a directory of seed inputs. The
contract checker SHALL then fuzz that verb by its stdin too: the seeds, and seeded random bytes.
Every such call SHALL end in one of the six exits and print one valid envelope under `--json`.

#### Scenario: Bytes on stdin never crash the tool

- **WHEN** a verb declared `stdin: true` gets random bytes on stdin with `--json`
- **THEN** it SHALL print one valid envelope and exit with that envelope's exit

### Requirement: Init never touches a repository's own Go files

In an existing repository `init` SHALL read the module path and the Go version from `go.mod` and
SHALL not ask for them. It SHALL never write `go.mod`, `go.sum`, a `.go` file, anything under
`testdata/`, or a file it has no question for; it SHALL run no formatter, use no network and make
no commit.

#### Scenario: A second init on a Go repository changes nothing

- **WHEN** `init apply` runs twice with the same answers in an existing Go repository
- **THEN** the second run SHALL report no action as created, replaced or merged, and `git status`
  SHALL show no change to a tracked file the first run did not name

## MODIFIED Requirements

### Requirement: Contract 10, one TUI look across every tool

Every TUI of a tool SHALL be built on the one TUI kit `init` injects for the tool's language: for
TypeScript the library `@clack/core` at exactly `1.6.0`, for Go one library at one exact version,
named in the Go kit. The kit is named by what it exports, wherever a tool keeps the file: the
palette as the named roles `title`, `accent`, `good`, `warn`, `danger` and `muted`, used through
`paint`, never a colour a tool picks itself; the key map (`↑`/`↓` or `j`/`k` move, space ticks,
enter confirms, escape cancels, and where a list is shown `q` cancels and `?` shows the help); the
one way to show a question, `ask`: the prompt, each option with its reason under it, the
recommended option marked, the key map under them; `askText` for one line of text, where every
letter is text; and `withScriptedKeys`, which feeds any prompt its keys without a terminal. The
two kits SHALL draw the same frame for the same question. Two painted bodies SHALL never touch: a
badge keeps a gap from the label it follows. With `--frames` a TUI SHALL read its keys from stdin
and print each frame as plain text, so a frame can be captured and compared.

#### Scenario: A frame is captured

- **WHEN** the `init` TUI runs with `--frames` and scripted keys on stdin
- **THEN** it SHALL print each frame, and each question frame SHALL show every option, mark the
  recommended one, and show the key map

#### Scenario: A letter is text where text is typed

- **WHEN** a text prompt of the kit receives the keys `q`, `u`, `e`, `r`, `y`, enter
- **THEN** it SHALL answer `query` and SHALL not cancel

#### Scenario: The Go kit draws the frame the TypeScript kit draws

- **WHEN** the same question, with the same options and recommended option, is drawn by the Go kit
  and by the TypeScript kit as plain text
- **THEN** the two frames SHALL be equal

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
- **THEN** the manifest SHALL be accepted and the contract checker SHALL report nothing for
  contract 8
