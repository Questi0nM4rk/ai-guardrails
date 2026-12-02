## ADDED Requirements

### Requirement: A language is one module

Every language qsm-stack checks SHALL be one directory `src/languages/<language>/` that holds its
detection, its checkers and their parsers, its fixers, its install steps and its profiles, and,
for a language `create` can make a project in, its stack. The engine SHALL read the languages
from one list and from no other place.

#### Scenario: A language is added in one place

- **WHEN** a directory `src/languages/<new>/` with a module is added and named in the list
- **THEN** `list --json` SHALL show its checkers, and `init --languages <new>` SHALL write its
  profile, with no other hand-written source file changed (`bun run build` rebuilds the generated
  `src/engine/profiles-data.ts`)

### Requirement: A fixer belongs to a checker

Each fixer SHALL name the checker it belongs to, and SHALL run only when that checker is selected:
a checker in `off` turns its fixer off too.

#### Scenario: An off formatter does not rewrite

- **WHEN** `.qsm-stack/gates.json` holds `"off": ["oxfmt"]` and an unformatted `.ts` file is
  staged
- **THEN** the pre-commit hook SHALL leave the file's bytes as they were

### Requirement: Doctor installs the missing checkers after a yes

`doctor --install` SHALL run the install command of each missing checker of the recorded
languages that is not in `off`, in order, after the person says yes in a terminal or passes
`--yes`, and SHALL never run `sudo` or a system package manager: a checker the system installs is
printed with its package name. A failed command SHALL end `failed` with its stderr, and no later
command SHALL run. Every command SHALL run in the user's home directory, so no file of the project
steers a global install.

#### Scenario: A missing checker is installed

- **WHEN** `ruff` is missing in a repository that records `py`, and `doctor --install --yes` runs
  with a `uv` on `PATH`
- **THEN** `uv tool install ruff` SHALL run, and the doctor table printed after SHALL show `ruff`
  present

#### Scenario: A step runs in the home directory

- **WHEN** `doctor --install --yes` runs a step in a repository that holds a `.npmrc`
- **THEN** the step's working directory SHALL be the user's home directory, not the repository

#### Scenario: A checker turned off is not installed

- **WHEN** `vulture` is missing, `.qsm-stack/gates.json` holds `"off": ["vulture"]`, and
  `doctor --install --yes` runs
- **THEN** `uv tool install vulture` SHALL not run

#### Scenario: A missing bun is named, not installed by a command

- **WHEN** `bun` is missing and `doctor --install --yes` runs for a TypeScript repository
- **THEN** it SHALL print `your package manager: bun` and run no command for it

#### Scenario: Without a yes nothing runs

- **WHEN** `doctor --install` runs without a terminal and without `--yes`
- **THEN** it SHALL end `usage` naming `--yes`, and run no command

#### Scenario: A system package is only named

- **WHEN** `shellcheck` is missing and `doctor --install --yes` runs
- **THEN** it SHALL print `your package manager: shellcheck` and run nothing for it
