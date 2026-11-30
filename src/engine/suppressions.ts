// The comments that silence another checker, counted like any finding: the registry's
// `suppressions` checker runs `qsm-stack suppressions <files>` on both sides of a comparison, so a
// file's count cannot rise above its reference. There is no allow syntax.

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { Tally } from "./findings.ts";

type CommentStyle = "slash" | "hash";

interface LanguageRules {
  readonly comment: CommentStyle;
  /** Matched against the whole line: a form that is code, or that only one language has. */
  readonly line: readonly RegExp[];
}

const SLASH_LINE = [
  /\/\/\s*@ts-ignore/,
  /\/\/\s*@ts-expect-error/,
  /\/\/\s*@ts-nocheck/,
  /(?:\/\/|\/\*)\s*eslint-disable/,
  /(?:\/\/|\/\*)\s*oxlint-disable/,
  /(?:\/\/|\/\*)\s*biome-ignore/,
];

const RULES: Readonly<Record<string, LanguageRules>> = {
  typescript: { comment: "slash", line: SLASH_LINE },
  python: {
    comment: "hash",
    line: [/#\s*noqa/, /#\s*type:\s*ignore/, /#\s*pylint:\s*disable/, /#\s*pyright:\s*ignore/],
  },
  rust: { comment: "slash", line: [/#!?\[allow\(/] },
  csharp: { comment: "slash", line: [/#pragma warning disable/, /\[SuppressMessage/] },
  shell: { comment: "hash", line: [/#\s*shellcheck\s+disable/] },
  go: { comment: "slash", line: [/\/\/\s*#nosec/] },
};

const LANGUAGE_OF: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".js": "typescript",
  ".jsx": "typescript",
  ".mjs": "typescript",
  ".cjs": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".py": "python",
  ".pyi": "python",
  ".rs": "rust",
  ".cs": "csharp",
  ".sh": "shell",
  ".bash": "shell",
  ".zsh": "shell",
  ".go": "go",
};

/** The file types the scanner reads; the registry selects the checker by them. */
export const SUPPRESSION_EXTENSIONS: readonly string[] = Object.keys(LANGUAGE_OF);

/** Directive words every linter family shares, read only inside a comment. */
const DIRECTIVES = ["nolint", "nocheck", "nosemgrep", "NOLINT"] as const;

/** The comment part of a line, or "" when it has none. A `//` right after `:` is a URL. */
function commentOf(line: string, style: CommentStyle): string {
  if (style === "hash") {
    const hash = line.indexOf("#");
    return hash === -1 ? "" : line.slice(hash + 1);
  }
  const block = /\/\*(.+?)\*\//.exec(line);
  if (block !== null) {
    return block[1] ?? "";
  }
  for (let from = 0; from < line.length;) {
    const slash = line.indexOf("//", from);
    if (slash === -1) {
      return "";
    }
    if (slash === 0 || line[slash - 1] !== ":") {
      return line.slice(slash + 2);
    }
    from = slash + 2;
  }
  return "";
}

interface Suppression {
  readonly file: string;
  readonly line: number;
  /** The pattern that matched: the finding's identity, so a moved comment is not a new one. */
  readonly pattern: string;
}

/** The language of a file with no extension, from its shebang: the registry hands the scanner
 * such a script when its interpreter is a covered one. */
function shebangLanguage(content: string): string {
  const first = content.slice(0, content.indexOf("\n") + 1);
  if (!first.startsWith("#!")) {
    return "";
  }
  return first.includes("python") ? "python" : "shell";
}

/** Every suppression comment in `content`, at most one per line. */
function scanSuppressions(file: string, content: string): Suppression[] {
  const extension = extname(file);
  const rules = RULES[extension === "" ? shebangLanguage(content) : (LANGUAGE_OF[extension] ?? "")];
  if (rules === undefined) {
    return [];
  }
  const found: Suppression[] = [];
  for (const [index, line] of content.split("\n").entries()) {
    const comment = commentOf(line, rules.comment);
    const pattern =
      rules.line.find((one) => one.test(line))?.source ??
      DIRECTIVES.find((word) => comment.includes(word)) ??
      null;
    if (pattern !== null) {
      found.push({ file, line: index + 1, pattern });
    }
  }
  return found;
}

/** The scan of `files` as one line per hit, `path<TAB>line<TAB>pattern`: a tab cannot be part of
 * what git calls a path without quoting, so a path with spaces reads whole. */
export function suppressionReport(files: readonly string[]): string {
  return files
    .flatMap((file) => scanSuppressions(file, readFileSync(file, "utf8")))
    .map((hit) => `${hit.file}\t${hit.line}\t${hit.pattern}`)
    .join("\n");
}

/** The report as the comparison's tally: a hit is identified by its pattern, never by its line. */
export function countSuppressions(report: string, exitCode: number): Tally | null {
  if (exitCode !== 0) {
    return null;
  }
  const byPath: Record<string, number> = {};
  const findings = report
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [path = "", at = "", pattern = ""] = line.split("\t");
      byPath[path] = (byPath[path] ?? 0) + 1;
      return { identity: pattern, locations: [{ path, line: Number(at) }] };
    });
  return { total: findings.length, byPath, findings };
}
