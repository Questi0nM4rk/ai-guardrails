## ADDED Requirements

### Requirement: A side is measured where the checkout stands

`qsm-stack` SHALL measure each side in a copy of its tree placed so that every relative path
leaving the tree resolves to the same file or directory it reaches from the checkout: the copy
stands at the checkout's absolute path under the scratch directory, and each directory above it
links each entry the real directory holds beside that path. The copy SHALL hold the tree's files
unchanged, and removing it SHALL never remove what a link points to.

#### Scenario: A relative replace is measured like the checkout builds it

- **WHEN** a Go module's go.mod staged a `replace` to `../dep`, a module beside the checkout that
  the code imports, and the checkout builds and tests clean
- **THEN** `qsm-stack check --at pre-push` SHALL report golangci-lint, go-build, go-mod and go-test
  not worse

#### Scenario: The run leaves what the links point to

- **WHEN** a run that measured a side with linked siblings ends, by its end or by a signal
- **THEN** the scratch directory SHALL be gone and every directory a link pointed to SHALL hold
  what it held before
