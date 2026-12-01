# Tasks

## 1. A side stands where the checkout stands

- [x] 1.1 `src/engine/tree.ts`: `withCommitTree` and `withIndexTree` check the tree out at
      `<scratch><root>` and link every entry beside the path at each level above it; a level that
      cannot be listed is `blocked` naming it. Proof: the replace script (absolute, relative,
      `go.work`) gives check exit 0 for all three; after each run the sibling module's files are
      all there and the scratch directory is gone.
- [x] 1.2 Tests and proof: `bun test`, `bun scripts/prove.ts`, and `qsm-stack check` on this
      repository, with output read. Blocked by 1.1.
