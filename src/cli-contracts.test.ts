import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../lib/fixtures/sandbox.ts";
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
  writeIn(root, "answers.json", "{}");
  return { root, cwd, env };
}

test("the built CLI leaves HOME empty and reports a table outcome for fuzzed flags", () => {
  for (const [verb, declaration] of verbsOf(manifest, "qsm-stack")) {
    const { root, cwd, env } = isolatedCall();
    const declared = declaration.args ?? [];
    const args = declared
      .filter((arg) => arg.required)
      .map((arg) => {
        const value =
          arg.choices?.[0] ?? (arg.name === "answers" ? join(root, "answers.json") : "test");
        return arg.positional ? value : `--${toKebab(arg.name)}=${value}`;
      });
    const flag = `--${toKebab(declared.find((arg) => !arg.positional)?.name ?? "fuzz")}`;
    const fuzzed = [
      ...args.filter((arg) => !arg.startsWith(`${flag}=`)),
      `${flag}=fuzz-${randomUUID()}`,
    ];
    for (const tail of [args, fuzzed, [...fuzzed, "--json"]]) {
      const argv = [...verb.split(" "), ...tail];
      const call = argv.join(" ");
      const result = spawnSync(binary, argv, {
        cwd,
        env,
        encoding: "utf8",
        timeout: 2_000,
        killSignal: "SIGKILL",
      });
      expect(result.error, call).toBeUndefined();
      expect(readdirSync(env.HOME), call).toEqual([]);
      const outcome = Object.entries(OUTCOMES).find(([, row]) => row.exit === result.status);
      if (outcome === undefined) {
        throw new Error(`${call}: unexpected exit ${result.status ?? result.signal}`);
      }
      if (tail.includes("--json")) {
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
    }
  }
}, 20_000);
