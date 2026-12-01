# Each side is measured where the checkout stands

## Why

`qsm-stack check` measures each side, the reference commit and what is staged, in a copy of its tree
under a scratch directory. Nothing stands around that copy, so a path that leaves the tree leads
nowhere there, though it leads to a real directory in the checkout. hook-kit, moving to Go, needs
`replace example.com/shell-ast => ../../shell-ast/<worktree>` in its go.mod until shell-ast's Go
module is published. Measured on 8ec619e: an absolute replace passes every Go checker, while a
relative replace and a `go.work` make golangci-lint, go-build and go-test go `worse` on a change
that builds and tests clean in the checkout. The same holds for every language whose manifests
name a sibling by a relative path: `file:../x` in package.json, `path = "../x"` in Cargo.toml, a
`ProjectReference` to `..\x` in a .csproj.

## What changes

- Each side's copy stands at the checkout's own absolute path, mirrored under the scratch
  directory, and every directory above it holds a symlink to each entry the real directory holds
  beside the path. A relative path that leaves the tree then resolves to the same real file or
  directory it reaches from the checkout, for every language and every tool, and no manifest is
  parsed or rewritten.

## What does not change

- What a side holds: its tree's files byte for byte, the ignored inputs linked in as today.
- How a side is removed: the scratch directory goes whole, and a symlink is removed, never followed.

## Critiques

- Devil's advocate: a tool that looks upward for a config (an `.editorconfig`, a `tsconfig.json`
  in a parent) now finds what it finds from the checkout, where before it found nothing. Kept: that
  is what the person's own run sees, both sides see the same, and the comparison judges only the
  difference.
- Devil's advocate: a removal that followed a symlink would delete the person's directories.
  Measured: `rmSync(dir, { recursive: true })` unlinks a symlinked directory and keeps its target.
  The task's proof checks it again on the real path.
- Future archaeologist: why mirror the whole path and not parse each manifest for its relative
  paths? Parsing is one reader per language and per manifest kind, each a place to miss a form; the
  mirror is one function and is exact for any tool. Written in the design.
- Scope sniper: no option to turn it off, no per-language code, no change to how a checker runs.
  The minimum is the mirror in `src/engine/tree.ts`.
