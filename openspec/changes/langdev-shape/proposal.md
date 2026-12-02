# Back to the qsm-langdev shape

## Why

The owner judged the layer qsm-stack grew on top of the qsm-langdev engine as wrong: one `init`
that asks eight questions through an answers file, creates projects, wires agent harnesses and
ships a guard. qsm-langdev did the job with small verbs: `init` writes the profile's configs for
the languages the person picks, `languages` changes that pick, `install` and `uninstall` handle
the git hooks, `list` and `doctor` show the checkers. The owner's scope: checks are
multi-language and set up on any repository; creating a project is one language and a separate
act; nothing is written that the person did not ask for; agent wiring comes later from hook-kit,
never from qsm-stack.

## What changes

- `init` becomes the qsm-langdev `init`: it detects the languages, asks which to check and the
  profile (in a terminal), or takes `--languages` and `--profile` (agents), and writes those
  languages' configs and `.qsm-stack/gates.json`. A config that exists with other content is kept
  and named, unless the person picks `replace` in the terminal or passes `--replace <path>`.
- New verbs `languages list|add|remove`, `install` and `uninstall` (the git hooks, still as
  `.githooks/` with `core.hooksPath`), and `list` (the checker registry).
- New verb `create <ts|go>`: makes a new project of one language in an empty directory, with its
  kit, its kinds and offers, and that language's checks set up as `init` would.
- Removed: `init questions`, `init apply`, the answers file, the questions `use`, `gates`,
  `harnesses` and `git-hooks`, file questions with `merge`, the harness wiring (OpenCode, Pi),
  `qsm-stack-guard` and its rule file, and `init`'s Go kinds and rule offers in an existing
  repository.
- `session start|stop` stays as a verb; the spec no longer says which harness calls it.

## What does not change

- The check engine: `check`, `hook`, `doctor`, `suppressions`, `session`, the registry, the
  profiles, the comparison and its outcomes.
- What `create` makes: the TypeScript CLI and the Go kinds and offers as they are now.

## Critiques

- Devil's advocate: dropping `merge` means a person whose `.oxlintrc.json` differs must merge by
  hand. Kept: the person owns the config; `keep` writes nothing and names the file, and `replace`
  is one flag away. A merge of a rule config guesses which rule wins.
- Devil's advocate: `create` refuses a directory with files, so a `create` cut short by a failed
  `go get` cannot be resumed. Kept: the failure names what was written; deleting a fresh directory
  costs less than the seed and resume machinery it replaces.
- Future archaeologist: why `.githooks/` and not qsm-langdev's append to `.git/hooks`? The change
  `let-go` (archived 2026-12-01) moved the hooks into the project so a merge carries them and one
  worktree does not gate the others. `install` keeps that mechanism; only the verb changes.
- Scope sniper: language modules and the checker installer are the next change
  (`language-modules`); this one moves no checker and installs nothing.
