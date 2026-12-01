# qsm-stack for Go

## Why

shell-ast is being rewritten in Go, and it is the first Go project of this ecosystem. qsm-stack is
proven on TypeScript and Bun repositories only, so the rewrite cannot start under the stack. The
owner decided that Go becomes the first full end-to-end of qsm-stack: a new Go project is created,
set up and checked by it, and what that teaches is carried to TypeScript afterwards.

The owner also said what qsm-stack is: it sets up the stack of one project. It offers the kinds of
thing a project builds, the libraries, the test libraries, the tools and the layout; the person or
the agent picks; `init` sets it all up. qsm-stack implements no test of its own for a project:
fuzzing, mutation testing and API comparison are offered and set up, and the project runs them.
After `init` the project barely needs qsm-stack; the git hooks may keep calling `qsm-stack check`.

## What changes

- A language that `init` can create a project in is one entry of one table, a stack: its kinds,
  its offers, its files and the commands that finish the setup. Go is the first full entry;
  TypeScript is moved into the same shape with the one kind it has.
- The registry gains the language `go`: `golangci-lint` (lint and format), `go-build`, `go-test`,
  `go-mod`, and `govulncheck` at a push.
- `init` creates a new Go project: `go mod init`, the kinds `cli` and `library`, the offers the
  person picks, a Go kit for the binary, and the tools in their own `tools/go.mod`.
- The manifest names how the tool is built (`qsm.build`), so the contract checker probes a Go
  binary as it probes a TypeScript one.
- One prebuilt guard serves every project; `init` writes no rule file into a project.
- The proof runs the whole flow on a new Go project and on a copy of a real Go package.

## What does not change

- qsm-stack itself stays TypeScript on Bun. Whether it moves to Go is decided after this change,
  with the numbers it gives.
- No rule about `go run`, `go install`, `go get` or `go generate`.
- No WASM build, no npm package for shell-ast.
- hook-kit is not touched.
- The contract checker keeps probing a binary from outside (contracts 1 to 7 and 9), as it does
  today. It is a check of the contracts, not a test of the project.

## Decisions taken with the owner

| Decision | Taken |
| --- | --- |
| What qsm-stack is | sets up one project's stack from offers; runs no test of its own for it |
| Lint tool | `golangci-lint` v2, which also judges the format (`gofumpt` or `gofmt`, and `goimports`) |
| Scope | full: `init` creates a new Go project with a Go kit for its binary |
| Guard | one prebuilt guard, `strict-deny`, the same for every project |
| shell-ast delivery | Go module and CLI binary, no npm |
| Project kinds | `cli` and `library` for Go, `cli` for TypeScript; a kind is one table entry |
| Vulnerabilities | `govulncheck` is absolute, at a push only, a warning when offline |
| Error codes | each tool manages its own; the shared envelope does not change |
| Tools | installed with `go install` on this machine for the proof |

## Open, not part of this change

- A TUI in the Go kit, or a TUI library as an offer: left out in the night run because nothing
  calls it yet; the owner decides.

- qsm-stack and hook-kit in Go.
- A finding for a tracked `go.work` or a `replace` with a local path; `init` only ignores `go.work`.
- Offers for TypeScript (fuzzing, mutation, property tests).

## Critiques

- **Devil's advocate: an offer that writes an example file is code the person did not write.**
  Kept: an offered module that nothing imports is removed by `go mod tidy` at once, so each module
  offer needs one file that uses it. The file is small, is the project's from then on, and shows
  the offer working.
- **Devil's advocate: `gremlins` is 18 months old.** Measured: v0.5.1 builds and runs on Go 1.27.4
  and killed 1 of 2 mutants of a test function. Offered, not recommended.
- **Future archaeologist: why is `.golangci.json` JSON and not YAML?** Because the profile writes
  it and the kind `library` adds its import rules to it, and JSON is the format `init` can merge.
- **Scope sniper: a separate `gofmt` checker repeats what `golangci-lint` judges.** Fixed: there is
  none; the formatters run inside `golangci-lint`, and its `fmt` command is the safe fix.
- **Scope sniper: the stdin fuzz, `go-api` and `go-imports` of the first draft.** Dropped: the first
  is a test qsm-stack would run, the second is an offer (`apidiff`), the third is the `depguard`
  rule the kind `library` writes.
