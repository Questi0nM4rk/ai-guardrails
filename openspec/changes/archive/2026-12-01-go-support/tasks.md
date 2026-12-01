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
- [x] 4.2 `govulncheck`, absolute at a push, offline a warning. Proof: a test of the comparison
      with a recorded finding.
- [x] 4.3 The Go profile `profiles/{general,strict}/go/.golangci.json`. Proof:
      `golangci-lint config verify` on both.

## 5. The Go kit

- [x] 5.1 `kit/go/` standard library only: outcomes, envelope, error with next, `Run`; embedded by
      a generator. Proof: `go test` in `kit/go`; `bun run build`.

## 6. Init for Go

- [x] 6.1 `src/init/stack-go.ts`: kinds, offers, files, setup. Proof: an init test that creates a
      project of both kinds with the recommended offers, builds it, runs its tests and its
      `doctor`.

## 7. The proof

- [x] 7.1 `scripts/prove.ts`: the Go run and the converted copy of shell-ast's `processor/`.
      Proof: its last line, with the head.

## 8. The owner's decisions after the night run

- [x] 8.1 `lib/cli-base.ts`: a usage envelope carries `data.next`, the help call. Proof: `nope
      --json` prints `"data":{"next":"run qsm-stack --help"}`.
- [x] 8.2 The outcome table per caller (git hook, the guard's session stop) in the spec. Proof:
      a hook that exits 3 makes `git commit` exit 1.
- [x] 8.3 `src/engine/compare.ts`, `registry.ts`: `appliesWhen` and `unmet` read the judged side;
      `govulncheck`'s version comes from `go version -m`. Proof: a staged `go 1.99.0` under a
      checkout's `go 1.26.0` is `missing`.
- [x] 8.4 `src/engine/gate-runner.ts`: a passing checks gate names each measured checker.
      Proof: a push prints `golangci-lint: 0 -> 0` and the rest.
- [x] 8.5 `src/init/{questions,files,stacks,stack-go}.ts`: an existing Go repository is asked
      `kinds:go` and gets its import rules. Proof: a third-party import in its library is worse.
- [x] 8.6 `src/init/stack-go.ts`: the offer `bubbletea`. Proof: a new CLI with it builds, its test
      passes, the strict lint and `check` are at zero.
- [x] 8.7 The review of 8.1 to 8.6, and `go-build` on a module with no main package: a hook whose
      failure is only measured regressions ends `worse`; `go.mod` directives are read as Go reads
      them (indented, quoted); no kind writes no import rule; the version probe runs on the local
      toolchain; a verb's usage names the verb's help; `go-build` builds to `/dev/null`. Proof: each
      on its real path, and a new library-only project is at zero.

## 9. The shell-ast trial of an existing Go repository

- [x] 9.1 `src/init/{inspect,types,stacks,questions,files,stack-go}.ts`: an existing Go repository
      gets `kinds:go` recommended from its files, the offer `pure`, and a test import rule that
      allows what its `go.mod` requires. Proof: a scratch library with go-cmp in `go.mod` is asked
      `library` and `pure`; a go-cmp test passes `check`, a test with a new module is worse.
- [x] 9.2 The review of 9.1: quoted `require` versions are read, a nested required module is left
      out, an existing repository gets no kit rule, a deleted file recommends no kind. Proof: two
      local modules by `replace`, tests importing both and an `internal/kit` test pass `check`.
- [x] 9.3 The re-check of 9.2: an existing CLI without a library gets no depguard rule, a quoted
      version is not read, a directory is no file. Proof: an existing CLI imports its own
      `internal/` package at `check` 0; `"\x761.0.0"` keeps its module allowed.

## 10. The shell-ast rewrite on its real tree

- [x] 10.1 `src/engine/{compare,profiles}.ts`: a reference that lacks a checker's own config or
      what it needs to apply is a starting point, read from the reference's git tree; the judged
      side's configs are read from its tree, not the disk. Proof: init's config with a new Go file,
      and `qsm.json` added alone, give `check` 0; a config removed from the index with its file
      on disk is missing (exit 4); a staged config whose file is deleted is measured.
- [x] 10.2 The review of 10.1: only a file the tool cannot run without (`startsWithout`) makes a
      reference a starting point, so `bun-check` still measures a reference without
      `tsconfig.json`; a directory at a config path is no config; a path under a file is absent.
      Proof: a directory `.golangci.json` at `HEAD` replaced by the config gives `check` 0.

## 11. Setup and let go

- [x] 11.1 `src/init/stack-go.ts`: a kind writes no rule; the offer `imports` writes the library's
      import rules, `pure` its deny list (lax without `imports`); the kit rule is gone. Proof: a new
      project with no offer has no `depguard`; with `imports` a library's third-party import is
      worse and the kit's is not judged; `pure` alone makes `os` worse; an existing library is
      offered `imports` and `pure`, none recommended.
- [x] 11.2 `kit/go/kit.go`: `Call.Stdin`, and `Repeats` flags collected in `Call.Lists`; a flag
      that does not repeat, given twice, is usage. Proof: a verb reads stdin and two `--tag`s; a
      second `--from` exits 2.
- [x] 11.3 `profiles/{general,strict}/go/.golangci.json`: gosec G304 excluded under `cmd/`, G204 in
      tests; the strict print rule names where output goes. Proof: a strict CLI that reads the file
      a flag names and a test that runs its binary are at `check` 0; `fmt.Println` names
      `io.Writer`.
- [x] 11.4 The review of 11.1 to 11.3 and 10.2: depcruise's probe reads `.dependency-cruiser.mjs`;
      knip needs a `package.json` it cannot run without; `pure` brings no print rule of its own;
      the kit takes no `--` word as a flag's value. Proof: general plus `pure` lets a CLI test
      print; `--tag --tag=b` is usage. Waived: a `--json` after `--` stays the JSON switch, because
      contract 9 asks one envelope of `doctor ... -- --json`; and .NET adoption of a first project
      file, because no probe can glob a project file and no .NET repository here adopts one.
