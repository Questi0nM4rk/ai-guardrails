// The parsers of the rust checkers: each reads one tool's output into a tally.

import { num, recordOf, recordsOf, str, type Rec } from "../../engine/json.ts";
import { at, tallyOf, jsonObject, type Finding, type Tally } from "../../engine/findings.ts";

/**
 * Warnings count whatever their source; at error level only clippy-coded records count, since an
 * E-coded compile error is a broken build, not a finding.
 */
function isClippyFinding(record: Rec, message: Rec | null): boolean {
  if (record.reason !== "compiler-message") {
    return false;
  }
  const level = message?.level;
  const code = recordOf(message?.code)?.code;
  if (level === "warning") {
    return code !== undefined;
  }
  return level === "error" && typeof code === "string" && code.startsWith("clippy::");
}

function clippyFinding(message: Rec | null): Finding {
  const spans = recordsOf(message?.spans) ?? [];
  const span = spans.find((s) => s.is_primary === true) ?? spans[0];
  return at(
    str(recordOf(message?.code)?.code),
    span?.file_name,
    num(span?.line_start),
    num(span?.column_start),
    str(message?.message),
  );
}

/** cargo's JSON stream, one record per line. A nonzero exit with no clippy
 * record is a broken build. */
export function countClippy(stdout: string, exitCode = 0): Tally | null {
  const findings: Finding[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) {
      continue;
    }
    try {
      const record = jsonObject(line);
      const message = recordOf(record?.message);
      if (record !== null && isClippyFinding(record, message)) {
        findings.push(clippyFinding(message));
      }
    } catch {
      // Non-JSON noise between records.
    }
  }
  if (findings.length === 0 && exitCode !== 0) {
    return null;
  }
  return tallyOf(findings);
}
