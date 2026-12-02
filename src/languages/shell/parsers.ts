// The parsers of the shell checkers: each reads one tool's output into a tally.

import { num, str } from "../../engine/json.ts";
import { at, tallyJsonArray, type Tally } from "../../engine/findings.ts";

/** shellcheck -f json: file, line, column, numeric code, message. */
export function countShellcheck(stdout: string): Tally | null {
  return tallyJsonArray(stdout, (r) => {
    const code = num(r.code);
    return at(
      code === undefined ? "" : `SC${code}`,
      r.file,
      num(r.line),
      num(r.column),
      str(r.message),
    );
  });
}
