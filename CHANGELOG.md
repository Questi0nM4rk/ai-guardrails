# Changelog

## Unreleased

### Added

- Audit log. The Claude Code hook binary (`ai-guardrails-hk-cc-tools`) appends one `hook` record per evaluation to
  `.ai-guardrails/audit.jsonl`, allows included: tool, decision, the hook modules that fired, reason, duration, resolved
  program and the SHA-256 of the tool input (never the command).
  `check` appends a `check` record at the end of every run.
- `ai-guardrails report` shows both kinds of record and takes `--kind hook|check`.
- `init` adds `.ai-guardrails/audit.jsonl` to the target's `.gitignore`.
- `GuardrailsError` with stable codes; the first is `AG_HOOK_CONFIG_INVALID`.
- `bench/hook-corpus.ts` exits 1 when it catches fewer dangerous inputs or raises more false asks than
  `bench/RESULTS.md` at HEAD.
- `generate --check` step in the CI workflow template.

### Changed

- Upgraded `@questi0nm4rk/hook-kit` from ^0.3.0 to ^0.8.0. Decision kind `escalate` is now `ask`, and `evaluate()`
  returns an outcome (`terminal` plus annotations). The shell wrapper now prints the rule label
  (`[ai-guardrails] needs review: ...`).
  Hook corpus: 49/70 to 54/70 dangerous inputs caught, 0/59 false asks before and after.
- The hook binary is built from `src/hook-cc.ts` (hook-kit's adapter plus the audit log) instead of `hook-kit build`,
  in `build:hk-cc` and in `scripts/build-hk-binaries.ts`.
- An invalid `.ai-guardrails/config.toml` now makes the hook ask on every tool call with the code
  `AG_HOOK_CONFIG_INVALID`, the file and the fix. It used to print a line and continue with no protected paths. A
  missing file still means defaults.
- `init` writes `.golangci.yml` (golangci-lint v2, staticcheck enabled), registered with `generate --check`, instead
  of a `staticcheck.conf` that no runner read. The flag `--no-staticcheck` is now `--no-golangci`.
- `generate --check` validates only the generators of the detected languages. It used to demand `ruff.toml` and
  `biome.jsonc` in every repo.
- `check` computes its exit code in one place (0 clean, 1 new issues, 2 config or tool error).

### Removed

- The `@questi0nm4rk/shell-ast` ^0.2.1 pin. It is replaced by a direct `@questi0nm4rk/shell-ast` ^0.7.0 dependency,
  imported by the audit log (`src/check/audit.ts`) and the destructive-rm rule
  (`src/check/rules/groups/destructive-rm.ts`).
- `DANGEROUS_DENY_GLOBS`, `collectDenyGlobs`, `RuleGroup.denyGlobs` and the per-group glob arrays: the Claude settings
  generator stopped writing `permissions.deny` and nothing read them.
- The `staticcheck.conf` generator and init module.
