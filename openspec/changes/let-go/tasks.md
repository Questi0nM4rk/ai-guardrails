# Tasks

## 1. Setup and let go

- [x] 1.1 `src/engine/git-hooks.ts`, `src/init/{files,plan,apply,inspect,questions,types}.ts`: the
      hooks are written into `.githooks/` (executable, a seed) and `core.hooksPath` points at them;
      a foreign hook or another `core.hooksPath` is refused and named; an earlier qsm-stack hook in
      `.git/hooks` is removed and named. Proof: a new project's first commit runs the committed
      hook; a worse change is stopped (commit exit 1); `.husky` is refused and kept.
- [x] 1.2 `src/engine/config.ts`, `compare.ts`, `gate-runner.ts`, `src/session.ts`, `src/cli.ts`,
      `src/init/questions.ts`: `off` in gates.json, and the `contract` question. Proof: `skip`
      writes `"off": ["contract"]` and no run names `contract`.
- [x] 1.3 `src/engine/compare.ts`: `better:` names each file whose count went down. Proof: a fix
      prints `golangci-lint: 1 -> 0; better: bad.go 1 -> 0`.
