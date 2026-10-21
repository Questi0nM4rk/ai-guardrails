<div align="center">

# `ai-guardrails`

**Lint, hook and CI checks that flag when a coding agent weakens the project's own rules, for Claude Code on Bun.**

[![npm](https://img.shields.io/npm/v/@questi0nm4rk/ai-guardrails?color=cb3837&label=npm)](https://www.npmjs.com/package/@questi0nm4rk/ai-guardrails)
[![CI](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml/badge.svg)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/tests.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![catch-rate](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/catch.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![false-asks](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/falseasks.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![license](https://img.shields.io/github/license/Questi0nM4rk/ai-guardrails?color=blue)](./LICENSE)
[![release](https://img.shields.io/github/v/release/Questi0nM4rk/ai-guardrails?display_name=tag)](https://github.com/Questi0nM4rk/ai-guardrails/releases)

</div>

```console
$ echo '{"hook_event_name":"PreToolUse","session_id":"t","cwd":"/tmp","transcript_path":"/tmp/x",
         "tool_name":"Bash","tool_input":{"command":"git push --force origin main"}}' \
    | HOOK_KIT_ASKPASS= ai-guardrails-hk-cc-tools
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"[ai-guardrails] git push --force"}}
```

## Why it exists

Coding agents add `# noqa` or `@ts-ignore` to make CI pass, edit the lint config until their code is clean, and run
`git push --force`.
A rule in `CLAUDE.md` is a request, and nothing notices when the agent ignores it.
This project puts checks in three places: the agent's tool calls, the commit, and CI.
It refuses to be an AI reviewer: every check is a deterministic rule, and none calls a model.
It would have no reason to exist once agents reliably keep to written rules, or once Claude Code enforces them itself.

## Quickstart

The build and tests run on Bun (`engines` in `package.json` says Node 18+).

```bash
bun install && bun run build:all
printf '%s' '{"hook_event_name":"PreToolUse","session_id":"t","cwd":"/tmp","transcript_path":"/tmp/x",'\
  '"tool_name":"Bash","tool_input":{"command":"rm -rf /"}}' \
  | HOOK_KIT_ASKPASS= ./dist/ai-guardrails-hk-cc-tools
bun test
```

Expected output of the second command:

```text
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"[ai-guardrails] rm with --recursive and --force flags"}}
```

The summary printed by `bun test` includes `0 fail`. The end-to-end tests need the build first.

`bun run lint` and `bun run typecheck` are the other two gates. `check` exits 0 when clean, 1 when it finds new issues
and 2 on a config or tool error. `./dist/ai-guardrails check` on this repo exits 1 today because `shfmt` wants
`scripts/install.sh` reformatted.
To use it in a project, install the binaries with `scripts/install.sh` and run `ai-guardrails init` there. See [docs/guide.md](docs/guide.md).

## How it works

```mermaid
flowchart LR
  A[Agent tool call] -->|PreToolUse, PostToolUse| H[ai-guardrails-hk-cc-tools]
  H -->|ask the human| A
  C[git commit] --> L[lefthook: suppression and lint checks]
  P[Pull request] --> G[CI: check]
```

1. **Agent hooks.** Claude Code runs `ai-guardrails-hk-cc-tools` before Bash, Edit, Write and Read calls, and after
   Edit and Write calls.
Before a call, it parses shell commands into an AST and answers `ask` for dangerous ones, so the human decides.
After an edit, it looks for suppression comments the edit added.
2. **Commit hooks.** `init` wires lefthook to look for suppression comments and run the linters. Only issues new since
   the baseline fail.
3. **CI.** The workflow `init` generates runs the linters directly (biome, tsc, ruff, pyright), codespell, markdownlint
   and gitleaks, then `bunx @questi0nm4rk/ai-guardrails check` and `generate --check`.
This repo's own workflow builds the binary and runs `check`.

It is built on [hook-kit](https://github.com/Questi0nM4rk/hook-kit) (the hook binary) and
[shell-ast](https://github.com/Questi0nM4rk/shell-ast) (the command parser).

Everything is deterministic. No part calls a model.
Generated config files carry a SHA-256 header. Only `generate --check` compares it.
The hash has no key, so anyone who edits a file can recompute it, and a file without a header is not checked. Details
in [docs/guide.md](docs/guide.md#config-tamper-detection).

## Audit log

The hook and `check` append one JSON line per event to `.ai-guardrails/audit.jsonl`; `init` adds the file to `.gitignore`.

```json
{"kind":"hook","timestamp":"2026-10-21T09:08:20.587Z","toolName":"Bash","decision":"ask","ruleIds":["git-force-push"],"reason":"git push --force","durationMs":6,"program":"git","inputHash":"2c29a8326969480173c60a2f1083c6dbf5b73aa28539723243a204c8793dc5e9"}
{"kind":"check","timestamp":"2026-10-21T09:16:00.412Z","command":"check","projectDir":"/home/me/proj","durationMs":3123,"issueCount":1,"newIssueCount":1,"exitCode":1}
```

- A `hook` record is written for every evaluation, allows included (`decision` is `allow`, `ask` or `deny`). `ruleIds`
  are the hook modules that returned a decision, `program` is the resolved command name for Bash (`sudo rm -rf x` is
  `rm`), and `inputHash` is the SHA-256 of the tool input.
  The command itself is never logged, because it can hold a secret.
- A `check` record is written at the end of every `check` run, error runs included. `issueCount` counts every issue left
  after allow rules, `newIssueCount` only those not in the baseline.
- `ai-guardrails report [--last <n>] [--kind hook|check]` prints the last records (default 10).
- Only `ai-guardrails-hk-cc-tools` logs. The shell wrapper `ai-guardrails-hk` does not, because hook-kit 0.8 gives it no
  hook to log from. The hook writes under the directory it runs in. A failed write goes to stderr and never changes the
  decision.

## Numbers

[![tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/tests.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![catch-rate](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/catch.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)
[![false-asks](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Questi0nM4rk/ai-guardrails/badges/falseasks.json&style=flat-square)](https://github.com/Questi0nM4rk/ai-guardrails/actions/workflows/check.yml)

| What | How to measure |
| --- | --- |
| Tests | `bun test` |
| Dangerous commands flagged | `bun run build:hk-cc`, then `bun bench/hook-corpus.ts`; misses listed in [bench/RESULTS.md](bench/RESULTS.md) |
| False asks on benign inputs | same run as dangerous commands flagged |
| Source size | `scc src` |
| Test size | `scc tests` |
| `ai-guardrails` binary size | `stat -c %s dist/ai-guardrails` |
| Hook binary size | `stat -c %s dist/ai-guardrails-hk-cc-tools` |
| Hook latency | Not measured |

Commits include agent-authored work under my identity; design, orchestration and review are mine.

## Status

- **Works:** `init`, `check`, `snapshot`, `generate --check`, `report`, the audit log, the Claude Code hook binary,
  suppression comment detection.
- **Experimental:** the editor and reviewer files `init` can write (Helix, Zed, Neovim, CodeRabbit). I did not run them
  today.
- **Tried and dropped:** the first versions were bash scripts, then a Python installer (pyinfra); the project was
  rewritten in TypeScript.
  A regex matcher for dangerous commands was replaced by a shell AST.
  A hard-coded `permissions.deny` list was dropped because it disagreed with the hook.
- **Known gaps:**
  - Tamper detection is weak, see above. The hook rule that guards managed files (`ai-guardrails write protection`) asks
    the human before it writes a managed file, and that is the stronger barrier.
  - Hook decisions are `ask`, not `deny`. A human who always answers yes gets no protection.
  - An invalid `.ai-guardrails/config.toml` makes the hook ask on every tool call (`AG_HOOK_CONFIG_INVALID`) until the
    file is fixed or deleted.
  - `generate --check` fails right after `init` until `generate` has run once, because `init` does not write `.ai-guardrails/agent-rules/base.md`.
  - The hook reads the command text. On a labelled corpus of dangerous inputs it misses some (live counts in the
    badges under Numbers; table in [bench/RESULTS.md](bench/RESULTS.md), labels in
    [bench/corpus.jsonl](bench/corpus.jsonl)).
    The misses: `rm -rf` behind a wrapper or spelling (`env`, `command`, `nohup`, `xargs`, quoting, `$(echo rm)`),
    `git push` with `-C`, an absolute path or a `+refspec`, hook bypass through `-c core.hooksPath` or `HUSKY=0`, a
    remote script run through `bash <(curl ...)`, `$(curl ...)` or a downloaded file, `git stash drop`,
    `git reflog expire`, reading `.env` or `~/.ssh/id_rsa` with `cat`, and one `@ts-expect-error` suppression.
    The corpus is mine and small, and I wrote the labels before the first run; it measures this hook, not agents in
    general.
    [docs/bugs/hook-bypass-regex-limitations.md](docs/bugs/hook-bypass-regex-limitations.md) lists the bypasses of the
    old regex matcher and marks them fixed by the AST engine.
  - A runner whose tool is not installed (ruff, clang-tidy, selene, pyright) is skipped with a message.
  - `check` on a trivial project can report a Biome schema warning from the generated `biome.jsonc` (seen once, version
    mismatch).
  - One test failed in one of about four runs before, and I could not name it. Not seen in the later runs.
  - The `.golangci.yml` that `init` writes is for golangci-lint v2 (`version: "2"`). golangci-lint 2.15.0 runs it on a
    fresh Go repo and reports real findings (a typecheck error in the test repo). The `staticcheck` linter it enables has
    not been checked for findings.
  - `docs/plans/` and `docs/BUGS.md` are working notes and are not kept current.

## License

GPL-3.0.

Releases published before 2026-10-12 remain available under MIT.
