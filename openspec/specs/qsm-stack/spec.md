# qsm-stack Specification

## Purpose

qsm-stack is one documented, top-tier project setup (profiles, test setups and layers, checkers,
git hooks, rules, architecture, contracts, examples) and the tool that copies the parts a person
picks into a new or an existing project, then can measure a change against them. After the copy the
project owns every file: qsm-stack keeps nothing there and never writes or enforces a rule the
project did not choose. It proves a change did not make a project worse by running the project's own
checkers, never by reading its source for rules of its own. It refuses to be a framework a project
must stay in line with, a source of rules nobody asked for, or a gate that blocks without saying
where.

A tool, in this specification, is a project with a `qsm.json` at its root. "The binary" is the
binary that `qsm.json` names. Every contract below is judged from outside the tool: by its
`qsm.json`, by running the binary, and by what the run leaves on the machine.

## Requirements

### Requirement: Contract 1, the manifest names the binary, every verb and every argument

A tool SHALL carry a `qsm.json` whose `qsm.bin` names exactly one binary and whose `qsm.commands`
declares every verb as `"<bin> <verb>"` with a description and each argument's name, type and
description. The binary SHALL accept every declared verb and refuse every other one. A `qsm.json`
with an unknown field or a field of the wrong type SHALL fail with the path of that field.

#### Scenario: A declared verb has help

- **WHEN** the binary runs `<verb> --help` for each declared verb
- **THEN** it SHALL exit 0 and name every declared flag of that verb on stdout

#### Scenario: An undeclared verb is refused

- **WHEN** the binary runs a verb `qsm.json` does not declare
- **THEN** it SHALL exit 2 with the outcome `usage`

#### Scenario: A manifest with a wrong field names it

- **WHEN** `qsm.commands["x y"].args[0].type` is `"text"`
- **THEN** reading the manifest SHALL fail and the message SHALL hold
  `qsm.commands.x y.args.0.type`

### Requirement: Contract 2, six outcomes, one exit code each, one JSON shape

Every run of the binary SHALL end in one of six outcomes, and each outcome has one exit code:

| code | exit |
| --- | --- |
| `ok` | 0 |
| `failed` | 1 |
| `usage` | 2 |
| `worse` | 3 |
| `missing` | 4 |
| `blocked` | 5 |

A run a signal ended keeps the signal's exit, 128 to 255. With `--json` the binary SHALL print
exactly one line on stdout, a JSON object with exactly these keys: `code` (one of the six), `exit`
(the process exit), `reason` (the code's fixed line), `message` (string), `warnings` (list of
strings), `data` (any value or null). This holds for every call, a request for help included.
Without `--json`, a non-ok outcome SHALL print nothing on stdout and, on stderr, `<code>: <message>`
for a message of one line; a message of several lines is printed whole, followed by the line
`<code>: <reason>`.

#### Scenario: The envelope of a wrong call

- **WHEN** the binary runs `nope --json`
- **THEN** stdout SHALL be one line that parses to
  `{"code":"usage","exit":2,"reason":…,"message":…,"warnings":[],"data":null}` and the process
  SHALL exit 2

#### Scenario: The exit follows the code

- **WHEN** any run prints an envelope
- **THEN** the process exit SHALL equal the envelope's `exit`, and `exit` SHALL be the table's
  value for `code`

### Requirement: Contract 3, an error carries a code, a message and a next step

Every non-ok outcome SHALL carry a message that is not empty. A `usage` outcome SHALL print the
help of the verb it failed on to stderr: the help is its next step. Every other non-ok outcome
SHALL carry the one thing to do next as `data.next`, printed in text mode as a line `next: …`. A
failure names the exact place it failed (the field path, the argument, the file) and never a cut
dump of the input.

#### Scenario: A missing prerequisite names its next step

- **WHEN** a verb ends `missing`
- **THEN** `data.next` SHALL be a non-empty string, and text mode SHALL print it as `next: …`

### Requirement: Contract 4, two doors over one logic

A flow that asks the person anything SHALL have two doors: an agent door, which is CLI verbs that
never prompt, and a TUI door. The TUI door SHALL hold no logic of its own: it renders the questions
the agent door returns and writes the same answers file the agent door takes. A verb run with
`--json` or `--no-input`, or without a terminal on stdin, SHALL never prompt.

#### Scenario: The TUI's answers go through the agent door

- **WHEN** the TUI of `init` is driven to its end
- **THEN** it SHALL have written an answers file, and `init apply --answers <that file>` SHALL be
  the only thing that changed the project

#### Scenario: No prompt without a terminal

