import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";
import { REGISTRY } from "./registry.ts";

const cli = resolve(import.meta.dir, "../cli.ts");
const path = [
  resolve(import.meta.dir, "../../dist"),
  resolve(import.meta.dir, "../../node_modules/.bin"),
  process.env.PATH,
].join(":");

function run(root: string, args: string[], input?: string) {
  return spawnSync(process.execPath, [cli, ...args, "--json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: path },
    input,
  });
}

function git(root: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  }
  return result.stdout.trim();
}

function gates(root: string, ...enabled: string[]): void {
  writeIn(
    root,
    ".qsm-stack/gates.json",
    JSON.stringify({
      hooks: { "pre-commit": ["checks"], "pre-push": ["checks"] },
      languages: ["multi", "ts"],
      off: REGISTRY.map(({ name }) => name).filter((name) => !enabled.includes(name)),
    }),
  );
}

function commit(root: string): void {
  git(root, "add", "-A");
  git(
    root,
    "-c",
    "user.name=qsm test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
}

function repo(...enabled: string[]): string {
  const root = sandboxDir("qsm-stack-check-cli-");
  git(root, "init", "-qb", "main");
  gates(root, ...enabled);
  return root;
}

function stageSuppression(root: string): void {
  const directive = ["@ts", "ignore"].join("-");
  writeIn(root, "code.ts", `// ${directive}\nexport const value = 1;\n`);
  git(root, "add", "code.ts");
}

test("pre-commit leaves a staged Markdown symlink target untouched", () => {
  const root = repo("markdownlint-cli2");
  commit(root);
  const targetDir = sandboxDir("qsm-stack-link-target-");
  const content = "- FROM: Old requirement title\n";
  writeIn(targetDir, "source.md", content);
  const target = join(targetDir, "source.md");
  symlinkSync(target, join(root, "notes.md"));
  git(root, "add", "notes.md");

  const result = run(root, ["hook", "pre-commit"]);

  expect(result.status).toBe(0);
  expect(readFileSync(target, "utf8")).toBe(content);
  expect(git(root, "ls-files", "-s", "notes.md")).toStartWith("120000 ");
});

test("pre-commit leaves the index and worktree untouched by an off formatter", () => {
  const root = repo();
  commit(root);
  const code = "export const value={a:1}";
  writeIn(root, "code.ts", code);
  git(root, "add", "code.ts");

  const result = run(root, ["hook", "pre-commit"]);

  expect(result.status).toBe(0);
  expect(git(root, "show", ":code.ts")).toBe(code);
  expect(readFileSync(join(root, "code.ts"), "utf8")).toBe(code);
});

test("check reads export-ignore from staged attributes", () => {
  const root = repo("suppressions");
  commit(root);
  stageSuppression(root);
  const baseline = run(root, ["check"]);
  expect(baseline.status).toBe(3);
  writeIn(root, ".gitattributes", "code.ts export-ignore\n");

  const untracked = run(root, ["check"]);
  git(root, "add", ".gitattributes");
  writeIn(root, ".gitattributes", "code.ts -export-ignore\n");
  const staged = run(root, ["check"]);

  expect(untracked.status).toBe(3);
  expect(untracked.stdout).toContain('"changed":1');
  expect(staged.status).toBe(0);
  expect(staged.stdout).toContain('"changed":1');
});

test("an oxlint config-only change checks unchanged source", () => {
  const root = repo("oxlint");
  writeIn(root, ".oxlintrc.json", '{"rules":{"no-console":"off"}}\n');
  writeIn(root, "code.ts", 'console.log("hello");\n');
  commit(root);
  writeIn(root, ".oxlintrc.json", '{"rules":{"no-console":"error"}}\n');
  git(root, "add", ".oxlintrc.json");

  const result = run(root, ["check"]);

  expect(result.status).toBe(3);
  expect(result.stdout).toContain("oxlint: 0 -> 1");
  expect(result.stdout).toContain("code.ts:1:");
});

test("a new push destination starts from its tip regardless of local tracking refs", () => {
  const root = repo("suppressions");
  commit(root);
  const base = git(root, "rev-parse", "HEAD");
  stageSuppression(root);
  commit(root);
  const tip = git(root, "rev-parse", "HEAD");
  const input = `refs/heads/main ${tip} refs/heads/new ${"0".repeat(40)}\n`;
  const args = ["hook", "pre-push", "origin"];

  const withoutTracking = run(root, args, input);
  git(root, "update-ref", "refs/remotes/origin/main", base);
  const withTracking = run(root, args, input);
  const existingRef = run(root, args, input.replace("0".repeat(40), base));

  expect(withoutTracking.status).toBe(0);
  expect(withTracking.status).toBe(0);
  expect(withoutTracking.stdout).toContain("suppressions: 0 -> 1; a starting point");
  expect(withTracking.stdout).toContain("suppressions: 0 -> 1; a starting point");
  expect(existingRef.status).toBe(3);
});

test("a broken repository fails with git's command and stderr, never as a starting point", () => {
  const root = sandboxDir("qsm-stack-broken-git-");
  gates(root);
  mkdirSync(join(root, ".git"));

  const result = run(root, ["check"]);

  expect(result.status).toBe(1);
  expect(result.stdout).toContain('"code":"failed"');
  expect(result.stdout).toContain("git rev-parse --verify -q HEAD^{commit} failed");
  expect(result.stdout).toContain("fatal: not a git repository");
});

test("the session gate names a staged regression and warns after three holds", () => {
  const root = repo("suppressions");
  commit(root);
  const started = run(root, ["session", "start", "--session", "cli-test"]);
  expect(started.status).toBe(0);
  stageSuppression(root);

  for (const hold of [1, 2, 3]) {
    const stopped = run(root, ["session", "stop", "--session", "cli-test"]);
    expect(stopped.status).toBe(3);
    expect(stopped.stdout).toContain(`hold ${hold} of 3`);
    expect(stopped.stdout).toContain("suppressions");
  }

  const allowed = run(root, ["session", "stop", "--session", "cli-test"]);
  expect(allowed.status).toBe(0);
  expect(allowed.stdout).toContain("the stop was held 3 times");
  expect(allowed.stdout).toContain("suppressions");
});
