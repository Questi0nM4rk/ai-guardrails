## ADDED Requirements

### Requirement: A finding is matched by its rule and its files, never its wording

Where a checker's output names the rule of a finding, the finding's identity SHALL be that rule id,
and its message SHALL only be printed. Where the output names no rule, the identity SHALL be the
message. `check` SHALL match the findings of the two sides by identity and files.

#### Scenario: A reworded rule message is not a new finding

- **WHEN** `HEAD` holds a Go file with a `forbidigo` finding, and the staged change only rewrites
  that pattern's `msg` in `.golangci.json`
- **THEN** `check` SHALL exit 0 and name `golangci-lint` with no `worse:` path

#### Scenario: The same rule in a new file is worse

- **WHEN** a staged change adds a second Go file with a finding of the same `forbidigo` rule
- **THEN** `check` SHALL exit 3 and name that file under `worse:`

#### Scenario: Another rule of the same linter in the same file is worse

- **WHEN** `HEAD` holds a Go file with a `staticcheck` finding `SA1019`, and a staged change
  replaces it with a `staticcheck` finding `SA4006` in the same file
- **THEN** `check` SHALL exit 3 and name `staticcheck SA4006` as new