- **WHEN** a verb that needs an answer runs with stdin closed
- **THEN** it SHALL end `usage` naming what is missing, and SHALL not wait

### Requirement: Contract 5, every tool has a doctor that starts nothing

A tool SHALL declare the verb `doctor`. `doctor` SHALL start no process and change no file: it reads
what is present from `PATH` and from the files of the project. It SHALL end `ok` when every
prerequisite is present, else `missing`, with one row per prerequisite in `data` saying whether it
is present and how to install it.

#### Scenario: Doctor with a prerequisite absent

- **WHEN** `doctor --json` runs and one of the tool's prerequisites is absent
- **THEN** it SHALL exit 4 with `code` `missing`, and `data` SHALL name each absent prerequisite

#### Scenario: Doctor of a tool that needs nothing

- **WHEN** `doctor --json` runs for a tool with no prerequisite
- **THEN** it SHALL exit 0 with `code` `ok`

### Requirement: Contract 6, a run leaves no process and no temp entry

Every process a tool starts SHALL carry `QSM_OWNER=<tool>:<pid of the run>` in its environment.
When a run ends, no process carrying that run's mark SHALL be alive, and the temp directory SHALL
hold the same entries as before the run. A run that finds what a crashed run left SHALL remove it
and name each removal on stderr.

#### Scenario: Doctor leaves nothing

- **WHEN** `doctor` runs with `TMPDIR` set to an empty directory
- **THEN** after it exits that directory SHALL be empty, and no live process SHALL carry
  `QSM_OWNER=<tool>:<its pid>`

### Requirement: Contract 7, machine paths come from the environment only

A tool SHALL write its config, state and cache only under `XDG_CONFIG_HOME`, `XDG_STATE_HOME` and
`XDG_CACHE_HOME`, in a directory named after the tool, and its temp files only under `TMPDIR`. With
one of the three unset it SHALL use the XDG default under `HOME`. It SHALL hold no other absolute
machine path. What a tool remembers about a checkout, such as a result it scored, is cache: it
lives under the cache directory, keyed by the checkout's path, never inside the checkout.

#### Scenario: Three directories redirect everything

- **WHEN** the binary's contract probes run with `HOME` set to an empty directory and the three
  variables set to three other empty directories
- **THEN** `HOME` SHALL still be empty afterwards

### Requirement: Contract 8, a tool ships its guard rules as one rule file for hook-kit

A tool that restricts commands SHALL name one rule file as `qsm.guard` in `qsm.json`. The file
SHALL export hook-kit rules that judge the command itself and assume no harness: the harness
adapter is hook-kit's. A rule that needs the person's answer SHALL ask through the program named by
`HOOK_KIT_ASKPASS` and deny when it is unset. The rule file resolves `@questi0nm4rk/hook-kit` from
the tool's own `node_modules`: the tool declares it as a dependency at one exact version. Until
hook-kit is released that dependency is a `link:` to its checkout.

#### Scenario: The rule file builds into a guard

- **WHEN** hook-kit builds the file `qsm.guard` names
- **THEN** the build SHALL succeed and the guard binary SHALL answer a PreToolUse event on stdin

### Requirement: Contract 9, fuzzed inputs, and no rerun to green

`qsm-stack check` SHALL fuzz the binary from outside: for a fixed seed it builds calls from
`qsm.json` (declared and undeclared verbs, flags with missing, wrong-typed and random values) and
runs each. Every call SHALL end in one of the six exits within its time limit, and with `--json`
SHALL print one valid envelope. A tool's test command SHALL carry no retry: a test that failed once
has a cause.

#### Scenario: A crash on a strange argument is a finding

- **WHEN** one fuzzed call exits with a code outside the table, or prints no envelope under
  `--json`
- **THEN** `check` SHALL count it as a finding of the `contract` checker and print the exact call

### Requirement: Contract 10, one TUI look across every tool

Every TUI of a tool SHALL be built on the one TUI kit `init` injects, on the library `@clack/core`
at exactly `1.6.0`. The kit is named by what it exports, wherever a tool keeps the file: the
palette as the named roles `title`, `accent`, `good`, `warn`, `danger` and `muted`, used through
`paint`, never a colour a tool picks itself; the key map (`↑`/`↓` or `j`/`k` move, space ticks,
enter confirms, escape cancels, and where a list is shown `q` cancels and `?` shows the help); the
one way to show a question, `ask`: the prompt, each option with its reason under it, the
recommended option marked, the key map under them; `askText` for one line of text, where every
letter is text; and `withScriptedKeys`, which feeds any prompt its keys without a terminal. Two
painted bodies SHALL never touch: a badge keeps a gap from the label it follows. With `--frames` a
TUI SHALL read its keys from stdin and print each frame as plain text, so a frame can be captured
and compared.

