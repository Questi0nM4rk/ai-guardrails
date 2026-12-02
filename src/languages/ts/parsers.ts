// The parsers of the ts checkers: each reads one tool's output into a tally.

import { arrayOf, num, recordOf, recordsOf, str, type Rec } from "../../engine/json.ts";
import {
  at,
  tallyOf,
  jsonObject,
  tallyLines,
  type Finding,
  type Tally,
} from "../../engine/findings.ts";

/** `oxlint --format json`: each diagnostic names its code, message, filename and label spans. */
export function countOxlint(stdout: string): Tally | null {
  const diagnostics = recordsOf(jsonObject(stdout)?.diagnostics);
  if (diagnostics === null) {
    return null;
  }
  return tallyOf(
    diagnostics.map((d) => {
      const span = recordOf(recordsOf(d.labels)?.[0]?.span);
      return at(str(d.code), d.filename, num(span?.line), num(span?.column), str(d.message));
    }),
  );
}

/** tsc --pretty false: one `path(line,col): error TSxxxx: message` per
 * diagnostic. */
export function countTsc(stdout: string, stderr: string, exitCode: number): Tally | null {
  return tallyLines(`${stdout}\n${stderr}`, /^(.+?)\((\d+),(\d+)\): error (TS\d+: .*)$/, exitCode);
}

const UNUSED_FILE = "unused file";

function knipIssue(issue: Rec, findings: Finding[]): void {
  const file = str(issue.file);
  for (const [type, value] of Object.entries(issue)) {
    for (const item of recordsOf(value) ?? []) {
      const name = str(item.name);
      if (type === "files") {
        findings.push(at(UNUSED_FILE, name));
      } else {
        findings.push(at(`${type} ${name}`.trimEnd(), file, num(item.line), num(item.col)));
      }
    }
  }
}

function knipUnusedFile(file: unknown): Finding {
  return at(UNUSED_FILE, typeof file === "string" ? file : str(recordOf(file)?.name));
}

/** knip --reporter json: top-level `files` are unused files; `issues` entries
 * carry arrays per issue type, one item per finding. */
export function countKnip(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const parsed = jsonObject(stdout);
  const files = arrayOf(parsed?.files);
  const issues = recordsOf(parsed?.issues);
  if (files === null && issues === null) {
    return null;
  }
  const findings: Finding[] = (files ?? []).map(knipUnusedFile);
  for (const issue of issues ?? []) {
    knipIssue(issue, findings);
  }
  return tallyOf(findings);
}

/**
 * dependency-cruiser --output-type json: breaches live in `summary.error` + `summary.warn` (info
 * stays advisory); identity is the rule name alone.
 */
/** Whether a cruise actually read the tree it was pointed at. */
function scanReadTheTree(summary: Rec): boolean {
  const cruised = num(summary.totalCruised) ?? 0;
  if (cruised === 0) {
    return false;
  }
  return cruised === 1 || (num(summary.totalDependenciesCruised) ?? 0) > 0;
}

export function countDepcruise(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const summary = recordOf(jsonObject(stdout)?.summary);
  if (summary === null || typeof summary.error !== "number") {
    return null;
  }
  if (!scanReadTheTree(summary)) {
    return null;
  }
  const total = summary.error + (num(summary.warn) ?? 0);
  const violations = (recordsOf(summary.violations) ?? []).map((v) => ({
    from: v.from,
    rule: recordOf(v.rule),
  }));
  const counted = violations.filter(
    (v) => v.rule?.severity === "error" || v.rule?.severity === "warn",
  );
  return tallyOf(
    counted.map((v) => at(str(v.rule?.name), v.from)),
    total,
  );
}

/** jscpd json report: the clone count from `statistics.total.clones`. The count alone is the
 * verdict: a clone has no identity that survives a rename or a move, so a tree that holds no more
 * clones than the reference is no worse. */
export function countJscpd(report: string, _stderr: string, _exitCode: number): Tally | null {
  const total = recordOf(recordOf(jsonObject(report)?.statistics)?.total);
  const clones = num(total?.clones);
  return clones === undefined ? null : { total: clones };
}
