## REMOVED Requirements

### Requirement: Init is three pure steps behind two doors

**Reason**: a hook in git's own hooks directory is no longer added to: `init` writes the hooks into
the project and refuses while such a hook would stop running, so the question `git-hook:<point>`
is gone.
**Migration**: none; the requirement returns under a new name below without that scenario.

## ADDED Requirements

### Requirement: Init is three pure steps behind two doors, and asks no question about a hook

`init` SHALL be three steps. `questions(repo, answers)` returns every open question, each with an
id, a kind (`one` or `many`), its options with a reason each and the recommended one, and is asked
again until it returns none. `plan(answers)` returns the actions, and `apply(plan)` runs them with
one result each. The agent door is `init questions --json` and `init apply --answers <file>`.

#### Scenario: A second run changes nothing

- **WHEN** `init apply` runs twice with the same answers
- **THEN** the second run SHALL exit 0 and report every action as `unchanged` or `kept`: nothing
  is created, replaced or merged

### Requirement: Init asks about every choice

`init` SHALL ask about every choice: the directory's use, the languages, the profile, what a
language's code runs on, the gates, the harnesses, whether the git hooks are written into the
project, whether a binary's contracts are checked, and what happens to each file it would write that
exists with other content: `keep`, `replace`, or `merge` where the file has a defined merge.

#### Scenario: An existing file is a question

- **WHEN** the directory holds a `package.json` that differs from the one `init` would write
- **THEN** `init questions` SHALL hold a question `file:package.json` with the options `keep`,
  `replace` and `merge`

### Requirement: An answer init cannot use is usage

A missing answer SHALL be a `usage` outcome naming the question ids and SHALL never be a default. An
answer outside its question's options is `usage` too, and so is an id no question has, once no
question is open.

#### Scenario: A missing answer is named, not defaulted

- **WHEN** `init apply --answers a.json` runs and `a.json` lacks the answer `profile`
- **THEN** it SHALL exit 2, the message SHALL hold `profile`, and no file SHALL have changed

### Requirement: The git hooks are files of the project

With `git-hooks` `install`, `init` SHALL write `.githooks/pre-commit` and `.githooks/pre-push` into
the project, executable and written once, and SHALL set `core.hooksPath` to `.githooks`. It SHALL
remove, naming each, the hooks an earlier qsm-stack wrote into git's own hooks directory. It SHALL
refuse, naming each and leaving it as it was, while that directory holds a hook qsm-stack did not
write or `core.hooksPath` points elsewhere.

#### Scenario: The committed hook gates the commit

- **WHEN** `init apply` sets up a new project with `git-hooks` `install` and a commit then stages a
  change with a new finding
- **THEN** `.githooks/pre-commit` SHALL be executable, `git config core.hooksPath` SHALL say
  `.githooks`, and `git commit` SHALL exit 1

#### Scenario: A hook git already runs is named and kept

- **WHEN** `.git/hooks/pre-commit` holds a hook of the project's own and `init apply` runs with
  `git-hooks` `install`
- **THEN** the `git-hooks` action SHALL fail naming `.git/hooks/pre-commit`, the hook's bytes SHALL
  stay, and `core.hooksPath` SHALL stay unset

### Requirement: A checker the project turned off is never selected

`.qsm-stack/gates.json` MAY hold `off`, a list of checker names; a name that is no checker SHALL
fail the read. `check`, the hooks and the session stop SHALL select no checker it names. `init`
SHALL ask `contract` of a project with a `qsm.json`, existing or about to be written, and `skip`
SHALL write `"off": ["contract"]`.

#### Scenario: A skipped contract is never run

- **WHEN** a new Go CLI is set up with `contract` `skip` and a change is staged
- **THEN** `.qsm-stack/gates.json` SHALL hold `"off": ["contract"]` and `check` SHALL name no
  `contract` verdict

### Requirement: An improvement is named by file

A measured checker with a reference SHALL name each path whose count went down, a renamed or
deleted one included, as `better: <path> <before> -> <after>`, beside the `worse:` paths.

#### Scenario: A fix names its file

- **WHEN** the reference has one finding in `bad.go` and the staged change removes it
- **THEN** `check` SHALL print `golangci-lint: 1 -> 0; better: bad.go 1 -> 0`
