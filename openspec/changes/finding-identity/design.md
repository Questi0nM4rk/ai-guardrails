# Design

## Decisions

1. `Finding` becomes `{ identity, message?, locations }`. `at(identity, path, …)` gains an optional
   message; `describeFinding` prints `message ?? identity`.
2. Each parser that reads a rule id passes it as the identity and the rest as the message:
   `sarifFinding` (`ruleId`), golangci-lint (`FromLinter`, plus the rule code when `Text` starts
   with one: `staticcheck SA1019`, `gosec G101`, `revive var-naming`, `govet printf`; the rest of
   the text is the message), ruff and pyright (`code`/`rule`), bandit (`test_id`), semgrep
   (`check_id`, already), markdownlint (`MDnnn`), clippy (`code`), oxlint (`code`). The text and
   compiler parsers stay as they are.
3. The result store's format version goes up by one, so no stored tally with an old identity is
   compared with a new one.
