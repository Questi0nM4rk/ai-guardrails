# qsm-stack for Go

## Why

shell-ast is being rewritten in Go, and it is the first Go project of this ecosystem. qsm-stack is
proven on TypeScript and Bun repositories only, so the rewrite cannot start under the stack. The
owner decided that Go becomes the first full end-to-end of qsm-stack: a new Go tool is created,
checked and guarded by it, and what that teaches is carried back to TypeScript afterwards.

## What changes

- The registry gains the language `go` with its checkers: `gofmt`, `golangci-lint`, `govulncheck`,
  `go build`, `go test`.
- `init` offers Go: it detects `.go` files, writes a Go profile, and creates a new Go CLI project
  that keeps the contracts, with a Go kit the project owns.
- The contract checker builds a Go tool by `go build` and probes its binary as it probes a
  TypeScript one.
- The one guard binary qsm-stack builds is the guard of every project, whatever its language.
- The proof runs the whole flow on a new Go project and on a copy of a real Go package.

## What does not change

- qsm-stack itself stays TypeScript on Bun.
- No rule about `go run`, `go install`, `go get` or `go generate`: qsm-stack manages a code stack,
  it is not a list of permitted commands.
- No gate for a WASM build or for generated types: shell-ast ships as a Go module and a CLI binary
  only, with no npm package.
- hook-kit is not touched. Whether it moves to Go is decided after shell-ast.

## Decisions taken with the owner

| Decision | Taken |
| --- | --- |
| Lint tool | `golangci-lint`: one binary, JSON with a path and a rule per finding, which the comparison needs |
| Scope | full: `init` creates a new Go CLI, with the kit in Go |
| Guard in a Go project | qsm-stack's one prebuilt guard, the same for every project; a language adds rules later through hook-kit |
| TUI in the Go kit | included; the library is chosen from documentation and proven by a build, and may be changed |
| shell-ast delivery | Go module and CLI binary, no npm |
| Project kinds | `init` asks what the project builds; Go has `cli` and `library`, and a kind is one table entry |
| Vulnerabilities | `govulncheck` is absolute, at a push only, a warning when offline |
| Error codes | each tool manages its own; the shared envelope does not change |

## Open, not part of this change

- hook-kit in Go, and the form its rules then take.
- Moving the other basic CLIs to Go.
- A mixed Go and TypeScript repository needs nothing new: each language's checkers run on its own
  files. It gets one scenario and no special code.

## Critiques

- **Devil's advocate: the kit in Go is a second copy of every contract.** Two kits drift. Fixed:
  the contract checker probes both from outside with the same probes, so drift in behaviour is a
  finding; nothing compares the source of the two.
- **Devil's advocate: `golangci-lint` is absent on this machine, and so is `govulncheck`.** A
  missing checker fails `check`. Kept: that is the stack's rule, and `doctor` names the install
  line. The proof installs nothing; it reports `missing` until the person installs them.
- **Future archaeologist: why does a Go project get a guard built from TypeScript?** Answered in
  the design: the rules protect qsm-stack's gates, not the project's code, so one binary serves
  all; hook-kit in Go replaces it later.
- **Scope sniper: the TUI part of the Go kit has no caller.** Waived by the owner's decision
  ("pick something, we change it later"). It stays the last task, so the rest is usable before it.
- **Scope sniper: `go test` with fuzzing at every commit is slow.** Fixed in the design: fuzz
  targets run as plain tests at a commit (their seed corpus only) and are fuzzed nowhere by
  qsm-stack; a timed fuzz run is the project's own command.
