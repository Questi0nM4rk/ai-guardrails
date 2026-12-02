// The contract between a checker's output parser and the tree comparison that consumes it.

import { arrayOf, num, recordOf, recordsOf, str, type Rec } from "./json.ts";
import { ruleIdOf } from "./rule-packs.ts";

/** Where a finding sits, as the tool printed it. */
export interface Location {
  path: string;
  line?: number;
  column?: number;
}

/** One finding. */
export interface Finding {
  identity: string;
  message?: string;
  locations: readonly Location[];
}

/** A tool's findings for one side. */
export interface Tally {
  total: number;
  byPath?: Readonly<Record<string, number>>;
  findings?: readonly Finding[];
}

export function location(path: string, line?: unknown, column?: unknown): Location {
  const out: Location = { path };
  if (typeof line === "number" && Number.isFinite(line)) {
    out.line = line;
  }
  if (typeof column === "number" && Number.isFinite(column)) {
    out.column = column;
  }
  return out;
}

/** A finding at one place, or with no place when the tool named no file —
 * which drops the whole side's per-file detail in `tallyOf`, on purpose. */
export function at(
  identity: string,
  path: unknown,
  line?: unknown,
  column?: unknown,
  message?: string,
): Finding {
  const locations =
    typeof path === "string" && path.length > 0 ? [location(path, line, column)] : [];
  if (identity === "") {
    return { identity: message?.trim() ?? "", locations };
  }
  const text = message?.trim();
  return text === undefined || text === ""
    ? { identity, locations }
    : { identity, locations, message: `${identity} ${text}` };
}

/** The tally of a side from its findings. */
export function tallyOf(findings: readonly Finding[], statedTotal?: number): Tally {
  const total = statedTotal ?? findings.length;
  if (total !== findings.length) {
    return { total };
  }
  const byPath: Record<string, number> = {};
  for (const finding of findings) {
    if (finding.locations.length === 0) {
      return { total };
    }
    for (const path of new Set(finding.locations.map((l) => l.path))) {
      if (path.length === 0) {
        return { total };
      }
      byPath[path] = (byPath[path] ?? 0) + 1;
    }
  }
  return { total, byPath, findings };
}

export function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return null;
  }
}

export function jsonArray(text: string): readonly unknown[] | null {
  return arrayOf(parseJson(text));
}

export function jsonObject(text: string): Rec | null {
  return recordOf(parseJson(text));
}

/**
 * One finding per line matching `pattern`, whose groups name, in order, the path, the line, the
 * optional column, and the identity text.
 */
export function tallyLines(
  output: string,
  pattern: RegExp,
  exitCode: number,
  cleanExits: readonly number[] = [0],
): Tally | null {
  const findings: Finding[] = [];
  for (const line of output.split("\n")) {
    const m = line.match(pattern);
    if (m) {
      findings.push(
        at(str(m[4]).trim(), m[1], Number(m[2]), m[3] === undefined ? undefined : Number(m[3])),
      );
    }
  }
  if (findings.length === 0 && !cleanExits.includes(exitCode)) {
    return null;
  }
  return tallyOf(findings);
}

export function tallyJsonArray(stdout: string, toFinding: (item: Rec) => Finding): Tally | null {
  const parsed = recordsOf(parseJson(stdout));
  if (parsed === null) {
    return null;
  }
  return tallyOf(parsed.map((item) => toFinding(item)));
}

/** shellmetrics prints a per-function metrics table; count rows whose CCN
 * exceeds the threshold. Total only: the table names no file per row. */
export function countShellMetrics(output: string, threshold: number): number | null {
  const lines = output.split("\n");
  const header = lines.find((line) => /\bCCN\b/i.test(line));
  if (header === undefined) {
    return null;
  }
  const ccnIndex = header
    .trim()
    .split(/\s+/)
    .findIndex((col) => /^CCN$/i.test(col));
  if (ccnIndex === -1) {
    return null;
  }
  let count = 0;
  for (const line of lines) {
    if (line === header) {
      continue;
    }
    // A function row holds a whole-number CCN; the per-file and total tables
    // put a decimal average (NLOC avg 42.00) in that column.
    const cell = line.trim().split(/\s+/)[ccnIndex] ?? "";
    if (/^\d+$/.test(cell) && Number(cell) > threshold) {
      count += 1;
    }
  }
  return count;
}

export const UNFORMATTED = "unformatted";

/** Non-empty lines that are listed file paths (`shfmt -l`): one drifted file per line. */
export function countFileList(stdout: string, stderr: string, exitCode: number): Tally | null {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0 && exitCode > 1) {
    return null;
  }
  if (lines.length === 0 && exitCode !== 0 && stderr.trim().length > 0) {
    return null;
  }
  return tallyOf(lines.map((path) => at(UNFORMATTED, path)));
}

function sarifFinding(result: Rec): Finding {
  const physical = recordOf(recordsOf(result.locations)?.[0]?.physicalLocation);
  const uri = str(recordOf(physical?.artifactLocation)?.uri).replace(/^file:\/\//, "");
  const region = recordOf(physical?.region);
  return at(
    str(result.ruleId),
    uri,
    num(region?.startLine),
    num(region?.startColumn),
    str(recordOf(result.message)?.text),
  );
}

/** SARIF 2.x: `runs[].results`. */
export function countSarif(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const runs = recordsOf(jsonObject(stdout)?.runs);
  if (runs === null) {
    return null;
  }
  const findings: Finding[] = [];
  for (const run of runs) {
    findings.push(...(recordsOf(run.results)?.map((r) => sarifFinding(r)) ?? []));
  }
  return tallyOf(findings);
}

/**
 * The native failure a semgrep scan hit, if any: a rule `Timeout` — which Semgrep
 * labels a warning — or a fatal scan error. Both make a scan that returned findings
 * an incomplete measurement. Other warning kinds retain their treatment.
 */
function semgrepFailedError(parsed: Rec | null): Rec | undefined {
  return recordsOf(parsed?.errors)?.find(
    (error) => error.type === "Timeout" || error.level !== "warn",
  );
}

/**
 * Why a semgrep run gave no reading: under `--json --quiet` semgrep prints nothing on stderr and
 * names the cause in its JSON `errors` (an HTTP 401 for a rejected token, measured on 1.153.1), or
 * hits a native timeout Semgrep labels a warning. The classification is shared with counting, so
 * a scan semgrep did not finish is never read as findings.
 */
export function semgrepFailure(stdout: string): string | undefined {
  const failure = semgrepFailedError(jsonObject(stdout));
  if (failure === undefined) {
    return undefined;
  }
  const message = str(failure.message).trim();
  return message === "" ? str(failure.type) : message;
}

/** semgrep --json: `results` with check_id, path, start.line/col. A native failure — a rule
 * `Timeout`, even one reported at warning level with findings, or a fatal scan error — rejects
 * the output however many findings it holds; complete output at a findings exit code is measured. */
export function countSemgrep(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const parsed = jsonObject(stdout);
  const results = recordsOf(parsed?.results);
  if (results === null || semgrepFailedError(parsed) !== undefined) {
    return null;
  }
  return tallyOf(
    results.map((r) => {
      const start = recordOf(r.start) ?? {};
      return at(
        ruleIdOf(str(r.check_id)),
        r.path,
        num(start.line),
        num(start.col),
        str(recordOf(r.extra)?.message),
      );
    }),
  );
}

/** For a per-file check whose only signal is the exit code. */
export function countNonZeroExits(_stdout: string, _stderr: string, exitCode: number): number {
  return exitCode === 0 ? 0 : 1;
}
