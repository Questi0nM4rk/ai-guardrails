// doctor --install as a person meets it: a repository with recorded languages, a PATH that holds
// only what the test puts there, and installers that are doubles writing what they were asked.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../lib/fixtures/sandbox.ts";
import { recordOf, recordsOf } from "./engine/json.ts";

const cli = resolve(import.meta.dir, "cli.ts");

/** A git repository recording `languages`, and a bin directory that is its whole PATH: git, sh and
 * chmod, plus the doubles each test writes. */
function repository(languages: readonly string[], off: readonly string[] = []) {
  const root = sandboxDir("qsm-doctor-");
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  mkdirSync(join(root, "home"));
  for (const tool of ["git", "sh", "chmod"]) {
    symlinkSync(Bun.which(tool) ?? tool, join(bin, tool));
  }
  expect(spawnSync("git", ["init", "-q"], { cwd: repo }).status).toBe(0);
  writeIn(
    repo,
    ".qsm-stack/gates.json",
    JSON.stringify({
      hooks: { "pre-commit": [], "pre-push": [] },
      languages,
      profile: "general",
      ...(off.length === 0 ? {} : { off }),
    }),
  );
  return { repo, bin, log: join(root, "installers.log") };
}

/** An installer double: it logs its arguments and, apart, the directory it ran in, and `uv tool
 * install <pkg>` puts `<pkg>` on PATH. */
function double(bin: string, name: string, log: string, body: string): void {
  writeIn(bin, name, `#!/bin/sh\necho "${name} $*" >> "${log}"\npwd >> "${log}.cwd"\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

function uv({ bin, log }: { bin: string; log: string }): void {
  double(
    bin,
    "uv",
    log,
    `[ "$1 $2" = "tool install" ] || exit 2\nprintf '#!/bin/sh\\n' > "${bin}/$3"\nchmod +x "${bin}/$3"`,
  );
}

function doctor(repo: string, bin: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, "doctor", ...args, "--json"], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, PATH: bin, HOME: join(dirname(repo), "home") },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function logged(log: string): string[] {
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
}

/** The directory each step ran in, one line per step. */
function cwds(log: string): string[] {
  return logged(`${log}.cwd`);
}

test("doctor --install --yes runs uv for a missing ruff, and the table after shows it present", () => {
  const setup = repository(["py"]);
  uv(setup);

  const result = doctor(setup.repo, setup.bin, "--install", "--yes");

  expect(logged(setup.log)).toContain("uv tool install ruff");
  // a step runs in the home directory: a file of the project cannot steer a global install
  expect(cwds(setup.log)).toEqual(
    logged(setup.log).map(() => realpathSync(join(dirname(setup.repo), "home"))),
  );
  expect(result.status).toBe(0);
  const envelope: unknown = JSON.parse(result.stdout);
  const checks = recordsOf(recordOf(recordOf(envelope)?.data)?.checks);
  expect(checks?.find((row) => row.check === "ruff")?.present).toBe(true);
});

test("doctor --install without a terminal and without --yes is usage naming --yes, and runs nothing", () => {
  const setup = repository(["py"]);
  uv(setup);

  const result = doctor(setup.repo, setup.bin, "--install");

  expect(result.status).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({ code: "usage" });
  expect(result.stdout).toContain("--yes");
  expect(logged(setup.log)).toEqual([]);
});

test("a system package is only named, and a failed step ends the run with its stderr before the next", () => {
  const setup = repository(["shell"]);
  uv(setup);
  double(setup.bin, "curl", setup.log, 'echo "curl: (6) Could not resolve host" >&2\nexit 6');

  const result = doctor(setup.repo, setup.bin, "--install", "--yes");

  expect(result.stderr).toContain("your package manager: shellcheck");
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ code: "failed" });
  expect(result.stdout).toContain("Could not resolve host");
  // curl was the first step; uv's semgrep comes after it and never ran
  const ran = logged(setup.log);
  expect(ran).toHaveLength(1);
  expect(ran[0]).toStartWith("curl -fsSL https://github.com/shellspec/shellmetrics/");
});

test("doctor --install leaves a checker the project turned off alone", () => {
  const setup = repository(["py"], ["vulture"]);
  uv(setup);

  const result = doctor(setup.repo, setup.bin, "--install", "--yes");

  expect(result.stderr).not.toContain("failed");
  expect(logged(setup.log)).toContain("uv tool install pyright");
  expect(logged(setup.log)).not.toContain("uv tool install vulture");
});

test("a missing bun is only named: `bun upgrade` cannot run without bun, and it would stop the steps after it", () => {
  const setup = repository(["ts"], ["oxlint", "oxfmt", "knip", "depcruise", "jscpd", "semgrep-ts"]);

  const result = doctor(setup.repo, setup.bin, "--install", "--yes");

  expect(result.stderr).toContain("your package manager: bun");
  expect(logged(setup.log)).toEqual([]);
  expect(result.stderr).not.toContain("bun upgrade");
});
