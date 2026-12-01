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
- [x] 1.4 The review of 1.1 to 1.3: a symlinked hook in `.git/hooks` is foreign; git is pointed at
      `.githooks` only after its hook files are written, and before the old hooks are removed; a
      merged JSON file is written in the formatter's layout (an object one key a line, an array of
      scalars on one line up to 100 columns), every key kept. Proof: a symlinked hook is refused and kept; a file
      at `.githooks` stops the hook action; a locked config keeps the old hook; a merged
      `contract` skip passes `oxfmt --check`. Waived: `better:` names five paths and counts the
      rest, as `worse:` does.
- [x] 1.5 The re-check of 1.4: a hook file that is not executable is refused; the hooks an earlier
      qsm-stack wrote are removed on every run, so a removal cut short is finished by the next.
      Proof: a merge keeps `projectNote` and an empty `targets` and passes `oxfmt --check`; a
      0644 hook is refused; a removal cut short by `EACCES` is finished on the next run.
- [x] 1.6 The re-check of 1.5: `package.json` is merged in `JSON.stringify` layout, as oxfmt lays
      it out; the last item of an object or array is measured without a comma; a hook is judged
      by whether this user may run it, and one this user cannot read is foreign. Proof: both
      merges pass `oxfmt --check`, a 100-column last array stays on its line; a 0655 hook is
      refused; an unreadable foreign hook leaves a repository already pointed at `.githooks`
      unchanged.