#### Scenario: A letter is text where text is typed

- **WHEN** a text prompt of the kit receives the keys `q`, `u`, `e`, `r`, `y`, enter
- **THEN** it SHALL answer `query` and SHALL not cancel

#### Scenario: A frame is captured

- **WHEN** the `init` TUI runs with `--frames` and scripted keys on stdin
- **THEN** it SHALL print each frame, and each question frame SHALL show every option, mark the
  recommended one, and show the key map

### Requirement: Check compares the shipped tree against its reference tree

`qsm-stack check` SHALL score every selected checker on two sides: the reference, a commit (`HEAD`
by default, `--against <commit>` otherwise), and the shipped side, the index. An unstaged change and
an untracked file are measured nowhere. A checker passes only when the shipped side has no more
findings than the reference, in total, per file, and per finding (identified by what its checker
names it by, the rule or the message, never by its line). A side scored once is read from the result
store by its content. `check` SHALL end `worse` when a measured checker is worse, `missing` when a
checker's binary or config is absent, `blocked` when a checker could not be measured, and `ok`
otherwise. A tree with no commit yet is a starting point: it is reported and never `worse`. A
repository `init` never ran in ends `missing`.

#### Scenario: A new finding is worse

- **WHEN** the index carries one more finding of a checker than `HEAD`
- **THEN** `check` SHALL exit 3, name the checker, both totals and the new finding's place

#### Scenario: An old finding is not worse

- **WHEN** the reference already carries 5 findings and the index carries the same 5
- **THEN** `check` SHALL exit 0

#### Scenario: An unstaged change is not measured

- **WHEN** a file is edited and not staged
- **THEN** `check` SHALL not hand it to any checker

#### Scenario: A missing checker fails

- **WHEN** a selected checker's binary is not on `PATH`
- **THEN** `check` SHALL exit 4 and name the binary and its install line, and SHALL never skip it

### Requirement: Suppression comments are a checker, and their count cannot grow

The registry SHALL hold a checker `suppressions` for every language: it counts the comments that
silence another checker (`biome-ignore`, `eslint-disable`, `oxlint-disable`, `@ts-ignore`,
`@ts-expect-error`, `noqa`, `type: ignore`, `shellcheck disable`, `#[allow(`, `nolint`). It reads
one line at a time: a directive on a line of its own inside a block comment of several lines is
not seen, and one inside a string is counted. It is scored like every other
checker, so a file's count cannot rise above its reference. There is no allow syntax.

#### Scenario: A new suppression is worse

- **WHEN** a staged change adds `// biome-ignore lint/x: reason` to a file
- **THEN** `check` SHALL exit 3 and name `suppressions`, the file and the line

### Requirement: The contract checker judges a tool by behaviour

In a repository with a `qsm.json`, the registry SHALL select the checker `contract`. It builds the
binary by the project's own build command on each side, runs the probes of contracts 1 to 7 and 9
against it, and counts each broken scenario as one finding named by its contract and scenario. It
SHALL never compare a project file with the file `init` wrote.

#### Scenario: A changed lib file that keeps the behaviour passes

- **WHEN** the project rewrites its injected `lib/outcome.ts` and the binary still answers every
  probe
- **THEN** `contract` SHALL report no finding

#### Scenario: A broken envelope is worse

- **WHEN** a staged change makes `nope --json` print two lines
- **THEN** `check` SHALL exit 3 and name `contract`, contract 2 and the call

### Requirement: Doctor names every checker of the selected languages

`qsm-stack doctor` SHALL probe the binary of every checker the repository's languages select and
report one row each: present, or missing with its install line. It SHALL end `missing` when any is
absent.

#### Scenario: A missing checker is named

- **WHEN** `oxlint` is neither in the project's `node_modules/.bin` nor on `PATH` in a TypeScript
  project
- **THEN** `doctor --json` SHALL exit 4 and `data.checks` SHALL hold the row
  `{"check":"oxlint","present":false,…}` with its install line

### Requirement: Init is three pure steps behind two doors

