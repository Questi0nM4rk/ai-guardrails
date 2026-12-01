# Design: qsm-stack for Go

## Where things go

| Piece | Place | Note |
| --- | --- | --- |
| The stack table | `src/init/stacks.ts` | one entry per language `init` can create a project in |
| Go's entry | `src/init/stack-go.ts` | kinds, offers, files, setup commands |
| TypeScript's entry | `src/init/project.ts` | today's files, as a stack with the kind `cli` |
| Language `go` and its checkers | `src/engine/registry.ts` | beside the others |
| Parsers | `src/engine/findings.ts` | `golangci-lint` JSON, `go build` lines, `go test -json`, `go mod tidy -diff`, `govulncheck -json` |
| Go profile | `profiles/<profile>/go/.golangci.json` | embedded by the build like the others |
| Go kit | `kit/go/` | Go source, embedded by a generator, written under `cmd/<name>/internal/kit/` |
| Building a tool for the probe | `src/engine/probe.ts` | by `qsm.build` in `qsm.json` |

## A stack is one table entry

```ts
interface Stack {
  readonly language: Language;
  readonly kinds: readonly Choice[];      // what the project builds
  readonly offers: readonly Offer[];      // what the person may add
  readonly files: (project: Project) => WantedFile[];
  readonly setup: (project: Project) => Command[];  // after the files, a new project only
}
interface Offer extends Choice {
  readonly kinds: readonly string[];      // the kinds it applies to
  readonly recommended: boolean;
}
interface Project {                       // what the answers say about the new project
  readonly name: string; readonly module: string;
  readonly kinds: readonly string[]; readonly offers: readonly string[];
}
```

`files` reads the chosen kinds and offers and returns every file; `setup` returns the commands that
finish the project (a module file, dependencies, tools). A new language is one entry. A new kind
or offer is a few lines in its stack and touches nothing else. `init` asks `kinds:<lang>` and
`offers:<lang>` only for a new project, and only for the one language it creates the project in.

The plan gains one action kind, `run`: a command with its directory, run after the files, in
order. A failed command stops the rest and is reported with its stderr.

## The Go project

| Path | Kind | Holds |
| --- | --- | --- |
| `go.mod` | all | written by `go mod init <module>`, so the Go line is the local toolchain's |
| `tools/go.mod` | all | the tools, by `go get -tool -modfile=tools/go.mod`; run as `go tool -modfile=tools/go.mod <tool>` |
| `*.go` at the root | library | the package, named after the last word of the module path |
| `internal/` | library | left to the project |
| `cmd/<name>/main.go` | cli | the binary |
| `cmd/<name>/main_test.go` | cli | calls the verbs through `kit.Run` and reads the one envelope; the contract checker runs the built binary |
| `cmd/<name>/internal/kit/` | cli | the kit; Go's `internal` rule keeps the library from importing it |
| `qsm.json` | cli | the binary, `doctor`, `qsm.build` |
| `.golangci.json` | all | the profile's, and the rules of the chosen rule offers (`imports`, `pure`); a kind writes none |
| `.gitignore`, `.gitattributes` | all | `dist/`, `go.work`, `go.work.sum`; `testdata/** -text` |
| `README.md` | all | one line per chosen offer under `## Develop`: the command that runs it |

The tools live in `tools/go.mod` and never in the main `go.mod`, so nothing of them lands in the
`go.sum` of a module that imports the library. Measured: `go get -tool -modfile=tools/go.mod` and
`go tool -modfile=tools/go.mod benchstat` work on Go 1.27.4 and leave `go.mod` untouched.

A choice made at `init` is changed later by hand, as any Go project is changed: `go get` a module,
add its line to the `depguard` rule. `init` is not run again for it.

## Go offers

| Offer | Kinds | Sets up | Recommended |
| --- | --- | --- | --- |
| `fuzz` | all | a native fuzz target over the library's function, or over the kit's argument parser | yes |
| `go-cmp` | all | `github.com/google/go-cmp`, a test that diffs two values | yes |
| `testify` | all | `github.com/stretchr/testify`, a test with `require` | no |
| `rapid` | all | `pgregory.net/rapid`, a property test | no |
| `bench` | all | a benchmark and the tool `benchstat` | no |
| `gremlins` | all | the tool `gremlins` (mutation testing; v0.5.1, from 2024) | no |
| `apidiff` | library | the tool `apidiff`, and the command that compares with the last tag | yes |
| `imports` | library | `depguard`: the library's code imports the standard library and the module, its tests also the test modules | no |
| `pure` | library | `depguard` denies `os`, `os/exec`, `net`, `syscall`, `unsafe`, `plugin`, `math/rand` in the library's non-test files | no |
| `bubbletea` | cli | `charm.land/bubbletea/v2`, a model in `cmd/<name>/tui.go` and a test that drives it without a terminal | no |
| `goreleaser` | cli | `.goreleaser.yaml` for one static binary; the version comes from `debug.ReadBuildInfo`, never from `-ldflags` | no |

Each module offer writes one file that uses its module, because `go mod tidy` removes a module
nothing imports.

## The depguard rules of a library

