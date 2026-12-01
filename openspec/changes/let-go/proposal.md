# Setup and let go

## Why

The owner said what qsm-stack is: a documented, top-tier setup that a person copies part by part
into a project, which then owns every file. qsm-stack keeps nothing there and enforces no rule the
project did not choose. Three things broke that. The git hooks lived in git's own hooks directory,
outside the project: a merge never carried them, and installing them from a worktree gated the main
checkout and every other worktree of the repository at once. The contract checker judged every
project with a `qsm.json`, chosen or not. And a checker that got better said so only in its total,
while one that got worse was named by file (shell-ast's F7).

## What changes

- `init` writes the hooks into the project as `.githooks/pre-commit` and `.githooks/pre-push`,
  committed with it, and points git at them with `core.hooksPath .githooks`, once per clone. It
  refuses, naming each, while a hook in git's own hooks directory would stop running or
  `core.hooksPath` points elsewhere, and it removes the hooks an earlier qsm-stack wrote there.
- `init` asks whether the contract checker judges the binary; `skip` records it in
  `.qsm-stack/gates.json` as `off`, and an `off` checker is never selected.
- A measured checker names each file whose count went down, as it names each that went up.

## What does not change

- What a hook runs: `qsm-stack hook <point>`, and the guard's rules.
- The Go and TypeScript stacks, and the checkers themselves.

## Critiques

- Devil's advocate: refusing while a foreign hook is in `.git/hooks` blocks a repository that uses
  lefthook or husky. Kept: turning a hook off in silence is worse, and the message names each hook
  and the step that clears it.
- Future archaeologist: why `core.hooksPath` and not a copy into `.git/hooks`? Because a file in
  the tree is carried by merge and seen by every worktree of its own branch; `.git/hooks` is
  neither. Written in the design.
- Scope sniper: a new verb for the per-clone step was not added; `git config core.hooksPath
  .githooks`, written in each hook's header, is the whole step.
