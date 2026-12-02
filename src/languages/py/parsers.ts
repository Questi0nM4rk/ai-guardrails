// The parsers of the py checkers: each reads one tool's output into a tally.

import { num, recordOf, recordsOf, str } from "../../engine/json.ts";
import {
  at,
  tallyOf,
  jsonObject,
  tallyLines,
  tallyJsonArray,
  UNFORMATTED,
  type Finding,
  type Tally,
} from "../../engine/findings.ts";

/** ruff --output-format json: code, message, filename, location.row/column. */
export function countRuff(stdout: string): Tally | null {
  return tallyJsonArray(stdout, (r) => {
    const loc = recordOf(r.location) ?? {};
    return at(str(r.code), r.filename, num(loc.row), num(loc.column), str(r.message));
  });
}

/**
 * `ruff format --check`: newer ruff prints `unformatted: ...` then a `--> path:line:col` locator
 * per drifted file plus a summary count; older ruff prints `Would reformat: path`.
 */
export function countRuffFormat(stdout: string, stderr: string, exitCode: number): Tally | null {
  const output = `${stdout}\n${stderr}`;
  const findings: Finding[] = [];
  let pending = false;
  for (const line of output.split("\n")) {
    const old = line.match(/^Would reformat: (.+)$/);
    if (old) {
      findings.push(at(UNFORMATTED, old[1]?.trim()));
    } else if (line.startsWith("unformatted:")) {
      pending = true;
    } else if (pending) {
      const loc = line.match(/-->\s*(.+?):(\d+):(\d+)\s*$/);
      if (loc) {
        findings.push(at(UNFORMATTED, loc[1], Number(loc[2]), Number(loc[3])));
      }
      pending = false;
    }
  }
  const summary = output.match(/(\d+) files? would be reformatted/);
  if (summary) {
    return tallyOf(findings, Number(summary[1]));
  }
  if (findings.length === 0 && exitCode !== 0 && !/left unchanged|already formatted/.test(output)) {
    return null;
  }
  return tallyOf(findings);
}

/** vulture: `path:line: unused ... (NN% confidence)`, exits 3 on findings. */
export function countVulture(stdout: string, _stderr: string, exitCode: number): Tally | null {
  return tallyLines(stdout, /^(\S+):(\d+):()\s*(.*)$/, exitCode, [0, 3]);
}

/** pyright --outputjson: `generalDiagnostics`, zero-based range. */
export function countPyright(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const diagnostics = recordsOf(jsonObject(stdout)?.generalDiagnostics);
  if (diagnostics === null) {
    return null;
  }
  return tallyOf(
    diagnostics.map((d) => {
      const start = recordOf(recordOf(d.range)?.start) ?? {};
      const line = num(start.line);
      const column = num(start.character);
      return at(
        str(d.rule),
        d.file,
        line === undefined ? undefined : line + 1,
        column === undefined ? undefined : column + 1,
        str(d.message),
      );
    }),
  );
}

/** bandit -f json: `results` with test_id, issue_text, filename, line_number. */
export function countBanditJson(stdout: string, _stderr: string, _exitCode: number): Tally | null {
  const results = recordsOf(jsonObject(stdout)?.results);
  if (results === null) {
    return null;
  }
  return tallyOf(
    results.map((r) =>
      at(str(r.test_id), r.filename, num(r.line_number), undefined, str(r.issue_text)),
    ),
  );
}
