# Tasks: qsm-stack for Go

Each line ends in working code and names its proof. Order is dependency order.

## 1. The build in the manifest

- [ ] 1.1 `qsm.build` (`run`, `out`) in `lib/qsm-manifest.ts`, refused when absent; the probe in
      `src/engine/probe.ts` builds by it and reads no `package.json`; this repository's `qsm.json`
      and the TypeScript template in `src/init/project.ts` declare it. Proof:
      `bun test src/engine/probe.test.ts`, and `qsm-stack check` here shows `contract: 0 -> 0`.

## 2. One guard for every project

- [ ] 2.1 `init` writes no `guard/rules.ts` and no `build:guard` into a project
      (`src/init/harness.ts`, `src/init/files.ts`, the kit generator); the harness note names the
      guard binary of qsm-stack. The OpenCode and Pi registrations point at it.
      Proof: the init tests, with the OpenCode case reading the new guard path.
      Blocked by: nothing. Reopens: step 8 of `scripts/prove.ts`.

## 2b. Kinds

- [ ] 2b.1 The `Kind` table and the `kinds` question (`src/init/kinds.ts`, `src/init/questions.ts`),
      kinds recorded in the gate selection (`src/engine/config.ts`), a checker selectable by kind
      (`src/engine/registry.ts`, `compare.ts`). TypeScript has the one kind `cli`.
      Proof: an init test where `kinds: ["library"]` writes no `qsm.json`, and the existing tests.

## 3. The Go checkers

- [ ] 3.1 Language `go` in `src/engine/registry.ts`; `gofmt` checker and fixer
      (`src/engine/fixers.ts`). Proof: a test with a real `gofmt` on an unformatted staged file.
- [ ] 3.2 `go-build` and `go-test` with their parsers in `src/engine/findings.ts`, fixtures
      recorded from the real `go`. Proof: parser tests on the recorded output; `check` on a temp
      module with a compile error ends `worse`.
- [ ] 3.3 `golangci-lint` and `govulncheck` with their parsers, fixtures recorded from the real
      tools. Proof: parser tests; `doctor` names each as missing with its install line.
      Blocked by: the two binaries being installed on this machine, for the recording.
- [ ] 3.5 `go-mod`, `-race` on `go-test`, `CGO_ENABLED=0` on `go-build`, `GOTOOLCHAIN=local` for
      all, and `govulncheck` as the one absolute checker at a push, a warning when offline.
      Proof: a temp module whose `go.mod` asks for a newer Go ends `missing` and downloads nothing.
- [ ] 3.6 `go-api` and `go-imports` for the kind `library`. Proof: `check` on a temp library is
      `worse` after an exported signature changes, and after an import outside the allowed list.
- [ ] 3.7 Go spellings in the suppressions checker (`//nolint`, `//go:build ignore`).
      Proof: a staged `//nolint` in a `.go` file is `worse`.
- [ ] 3.4 The Go profile under `profiles/general/go/` and `profiles/strict/go/` (`.golangci.yml`).
      Proof: `golangci-lint config verify` accepts both.

## 4. The Go kit

- [ ] 4.1 `kit/go/`, standard library only: `outcome`, `qsmerr`, `manifest`, `cli` (parser and
      `Run`), `paths`. A Go test beside each package. Proof: `go test ./...` in `kit/go`.
- [ ] 4.2 `reap`: the owner mark on started processes and the cleanup of a run. Proof: a Go test
      that starts a marked child and finds none alive after the run.
- [ ] 4.3 The kit is embedded into the binary by a generator, like the TypeScript kit.
      Proof: `bun run build`, and the generated module holds every kit file.

## 5. Init for Go

- [ ] 5.1 The question kind `text` in `lib/tui.ts` (`askText` exists), `src/init/questions.ts` and
      the answers validation. Proof: an init test where the module path is asked and required.
- [ ] 5.2 `src/init/project-go.ts`: `go.mod`, `cmd/<name>/main.go`, `qsm.json`, a test of the built
      binary, `.gitignore`; `init` for an existing Go repository writes no Go file.
      Proof: an init test builds the created project with `go build` and runs its `doctor`.

- [ ] 5.3 `stdin: true` on a verb in the manifest, and the probe's stdin fuzz with a seed directory
      (`lib/qsm-manifest.ts`, `src/engine/probe.ts`). `qsm.guard` stays optional.
      Proof: a probe test where a verb that crashes on bytes from stdin is a contract 9 finding.

## 6. The proof

- [ ] 6.1 `scripts/prove.ts` runs the flow on a new Go project: init, build, contract probes,
      `check` passes, a worse change is `worse`, the full-pipe case, `doctor` names a missing
      checker. Proof: its last line, with the head.
- [ ] 6.2 A second run converts a copy of shell-ast's `processor/` as an existing repository and
      runs `check` on it. Proof: its lines in the same run.

## 7. The TUI part of the Go kit

- [ ] 7.1 Choose the Go TUI library from its documentation, prove it builds into the binary and
      takes scripted keys, and write `kit/go/tui` with the same roles, keys and question frame.
      Proof: a test that draws one question with both kits and compares the plain frames.