qsm-stack copies a setup and lets it go: a kind writes no rule, and an import rule exists only
because the person chose its offer. The kit has no rule: it is the project's code, and the contract
checker judges the built binary from outside. Measured with `golangci-lint` 2.15.0:

- `imports`: the library's non-test files may import the standard library and the module itself;
  its test files add the chosen test modules, and in an existing repository the modules its
  `go.mod` requires when `init` runs. `cmd/` has no rule.
- `pure`: the library's non-test files may not import `os`, `os/exec`, `net`, `syscall`, `unsafe`,
  `plugin` or `math/rand`, nor call `time.Now`, `time.Since`, `time.Until` or `panic`. Without
  `imports` its rule is `lax`: only the deny list holds.

A module nested in another required one is left out of the allow list: the parent's prefix covers
it, and with both, depguard missed the parent's own packages. Three limits are depguard's and stay:
its globs match absolute paths, so `**/cmd/**` also skips a nested `internal/cmd`; a prefix cannot
tell a module's packages from a new major version (`<path>/v2`) of it; and a raw-string import keeps
its backticks.

Both Go profiles exclude `gosec` G304 under `cmd/` (a CLI reads the file its caller names) and G204
in `_test.go` (a test runs the built binary). The strict profile's `forbidigo` names where output
goes instead of `fmt.Println`.

## The Go kit

`kit.Run(bin, verbs, argv, stdin, stdout, stderr)` hands each verb a `Call` with `Stdin`. A flag
that `Repeats`, as `qsm.json`'s `repeatable`, collects every value in `Call.Lists`; any other flag
given twice is `usage`. The kit uses the standard library only: a flag parser such as `pflag` was
not needed for these two.

## The checkers

| Checker | Runs | Counts | Point |
| --- | --- | --- | --- |
| `golangci-lint` | `golangci-lint run --output.json.path=stdout ./...` | issues, by linter, file and text | commit, push |
| `go-build` | `go build ./...` with `CGO_ENABLED=0` | compile errors, by file | commit, push |
| `go-test` | `go test -race -json ./...` | failed tests, by package and test | push |
| `go-mod` | `go mod tidy -diff` | each line the diff adds or removes | commit, push |
| `govulncheck` | `govulncheck -json ./...` | vulnerabilities whose code is called | push, absolute |

Every one runs with `GOTOOLCHAIN=local`; the answer `go.mod requires go >= X` is `missing` with X.
The formatters (`gofmt` or `gofumpt`, and `goimports`) run inside `golangci-lint`, and
`golangci-lint fmt` on the staged `.go` files is the safe fix before a commit. Fuzz targets run as
plain tests over their seed corpus. `govulncheck` is compared with nothing: any called
vulnerability is worse. When it cannot reach its database its result is a warning, never a block.

## The build of a tool is named in `qsm.json`

The probe reads `qsm.build`: the command that builds the binary, and the path it writes. The
TypeScript template declares it too, so the probe has one path and reads no `package.json`.

```json
{ "qsm": { "bin": { "tool": "cmd/tool" }, "build": { "run": "go build -o dist/tool ./cmd/tool", "out": "dist/tool" } } }
```

## The Go kit

Standard library only, one package `kit`: the six outcomes and the envelope, an error with a code
and a next step, and `Run`, which parses the arguments by the verbs the binary declares and writes
one result. The verbs are declared in Go beside `qsm.json`; the contract checker probes the built
binary against `qsm.json`, so a drift between the two is a finding. `Run` returns the exit code
after every write returned; Go's writes to stdout block, so the dropped-line defect of the Bun kit
cannot happen.

## The guard

`dist/qsm-stack-guard` is built once from `guard/rules.ts` with `strict-deny` and installed beside
`qsm-stack`. `init` writes no rule file and no guard build into a project; a harness registration
names `qsm-stack-guard`. Its rules deny only the bypasses of the gates (`--no-verify`,
`core.hooksPath`, `QSM_STACK_ALLOW`) and a command it cannot read; `go test`, `go build`,
`go tool`, `golangci-lint` and the like pass.

## What is asked

For a new project: the language it is written in (exactly one stack language among the chosen
ones), `module:go` (kind `text`, the directory's name recommended), `kinds:go` and `offers:go`
(kind `many`). An existing repository gets the profile's configs and the gate selection; `init`
reads its `go.mod`, asks `kinds:go` when the file names a module (recommended from its files: a
root `.go` file is `library`, one under `cmd/` is `cli`), offers `pure`, the one offer that writes
only rules, writes those import rules, and writes no Go file.

## Failure behaviour

- `go`, `golangci-lint` or `govulncheck` absent: `check` ends `missing`, `doctor` names the
  install line.
- No `go.mod` at the root: each Go checker is skipped with that reason.
- A setup command fails (no network for `go get`): `init apply` reports that action `failed` with
  its stderr and runs no later command.
- The probe's build fails: the probe fails, and `check` ends `blocked`.

## The proof

`scripts/prove.ts` gains a Go run: `init` creates a Go project of both kinds with the recommended
offers, it builds, its binary answers the contract probes, `check` passes, a new lint finding is
`worse`, a library importing `os` under `pure` is `worse`, `doctor` names a missing checker. A
second run copies shell-ast's `processor/` into a temp directory, sets it up as an existing
project, and runs `check` on it.