`init` SHALL be `questions(repo, answers)`, `plan(answers)` and `apply(plan)`. `questions` returns
every question still open: an id, a kind (`one` or `many`), the options with a reason each, and the
option detection recommends. It SHALL ask about every choice: the directory's use (a new project or
an existing one), the languages, the profile, what a language's code runs on, the gates, the
harnesses the project runs under (Claude Code, T3 Code, OpenCode, and Pi marked unverified), whether
the git hooks are installed, and, for every file `init` would write that exists with other content,
what to do with it: `keep`, `replace`, and `merge` where the file has a defined merge (a JSON object
gains the keys it lacks, a `.gitignore` the lines it lacks). A question that depends on an earlier
answer is asked once that answer is given, so `questions` is asked again until it returns none.
`plan` returns the list of actions. `apply` runs them and reports one result per action. The agent
door is `init questions --json` and `init apply --answers <file>`. A missing answer SHALL be a
`usage` outcome naming the question ids and SHALL never be a default. An answer outside its
question's options is `usage` too, and so is an id no question has, once no question is open.

#### Scenario: A missing answer is named, not defaulted

- **WHEN** `init apply --answers a.json` runs and `a.json` lacks the answer `profile`
- **THEN** it SHALL exit 2, the message SHALL hold `profile`, and no file SHALL have changed

#### Scenario: An existing file is a question

- **WHEN** the directory holds a `package.json` that differs from the one `init` would write
- **THEN** `init questions` SHALL hold a question `file:package.json` with the options `keep`,
  `replace` and `merge`

#### Scenario: An existing git hook is a question

- **WHEN** the repository has a `pre-commit` hook of its own and the answer `git-hooks` is
  `install`
- **THEN** `init questions` SHALL hold a question `git-hook:pre-commit` with the options `append`
  and `leave`, and `leave` SHALL leave the hook's bytes as they were

#### Scenario: A second run changes nothing

- **WHEN** `init apply` runs twice with the same answers
- **THEN** the second run SHALL exit 0 and report every action as `unchanged` or `kept`: nothing
  is created, replaced or merged

### Requirement: Init creates a project that keeps the contracts

For a new project `init apply` SHALL write: the shared lib files, which the project owns from then
on; the TUI kit; a `qsm.json` with one binary and the verb `doctor`; the configs of the chosen
languages and profile; the repository's gate selection; and, when chosen, the git hooks and the
harness wiring. Harness wiring SHALL live in one named file per harness and SHALL be written only
for a chosen harness: `opencode.json` for OpenCode, `.pi/extensions/hook-kit.ts` for Pi. Where a
person is present to be asked (OpenCode, Pi) the project's guard is built with the profile that
asks; elsewhere with the one that denies what it cannot verify. What a harness leaves to the person
is said once in what `init apply` prints. The created project SHALL build, and `qsm-stack check`
SHALL pass on its first commit and on an unchanged tree after it.

#### Scenario: A new TypeScript CLI project passes

- **WHEN** `init apply` creates a TypeScript project in an empty directory, and it is built and
  committed
- **THEN** `qsm-stack check` SHALL exit 0 there

### Requirement: The git hooks run the gates and the guard keeps them in the loop

`qsm-stack hook <pre-commit|pre-push>` SHALL run the comparison at that point: the index against
`HEAD` at a commit, and at a push the tip of each pushed ref against what the remote holds for
it. Before the check at
a commit it SHALL apply every checker's safe fix to staged files that carry no unstaged change. The
guard, built by hook-kit from qsm-stack's one rule file, SHALL hold only rules that protect the
checks. It SHALL deny `git commit` and `git push` with `--no-verify` or `-n` (commit), a
`core.hooksPath` override (`git -c` or `git config`), a command that sets `QSM_STACK_ALLOW` (as a
prefix, by `export`, or through `env`), and any command its parser cannot read or whose name is
not a literal.

#### Scenario: A bypass is denied

- **WHEN** the guard receives a PreToolUse event whose command is `git commit --no-verify -m x`
- **THEN** it SHALL answer deny and name the rule

#### Scenario: A command the parser cannot read is denied

- **WHEN** the guard receives a command that does not parse
- **THEN** it SHALL answer deny

### Requirement: The session-stop gate blocks a worsened tree, capped

The stop gate SHALL be reached through a hook-kit Stop rule, which calls `qsm-stack session stop`. A
SessionStart rule calls `qsm-stack session start`, which records `HEAD` as the commit the session
started at. The stop gate compares the index against that commit; a session with no recorded start
records it at its first stop and compares nothing then. When a measured checker is worse it SHALL
block the stop and name the checker and the findings, at most 3 times per session; a missing or
unmeasured checker is a warning there and never a block.

#### Scenario: A worse tree blocks the stop

- **WHEN** a session staged a change with a new finding and the Stop event arrives
- **THEN** the gate SHALL answer block with the checker's name

#### Scenario: The fourth block is not given

- **WHEN** the gate has blocked the same session 3 times
- **THEN** the next Stop SHALL pass with a warning
