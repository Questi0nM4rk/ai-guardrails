import { resolve } from "node:path";
import type { CommandRunner } from "@/infra/command-runner";
import type { LintIssue } from "@/models/lint-issue";
import type { LinterRunner, RunOptions } from "@/runners/types";
import { applyFingerprints } from "@/utils/apply-fingerprints";
import { GuardrailsError } from "@/utils/errors";
import { safeParseJson } from "@/utils/parse";

interface GolangciIssue {
  FromLinter: string;
  Text: string;
  Pos: {
    Filename: string;
    Line: number;
    Column: number;
  };
}

interface GolangciOutput {
  Issues: GolangciIssue[] | null;
}

function isGolangciOutput(value: unknown): value is GolangciOutput {
  return typeof value === "object" && value !== null && "Issues" in value;
}

/**
 * Parse golangci-lint JSON output into raw issues without fingerprints.
 * Handles null Issues array (no issues found).
 */
export function parseGolangciOutput(
  json: string,
  projectDir: string
): Omit<LintIssue, "fingerprint">[] {
  if (json.trim() === "") return [];
  const parsed = safeParseJson(json);
  if (!isGolangciOutput(parsed)) {
    throw new GuardrailsError(
      "AG_LINTER_OUTPUT_UNPARSEABLE",
      "golangci-lint stdout is not its JSON report, so its issues cannot be read. " +
        "Run `golangci-lint run --output.json.path=stdout ./...` to see what it prints."
    );
  }

  const rawIssues = parsed.Issues;
  if (!rawIssues) return [];

  return rawIssues
    .filter((issue) => issue.Pos?.Filename)
    .map((issue) => {
      const rule = `golangci-lint/${issue.FromLinter}`;
      const file = resolve(projectDir, issue.Pos.Filename);

      return {
        rule,
        linter: "golangci-lint",
        file,
        line: issue.Pos.Line,
        col: issue.Pos.Column,
        message: issue.Text,
        severity: "error" as const,
      };
    });
}

/**
 * Detect golangci-lint version and choose the appropriate JSON output flags.
 * v1.64+ uses --output.json.path=stdout and sends its text report to /dev/null so
 * stdout carries only the JSON (no text, no stats); older versions use --out-format=json.
 */
async function detectVersionFlag(
  commandRunner: CommandRunner,
  cwd: string
): Promise<string[]> {
  const result = await commandRunner.run(["golangci-lint", "--version"], { cwd });
  const match = /(\d+)\.(\d+)/.exec(result.stdout);
  const major = Number.parseInt(match?.[1] ?? "0", 10);
  const minor = Number.parseInt(match?.[2] ?? "0", 10);
  const isV164Plus = major > 1 || (major === 1 && minor >= 64);
  return isV164Plus
    ? [
        "--output.json.path=stdout",
        "--output.text.path=/dev/null",
        "--show-stats=false",
      ]
    : ["--out-format=json"];
}

let cachedVersionFlagPromise: Promise<string[]> | undefined;

async function getVersionFlag(
  commandRunner: CommandRunner,
  cwd: string
): Promise<string[]> {
  if (cachedVersionFlagPromise === undefined) {
    cachedVersionFlagPromise = detectVersionFlag(commandRunner, cwd);
  }
  return cachedVersionFlagPromise;
}

/** Reset the version flag cache. Exported for test isolation. */
export function resetVersionFlagCache(): void {
  cachedVersionFlagPromise = undefined;
}

export const golangciLintRunner: LinterRunner = {
  id: "golangci-lint",
  name: "golangci-lint",
  configFile: ".golangci.yml",
  installHint: {
    description: "Go meta-linter",
    brew: "brew install golangci-lint",
    go: "go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest",
  },

  async isAvailable(commandRunner: CommandRunner): Promise<boolean> {
    const result = await commandRunner.run(["golangci-lint", "--version"]);
    return result.exitCode === 0;
  },

  async run(opts: RunOptions): Promise<LintIssue[]> {
    const { projectDir, commandRunner, fileManager } = opts;
    const jsonFlags = await getVersionFlag(commandRunner, projectDir);
    const result = await commandRunner.run(
      ["golangci-lint", "run", ...jsonFlags, "./..."],
      { cwd: projectDir }
    );
    const raw = parseGolangciOutput(result.stdout, projectDir);
    return applyFingerprints(raw, projectDir, fileManager);
  },
};
