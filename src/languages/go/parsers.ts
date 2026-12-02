// The parsers of the go checkers: each reads one tool's output into a tally.

import { arrayOf, num, recordOf, recordsOf, str, type Rec } from "../../engine/json.ts";
import { at, tallyOf, jsonObject, type Finding, type Tally } from "../../engine/findings.ts";

/** `golangci-lint run --output.json.path=stdout`: `{ Issues: [{ FromLinter, Text, Pos: { Filename,
 * Line, Column } }] }`. It exits 1 when it found issues; any other failure prints no report.
 * Staticcheck, gosec, revive and govet start `Text` with their rule (`SA1019: `, `G101: `,
 * `var-naming: `, `printf: `): the linter and that rule are the identity, the rest the message. */
export function countGolangci(stdout: string, exitCode: number): Tally | null {
  const issues = recordsOf(jsonObject(stdout)?.Issues);
  if (issues === null || ![0, 1].includes(exitCode)) {
    return null;
  }
  return tallyOf(
    issues.map((issue) => {
      const pos = recordOf(issue.Pos);
      const text = str(issue.Text);
      const rule = /^([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*): /.exec(text);
      return at(
        rule === null ? str(issue.FromLinter) : `${str(issue.FromLinter)} ${rule[1]}`,
        pos?.Filename,
        num(pos?.Line),
        num(pos?.Column),
        rule === null ? text : text.slice(rule[0].length),
      );
    }),
  );
}

/** `go build ./...` on stderr: one `path:line:col: message` line per compile error, under a
 * `# package` line. A failure with no such line (no module, no network) is unreadable. */
export function countGoBuild(stderr: string, exitCode: number): Tally | null {
  const findings: Finding[] = [];
  let pkg = "";
  for (const line of stderr.split("\n")) {
    const header = /^# (\S+)/.exec(line);
    const placed = /^([^\s:#][^:]*\.go):(\d+):(\d+): (.+)$/.exec(line);
    if (header !== null) {
      pkg = header[1] ?? "";
    } else if (placed !== null) {
      findings.push(at(str(placed[4]), placed[1], Number(placed[2]), Number(placed[3])));
    } else if (line.trim() !== "" && pkg !== "") {
      // a link error names no file: it belongs to the package of the header above it
      findings.push(at(line.trim(), pkg));
    }
  }
  if (findings.length === 0 && exitCode !== 0) {
    return null;
  }
  return tallyOf(findings);
}

/** `go mod tidy -diff`: a unified diff per file it would change, exit 1; nothing and exit 0 when
 * the module is tidy. One finding per line the diff adds or removes, named by its text. */
export function countGoModDiff(stdout: string, exitCode: number): Tally | null {
  if (exitCode === 0 && stdout.trim() === "") {
    return tallyOf([]);
  }
  if (exitCode !== 1) {
    return null;
  }
  const findings: Finding[] = [];
  let file = "";
  for (const line of stdout.split("\n")) {
    const named = /^\+\+\+ tidy\/(\S+)/.exec(line);
    if (named !== null) {
      file = named[1] ?? "";
    } else if (/^[+-]/.test(line) && !line.startsWith("---")) {
      findings.push(at(line, file));
    }
  }
  return findings.length === 0 ? null : tallyOf(findings);
}

/** `go test -json`: one record per line. A failed test is one finding by package and test, placed
 * at its package, so a fixed test and a newly broken one are two findings, never one count; a
 * package whose test binary did not build is one finding; a package that failed with neither is
 * one finding too, so a panic outside a test is not lost. */
export function countGoTest(stdout: string, exitCode: number): Tally | null {
  const failed: Finding[] = [];
  const packages = new Map<string, Rec>();
  const withTest = new Set<string>();
  for (const record of failRecords(stdout)) {
    const pkg = str(record.Package);
    if (typeof record.Test === "string") {
      failed.push(at(`${pkg} ${record.Test}`, pkg));
      withTest.add(pkg);
    } else {
      packages.set(pkg, record);
    }
  }
  failed.push(...packageFailures(packages, withTest));
  if (failed.length === 0 && exitCode !== 0) {
    return null;
  }
  return tallyOf(failed);
}

/** The `fail` records of a `go test -json` stream. */
function failRecords(stdout: string): Rec[] {
  return stdout
    .split("\n")
    .map((line) => (line.startsWith("{") ? jsonObject(line) : null))
    .filter((record): record is Rec => record !== null && record.Action === "fail");
}

/** A failed package with no failed test: its build failed, or it failed outside a test. */
function packageFailures(packages: ReadonlyMap<string, Rec>, withTest: ReadonlySet<string>) {
  const failed: Finding[] = [];
  for (const [pkg, record] of packages) {
    if (typeof record.FailedBuild === "string") {
      failed.push(at(`${pkg} build failed`, pkg));
    } else if (!withTest.has(pkg)) {
      failed.push(at(`${pkg} failed outside a test`, pkg));
    }
  }
  return failed;
}

/** `govulncheck -json`: a stream of pretty-printed JSON objects. A finding whose first trace frame
 * names a function is a vulnerability the module calls; a module or package finding is not. It
 * exits 0 with findings, so a non-zero exit is a run that failed. */
export function countGovulncheck(stdout: string, exitCode: number): Tally | null {
  const records = jsonStream(stdout);
  // every run that read its database opens with its config; without one nothing was scanned
  if (exitCode !== 0 || records === null || !records.some((one) => recordOf(one.config) !== null)) {
    return null;
  }
  const called = new Set<string>();
  for (const record of records) {
    const finding = recordOf(record.finding);
    const frame = recordOf(arrayOf(finding?.trace)?.[0]);
    if (typeof frame?.function === "string") {
      called.add(`${str(finding?.osv)} ${str(frame.package)}.${frame.function}`);
    }
  }
  // a vulnerability lives in a dependency go.mod names
  return tallyOf([...called].map((identity) => at(identity, "go.mod")));
}

/** The JSON objects of a stream that prints them one after another, in any layout; null when the
 * stream holds anything else. */
function jsonStream(text: string): Rec[] | null {
  const records: Rec[] = [];
  // between objects there is only white space
  for (let index = spaceEnd(text, 0); index < text.length;) {
    const end = text[index] === "{" ? objectEnd(text, index) : null;
    const record = end === null ? null : jsonObject(text.slice(index, end));
    if (end === null || record === null) {
      return null;
    }
    records.push(record);
    index = spaceEnd(text, end);
  }
  return records;
}

/** The index after the white space that starts at `from`. */
function spaceEnd(text: string, from: number): number {
  let index = from;
  while (index < text.length && (text[index] ?? "").trim() === "") {
    index += 1;
  }
  return index;
}

/** The index after the `}` that closes the object opening at `open`, skipping braces inside
 * strings; null when the text ends inside it. */
function objectEnd(text: string, open: number): number | null {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      index = stringEnd(text, index);
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}" && --depth === 0) {
      return index + 1;
    }
  }
  return null;
}

/** The index of the quote that closes the string opening at `open`, or the text's end. */
function stringEnd(text: string, open: number): number {
  for (let index = open + 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
    } else if (text[index] === '"') {
      return index;
    }
  }
  return text.length;
}
