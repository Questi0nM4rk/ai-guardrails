# Design: qsm-stack for Go

## Where things go

| Piece | Place | Note |
| --- | --- | --- |
| Language `go` and its checkers | `src/engine/registry.ts` | five entries, beside the TypeScript ones |
| Parsers of their output | `src/engine/findings.ts` | `golangci-lint` JSON, `govulncheck` JSON, `go build` and `go test -json` lines |
| Fixer | `src/engine/fixers.ts` | `gofmt -w` on staged `.go` files |
| Go profile | `profiles/<profile>/go/` | `.golangci.yml`; embedded by the build like the others |
| Go kit | `kit/go/` | Go source files, embedded into the binary, written into a project by `init` |
| New Go project | `src/init/project-go.ts` | `go.mod`, `cmd/<name>/main.go`, `qsm.json`, a test |
| Building a tool for the probe | `src/engine/probe.ts` | the build command and the binary path come from `qsm.json`, not from `package.json` |

## The checkers

| Checker | Runs | Counts | Point |
| --- | --- | --- | --- |
| `gofmt` | `gofmt -l <files>` | files whose format differs, one per file | every point |
| `golangci-lint` | `golangci-lint run --output.json.path=stdout` | issues, by linter and file | commit, push |
| `go-build` | `go build ./...` | compile errors, by file | commit, push |
| `go-test` | `go test -json ./...` | failed tests, by package and test | push |
| `govulncheck` | `govulncheck -json ./...` | vulnerabilities whose code is called | push |

`golangci-lint` already runs `go vet` and `staticcheck`, so neither is a checker of its own. Fuzz
targets run as ordinary tests over their seed corpus; qsm-stack fuzzes nothing for a time budget.
`govulncheck` needs the network, so its result is not stored.

## The build of a tool is named in `qsm.json`

Today the probe reads `package.json` for the build script and the binary. A Go tool has none. The
manifest gains `qsm.build`: the command that builds the binary, and the path it writes. The
TypeScript project template declares it too, so the probe has one path for every language and
`package.json` is no longer read.

```json
{ "qsm": { "bin": { "tool": "cmd/tool" }, "build": { "run": "go build -o dist/tool ./cmd/tool", "out": "dist/tool" } } }
```

## The Go kit

One package per job, the same split as `lib/`: `outcome` (the six codes, the envelope, text and
JSON rendering), `qsmerr` (an error with a code and a next step), `cli` (the argument parser driven
by `qsm.json`, `Run`), `manifest`, `paths` (XDG), `reap` (owner mark, cleanup), `tui`. A project
gets them under `internal/kit/`, owns them, and may change them; the contract checker judges the
binary, never the files.

Result and report lines are written before the process exits: `Run` returns the exit code after
every write has returned, and `main` calls `os.Exit` with it. Go's `os.Stdout.Write` is a blocking
call, so the defect class that hit the TypeScript kit does not exist here; one pipe test proves it.

## The guard

`dist/qsm-stack-guard` is built once, from `guard/rules.ts`, and installed beside `qsm-stack`. A
project of any language registers that binary in its harness. `init` writes no rule file into a
project any more: the TypeScript project loses its own `guard/rules.ts` and `build:guard` script,
because the rules were the same in every project. A language's own rules come later, through
hook-kit.

## What is asked

`init` gains one question kind, `text`, for the Go module path (recommended: the directory's name).
`languages` gains `go`. Everything else is the questions `init` already asks.

## Failure behaviour

- `go`, `golangci-lint` or `govulncheck` absent: `check` ends `missing`, `doctor` names the install
  line.
- A Go repository without `go.mod` at its root: the Go checkers are skipped with that reason, as a
  checker with an unmet condition is today.
- A build that fails in the probe: the probe fails (`failed`), the checker is not measured, and
  `check` ends `blocked`.

## The proof

`scripts/prove.ts` gains a Go run beside the TypeScript one: `init` creates a Go CLI, it builds,
its binary answers the contract probes, `check` passes, a worse change is `worse`, `doctor` names a
missing checker. A second run copies shell-ast's `processor/` package into a temp directory,
converts it with `init` as an existing project, and runs `check` on it.

## Revision after the first user's feedback

shell-ast read the plan as its first user. What changed, and why:

| Change | Why |
| --- | --- |
| A project has kinds (`cli`, `library` for Go) | shell-ast is a package first; every contract judged a binary and nothing guarded an exported API |
| The kit is standard library only, under `cmd/<name>/internal/kit/` | anything else lands in the `go.sum` of every consumer of the library |
| `go-api` and `go-imports` checkers for a library | an exported name or an import must not change unseen |
| `GOTOOLCHAIN=local` for every Go gate | `doctor` starts no process, so a version mismatch must surface as `missing` at the first gate, never as a download |
| `go-mod` (`go mod tidy -diff`, `go mod verify`), `-race`, `CGO_ENABLED=0` | the commonest broken Go commit, concurrent callers, one static file |
| `govulncheck` is absolute and runs at a push only | compared against a reference it could never fail; offline it is a warning |
| A verb may declare `stdin: true` and is fuzzed there | a parser's input is stdin, and fuzzing flags proves nothing about it |
| `init` reads `go.mod` and writes no Go file | recorded test bytes and the module files are the project's |
| `qsm.guard` is optional | a tool that restricts no command has no rule file |

Not taken: a stable error code in the shared envelope. The owner decided each tool manages its own
errors; a tool that needs a machine code puts it in its own `data`.

## Kinds, kept simple

One table per language, one entry per kind. An entry is data and three functions, nothing else:

```ts
interface Kind {
  readonly id: string;            // "cli", "library"
  readonly label: string;
  readonly reason: string;        // shown under the option
  readonly files: (project: Project) => WantedFile[];
  readonly gates: readonly string[];   // checker names this kind adds
}
```

`init` asks `kinds` (many) with the entries of the chosen language as options, writes the union of
their files, and records the kinds in the gate selection. A checker that belongs to a kind is
selected only where that kind is recorded. A new kind (a service, an SDK, a DLL) is one new entry
and touches nothing else. TypeScript gets the same table with the one kind it has today, `cli`.

## Kinds have a scope inside one module

A Go module that is a library with one small command is the commonest shape, so both kinds live in
one project and each judges its own part. The library is every package outside `cmd/`; a binary is
one directory under `cmd/`. `go-api` and `go-imports` read only the library's packages. `go-imports`
judges the direct imports of the library's own files, test files included, against the standard
library and the allowed modules of the gate selection; a module is allowed whole. What an allowed
module needs itself is not a finding. The kit under `cmd/<name>/internal/kit/` is outside the
library, so it may import what the library may not, and Go's `internal` rule already keeps the
library from importing it.
