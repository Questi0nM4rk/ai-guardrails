import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir } from "../lib/fixtures/sandbox.ts";
import { isRecord, OUTCOMES } from "../lib/outcome.ts";
import { parseManifest, toKebab, verbsOf } from "../lib/qsm-manifest.ts";
import manifestJson from "../qsm.json" with { type: "json" };

const manifest = parseManifest(manifestJson, "qsm.json");
const binary = resolve(import.meta.dir, "..", manifest.qsm.build.out);

function isolatedCall() {
  const root = sandboxDir("qsm-stack-contracts-");
  const cwd = join(root, "checkout");
  const env = {
    PATH: process.env.PATH,
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    TMPDIR: join(root, "tmp"),
    GIT_CEILING_DIRECTORIES: root,
  };
  for (const dir of [
    cwd,
    env.HOME,
    env.XDG_CONFIG_HOME,
    env.XDG_STATE_HOME,
    env.XDG_CACHE_HOME,
    env.TMPDIR,
  ]) {
    mkdirSync(dir);
  }
  return { cwd, env };
}

/** One call of the built CLI: it leaves HOME empty and TMPDIR as it found it, and ends in the exit
 * table, with one envelope under `--json`. */
function expectTableOutcome(
  { cwd, env }: ReturnType<typeof isolatedCall>,
  argv: readonly string[],
): void {
  const call = argv.join(" ");
  const tmpBefore = readdirSync(env.TMPDIR);
  const result = spawnSync(binary, [...argv], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 2_000,
    killSignal: "SIGKILL",
  });
  expect(result.error, call).toBeUndefined();
  expect(readdirSync(env.HOME), call).toEqual([]);
  expect(readdirSync(env.TMPDIR), call).toEqual(tmpBefore);
  const outcome = Object.entries(OUTCOMES).find(([, row]) => row.exit === result.status);
  if (outcome === undefined) {
    throw new Error(`${call}: unexpected exit ${result.status ?? result.signal}`);
  }
  if (!argv.includes("--json")) {
    return;
  }
  const line = result.stdout.replace(/\n$/, "");
  expect(line, call).not.toContain("\n");
  const envelope: unknown = JSON.parse(line);
  if (!isRecord(envelope)) {
    throw new Error(`${call}: expected a JSON envelope`);
  }
  const [code, { exit, reason }] = outcome;
  expect(envelope, call).toMatchObject({ code, exit, reason });
  expect(Object.keys(envelope).toSorted(), call).toEqual([
    "code",
    "data",
    "exit",
    "message",
    "reason",
    "warnings",
  ]);
  expect(typeof envelope.message, call).toBe("string");
  expect(
    Array.isArray(envelope.warnings) && envelope.warnings.every((w) => typeof w === "string"),
    call,
  ).toBe(true);
}

test("the built CLI leaves HOME empty and TMPDIR as it was, and reports a table outcome for an undeclared verb and every fuzzed flag", () => {
  const isolated = isolatedCall();
  expectTableOutcome(isolated, [`nope-${randomUUID()}`, "--json"]);
  for (const [verb, declaration] of verbsOf(manifest, "qsm-stack")) {
    const declared = declaration.args ?? [];
    const given = (arg: (typeof declared)[number], value: string) =>
      arg.positional ? value : `--${toKebab(arg.name)}=${value}`;
    const required = declared
      .filter((arg) => arg.required)
      .map((arg) => given(arg, arg.choices?.[0] ?? "test"));
    const verbArgs = verb.split(" ");
    for (const tail of [required, [...required, "--json"]]) {
      expectTableOutcome(isolatedCall(), [...verbArgs, ...tail]);
    }
    for (const arg of declared) {
      const fuzzed = given(arg, `fuzz-${randomUUID()}`);
      const others = declared
        .filter((other) => other.required === true && other !== arg)
        .map((other) => given(other, other.choices?.[0] ?? "test"));
      expectTableOutcome(isolatedCall(), [...verbArgs, ...others, fuzzed, "--json"]);
    }
  }
}, 10_000);
