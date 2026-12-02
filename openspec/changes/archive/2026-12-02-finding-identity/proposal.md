# A finding is its rule, not its wording

## Why

`check` matches a finding of the reference with one of the shipped side by its identity and its
files. The identity is the tool's message, often with the rule id in front (`forbidigo use of
fmt.Println ...`). When a project rewrites a rule's message in its own config (the `msg` of a
forbidigo pattern in `.golangci.json`), every existing finding of that rule gets a new identity,
and the gate reports them as new: `worse` for a change that touched no code. The owner chose to
match by the rule and the place.

## What changes

- A `Finding` keeps the rule id apart from the message. Where the tool names a rule (golangci-lint
  `FromLinter`, SARIF `ruleId`, ruff, bandit, semgrep, markdownlint, oxlint, pyright, clippy and
  the other JSON parsers), the identity is the rule id alone; the message is kept to print.
- Where the tool names no rule (compiler errors of `go build`, `bun check`, the text parsers), the
  message stays the identity: no config rewords it.

## What does not change

- Counts, `worse:` and `better:` by file, and what a finding prints.

## Critiques

- Devil's advocate: by rule alone, a fix of one `no-unused-vars` and a new one in the same file
  offset each other. Kept: the file's count is the same, and the gate never claimed to judge two
  findings of one rule in one file apart; a new one in another file is still worse.
- Scope sniper: the store's cached tallies hold the old identities; the store key includes the
  parser, so the change bumps the store version once instead of migrating entries.
