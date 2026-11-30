# Tasks: qsm-stack for Go

Each line ends in working code and names its proof. Order is dependency order.

## 1. The build in the manifest

- [x] 1.1 `qsm.build` (`run`, `out`) in `lib/qsm-manifest.ts`, refused when absent; the probe
      builds by it and reads no `package.json`; this repository's `qsm.json` and the TypeScript
      template declare it. Proof: `bun test src/engine/probe.test.ts`; `qsm-stack check` here.

## 2. One guard for every project

- [x] 2.1 `init` writes no `guard/rules.ts` and no `build:guard`; registrations name
      `qsm-stack-guard`; the guard is built `strict-deny` only. Proof: the init tests; a guard case
      for the Go commands.

## 3. The stack table

- [x] 3.1 `src/init/stacks.ts` with the `Stack` shape, the TypeScript entry from `project.ts` (kind
      `cli`, no offers), the questions `kinds:<lang>`, `offers:<lang>`, the kind `text` and
      `module:go`, the `run` action. Proof: the init tests, unchanged for TypeScript.

## 4. The Go checkers

- [x] 4.1 Language `go`, `go-build`, `go-test`, `go-mod`, `golangci-lint` with parsers on output
      recorded from the real tools, `GOTOOLCHAIN=local`, the version answer as `missing`,
      `golangci-lint fmt` as the fixer. Proof: parser tests on the recordings; `check` on a temp
      module with a new lint finding ends `worse`.
- [ ] 4.2 `govulncheck`, absolute at a push, offline a warning. Proof: a test of the comparison
      with a recorded finding.
- [x] 4.3 The Go profile `profiles/{general,strict}/go/.golangci.json`. Proof:
      `golangci-lint config verify` on both.

## 5. The Go kit

- [ ] 5.1 `kit/go/` standard library only: outcomes, envelope, error with next, `Run`; embedded by
      a generator. Proof: `go test` in `kit/go`; `bun run build`.

## 6. Init for Go

- [ ] 6.1 `src/init/stack-go.ts`: kinds, offers, files, setup. Proof: an init test that creates a
      project of both kinds with the recommended offers, builds it, runs its tests and its
      `doctor`.

## 7. The proof

- [ ] 7.1 `scripts/prove.ts`: the Go run and the converted copy of shell-ast's `processor/`.
      Proof: its last line, with the head.
