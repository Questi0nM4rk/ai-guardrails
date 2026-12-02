# Design

## Context

`src/init/` (about 3000 lines) runs one flow: `questions(repo, answers)` returns open questions,
`plan(answers)` returns actions, `apply(plan)` runs them. The TUI asks the questions and writes an
answers file; the agent door is `init questions` and `init apply --answers`. Project creation,
existing-repository setup, git hooks and harness wiring all go through that flow. The guard is
built from `guard/rules.ts` by hook-kit (`build:guard`), which ties `package.json` to an absolute
hook-kit checkout.

## Decisions

1. **Keep `plan` and `apply`, drop `questions` as a protocol.** Each verb turns its flags (or its
   TUI picks) into one `Choices` value and hands it to `plan`; `apply` runs the actions as now,
   with one result line each. The TUI is a function from the repository facts to `Choices`, built
   on the kit's `ask`, so the two doors share the step and nothing else (Contract 4).
2. **Verbs.** `init`, `languages`, `install`, `uninstall`, `list` and `create` are declared in
   `qsm.json`; `init questions` and `init apply` are removed. `install` and `uninstall` take the
   hook code that `init` runs today (`src/engine/git-hooks.ts`); `.githooks/` and `core.hooksPath`
   stay, because the archived change `let-go` moved the hooks into the project so a merge carries
   them. `list` prints `SPECS` from the registry.
3. **Existing files.** `plan` makes a `kept` action for a config that differs, unless its path is
   in `Choices.replace`. The TUI asks `keep` or `replace` per such file; the flag is `--replace
   <path>`, repeatable. `merge` stays only where `create` needs it: nowhere, since `create` writes
   into an empty directory.
4. **`create`.** `create <ts|go> [dir]` refuses any entry but `.git`, then plans the stack's files,
   the checks of that language (the same `plan` step `init` uses) and the setup commands. Its flags:
   `--profile`, `--kinds`, `--offers`, and for Go `--module` and `--go-version`. The seed rule and
   the setup marker go, because `create` never runs twice on one directory. It builds the project
   in a stage `.qsm-stack-create.<pid>.<random>` inside the target and moves it in only when every
   write and command succeeded, then runs `git init`: a failed `create` leaves the target as it was.
5. **Removed code.** `src/init/harness.ts`, `guard/`, the `build:guard` script, the hook-kit
   dependency in `package.json`, `questions.ts` as a question list (its stack questions become
   the `create` TUI), the `use`, `gates`, `harnesses` and `git-hooks` answers, and the Go kinds and
   offers of an existing repository. `gates.json` keeps its `hooks` field, written as today with
   the one gate `checks`.
6. **`session`.** The verb stays as is; nothing in qsm-stack calls it.

## Risks

- `scripts/prove.ts` proves the guard; its guard steps are removed and the rest (init, a worse
  change, doctor) is rewritten for the new verbs.
- The Codex review's init findings (symlinked `answers.json`, a FIFO answers file, `use=existing`
  creating `.git`, a trailing-slash Go module) are removed with the code that has them; the
  trailing slash becomes part of the module rule.
