# qsm-stack: Go support

## ADDED Requirements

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
path that command writes (`out`), relative to the tool's root. The contract checker SHALL build a
tool by that command and probe that path, whatever language the tool is written in. A `qsm.json`
without `qsm.build` SHALL be refused with the path `qsm.build`.

#### Scenario: A Go tool is probed like a TypeScript one

- **WHEN** the contract checker runs in a Go tool whose `qsm.build.run` is
  `go build -o dist/tool ./cmd/tool`
- **THEN** it SHALL build the binary by that command and run the same probes of contracts 1, 2, 3,
  5, 6, 7 and 9 against `dist/tool`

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
finish with `go mod tidy`. The kind `cli` gets `cmd/<name>/` with the Go kit and a `qsm.json`; the
kind `library` gets a package at the module root. The project SHALL build, and `qsm-stack check` SHALL pass on its first commit.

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

When the reference tree, read from git, lacks a checker's own config (`ownConfig`, such as
`.golangci.json`) or a file the tool cannot run without (`appliesWhen` with `startsWithout`, such as
`qsm.json` for `contract` or `go.mod`), `check` SHALL treat that checker as having no reference: it says the shipped side's
counts and finds nothing worse, as for a tree with no commit. Whether the judged side has a
checker's config SHALL be read from that side's tree, never from the checkout on disk.

#### Scenario: init's config and new code in one commit

- **WHEN** `HEAD` holds Go code and no `.golangci.json`, and the staged tree adds the config `init`
  wrote together with a new Go file
- **THEN** `check` SHALL exit 0 and name `golangci-lint: 0 -> <count>`, and after that commit a new
  finding SHALL be worse

#### Scenario: The commit that adds qsm.json

- **WHEN** `HEAD` holds a Go CLI under `cmd/` and no `qsm.json`, and the staged tree adds `qsm.json`
- **THEN** `check` SHALL exit 0 and name `contract: 0 -> <count>`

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

## MODIFIED Requirements

### Requirement: Contract 2, six outcomes, one exit code each, one JSON shape

Every run of the binary SHALL end in one of six outcomes, and each outcome has one exit code:

| code | exit |
| --- | --- |
| `ok` | 0 |
| `failed` | 1 |
| `usage` | 2 |
| `worse` | 3 |
| `missing` | 4 |
| `blocked` | 5 |

A run a signal ended keeps the signal's exit, 128 to 255. With `--json` the binary SHALL print
exactly one line on stdout, a JSON object with exactly these keys: `code` (one of the six), `exit`
(the process exit), `reason` (the code's fixed line), `message` (string), `warnings` (list of
strings), `data` (any value or null). This holds for every call, a request for help included.
Without `--json`, a non-ok outcome SHALL print nothing on stdout and, on stderr, `<code>: <message>`
for a message of one line; a message of several lines is printed whole, followed by the line
`<code>: <reason>`.

#### Scenario: The envelope of a wrong call

- **WHEN** the binary runs `nope --json`
- **THEN** stdout SHALL be one line that parses to
  `{"code":"usage","exit":2,"reason":…,"message":…,"warnings":[],"data":{"next":"run <bin> --help"}}`
  and the process
  SHALL exit 2

#### Scenario: The exit follows the code

- **WHEN** any run prints an envelope
- **THEN** the process exit SHALL equal the envelope's `exit`, and `exit` SHALL be the table's
  value for `code`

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


### Requirement: Init creates a project that keeps the contracts

For a new project `init apply` SHALL write: the shared lib files, which the project owns from then
on; the TUI kit; a `qsm.json` with one binary, the verb `doctor` and `qsm.build`; the configs of the
chosen languages and profile; the repository's gate selection; and, when chosen, the git hooks and
the harness wiring. Harness wiring SHALL live in one named file per harness, SHALL name the
installed `qsm-stack-guard`, and SHALL be written only for a chosen harness: `opencode.json` for
OpenCode, `.pi/extensions/hook-kit.ts` for Pi. What a harness leaves to the person is said once in
what `init apply` prints. The created project SHALL build, and `qsm-stack check` SHALL pass on its
first commit and on an unchanged tree after it.

#### Scenario: A new TypeScript CLI project passes

- **WHEN** `init apply` creates a TypeScript project in an empty directory, and it is built and
  committed
- **THEN** `qsm-stack check` SHALL exit 0 there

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
