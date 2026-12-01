# Design

## Hooks as files of the project

| Piece | Where | Owner |
| --- | --- | --- |
| `.githooks/pre-commit`, `.githooks/pre-push` | the project's tree, executable, written once (a seed) | the project |
| `core.hooksPath .githooks` | `.git/config`, shared by every worktree of the repository | set by `init`, once per clone |
| hooks an earlier qsm-stack wrote into `.git/hooks` | removed by `init`, each named | qsm-stack |

A relative `core.hooksPath` is resolved from the root of the checkout that runs the hook, so each
worktree runs the hooks of its own branch, and a checkout whose branch has no `.githooks` runs none.
Measured on git 2.5x: a commit from a subdirectory ran `.githooks/pre-commit` at the root, and a
checkout without the directory committed with no hook. This is how husky and lefthook work.

`init` refuses, as a failed `git-hooks` action naming each, while git's own hooks directory (the
common one, `git rev-parse --git-common-dir`/hooks) holds a hook qsm-stack did not write, because
`core.hooksPath` would turn it off, or while `core.hooksPath` points elsewhere.

## Off checkers

`.qsm-stack/gates.json` gains `off`, a list of checker names. `readGatesConfig` refuses a name that
is no checker. `check`, the hooks and the session stop pass it to `compareTrees`, which never
selects an `off` checker. `init` asks `contract` only of a project with a `qsm.json`, existing or
about to be written.

## Improvement lines

`compared` names each path whose count went down, renamed and deleted paths included, as
`better: <path> <before> -> <after>`, beside `worse:`.
