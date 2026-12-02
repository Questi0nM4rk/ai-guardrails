import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sandboxDir, writeIn } from "../../lib/fixtures/sandbox.ts";

const CLI = resolve(import.meta.dir, "../cli.ts");
const PATH = `${resolve(import.meta.dir, "../../dist")}:${process.env["PATH"] ?? ""}`;
const GO_ARGS = ["--profile", "strict", "--go-version", "1.26.0"];

function sh(
  dir: string,
  argv: readonly string[],
  options: { input?: string; env?: NodeJS.ProcessEnv } = {},
) {
  const [command = "", ...args] = argv;
  const result = spawnSync(command, args, {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH, GOTOOLCHAIN: "local", ...options.env },
    input: options.input,
  });
  return { exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

function stack(dir: string, ...args: string[]) {
  return sh(dir, [process.execPath, CLI, ...args]);
}

function create(dir: string, module: string, kinds: string, ...args: string[]) {
  return stack(dir, "create", "go", ...GO_ARGS, "--module", module, "--kinds", kinds, ...args);
}

function commit(dir: string) {
  expect(sh(dir, ["git", "add", "-A"]).exit).toBe(0);
  expect(
    sh(dir, [
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=t@example.invalid",
      "commit",
      "-qm",
      "base",
    ]).exit,
  ).toBe(0);
}

test("a Go project of both kinds builds, checks, and keeps tools out of the library module", () => {
  const dir = sandboxDir("qsm-create-go-");

  const applied = create(
    dir,
    "example.com/demo-tool",
    "cli,library",
    "--offers",
    "fuzz,go-cmp,apidiff,pure",
  );

  expect(applied.exit).toBe(0);
  expect(sh(dir, ["go", "build", "-o", "dist/demo-tool", "./cmd/demo-tool"]).exit).toBe(0);
  expect(sh(dir, ["go", "test", "./..."]).exit).toBe(0);
  expect(sh(dir, ["golangci-lint", "run", "--show-stats=false", "./..."]).exit).toBe(0);
  const usage = sh(dir, ["./dist/demo-tool", "nope", "--json"]);
  expect(JSON.parse(usage.stdout)).toMatchObject({ code: "usage", exit: 2 });
  expect(usage.exit).toBe(2);
  const deps = sh(dir, ["go", "list", "-deps", "."]);
  expect(deps.exit).toBe(0);
  expect(deps.stdout).not.toContain("/cmd/");
  const mod = readFileSync(join(dir, "go.mod"), "utf8");
  expect(mod).toContain("\ngo 1.26.0\n");
  expect(mod).not.toContain("tool ");
  expect(readFileSync(join(dir, "tools/go.mod"), "utf8")).toContain(
    "tool golang.org/x/exp/cmd/apidiff",
  );
  commit(dir);
  expect(stack(dir, "check").exit).toBe(0);

  writeIn(
    dir,
    "url.go",
    'package demotool\n\nimport "net/url"\n\n// URL returns an empty URL.\nfunc URL() *url.URL {\n\treturn &url.URL{}\n}\n',
  );
  expect(sh(dir, ["git", "add", "url.go"]).exit).toBe(0);
  expect(stack(dir, "check").exit).toBe(0);
  writeIn(
    dir,
    "os.go",
    'package demotool\n\nimport "os"\n\n// Args returns the arguments.\nfunc Args() []string {\n\treturn os.Args\n}\n',
  );
  expect(sh(dir, ["git", "add", "os.go"]).exit).toBe(0);
  const impure = stack(dir, "check", "--json");
  expect(impure.exit).toBe(3);
  expect(impure.stdout).toContain("golangci-lint");
  expect(impure.stdout).toContain("depguard");
}, 600_000);

test("the module names the binary and /dist/ ignores only root build output", () => {
  const root = sandboxDir("qsm-create-go-");
  const dir = join(root, "go-try");
  const dist = join(root, "other");
  mkdirSync(dir);
  mkdirSync(dist);

  expect(create(dir, "example.com/hook-kit/v2", "cli").exit).toBe(0);
  expect(existsSync(join(dir, "cmd/hook-kit/main.go"))).toBe(true);
  expect(JSON.parse(readFileSync(join(dir, "qsm.json"), "utf8"))).toMatchObject({
    qsm: { bin: { "hook-kit": "cmd/hook-kit" } },
  });
  expect(create(dist, "example.com/dist", "cli").exit).toBe(0);
  expect(readFileSync(join(dist, ".gitignore"), "utf8")).toMatch(/^\/dist\/$/m);
  writeIn(dist, "dist/binary", "");
  expect(sh(dist, ["git", "add", "-A"]).exit).toBe(0);
  const staged = sh(dist, ["git", "ls-files"]).stdout;
  expect(staged).toContain("cmd/dist/main.go");
  expect(staged).not.toMatch(/^dist\//m);
}, 120_000);

test("a library alone gets no binary or kit", () => {
  const dir = sandboxDir("qsm-create-go-");

  expect(create(dir, "example.com/library", "library").exit).toBe(0);
  expect(existsSync(join(dir, "words.go"))).toBe(true);
  expect(existsSync(join(dir, "qsm.json"))).toBe(false);
  expect(existsSync(join(dir, "cmd"))).toBe(false);
});

test.each([
  ["main/v2", "library"],
  ["type", "library"],
  ["_tool", "cli"],
  ["tool/", "cli"],
  ["tool/v01", "cli"],
  ["tool/v2.0", "cli"],
  ["tool/nul", "library"],
])("a Go project refuses module suffix %s before writing", (suffix, kind) => {
  const dir = sandboxDir("qsm-create-go-");

  const applied = create(dir, `example.com/${suffix}`, kind);

  expect(applied.exit).toBe(2);
  expect(applied.stderr).toContain("--module");
  expect(readdirSync(dir)).toEqual([]);
});

test("Go frames recommend the directory and minimum toolchain version, and filter offers by kind", () => {
  const dir = sandboxDir("qsm-create-go-");
  const tools = sandboxDir("qsm-create-go-tools-");
  writeIn(tools, "go", "#!/bin/sh\nprintf 'go1.27.4\\n'\n");
  chmodSync(join(tools, "go"), 0o755);
  const framed = sh(
    dir,
    [process.execPath, CLI, "create", "go", "--profile", "strict", "--frames"],
    {
      env: { PATH: `${tools}:${PATH}` },
      input: "\r\r\rq",
    },
  );

  expect(framed.stdout).toContain(`empty: ${dir.split("/").at(-1)}`);
  expect(framed.stdout).toContain("empty: 1.27.0");
  expect(framed.stdout).toContain("Fuzz target  recommended");
  expect(framed.stdout).not.toContain("go-cmp");
  expect(framed.stdout).not.toContain("Import rules");
  expect(readdirSync(dir)).toEqual([]);
});

test("a proxy failure reports the failed go get and skips tidy", () => {
  const dir = sandboxDir("qsm-create-go-");
  const cache = sandboxDir("qsm-create-go-cache-");

  const result = sh(
    dir,
    [
      process.execPath,
      CLI,
      "create",
      "go",
      ...GO_ARGS,
      "--module",
      "example.com/lib",
      "--kinds",
      "library",
      "--offers",
      "go-cmp",
    ],
    { env: { GOPROXY: `file://${cache}/missing`, GOMODCACHE: cache, GOSUMDB: "off" } },
  );

  expect(result.exit).toBe(1);
  expect(result.stderr).toMatch(/failed\s+run:.*go get.*no such file/);
  expect(result.stderr).toMatch(/run:.*go mod tidy: not run/);
  expect(result.stderr).toContain(`nothing was written: ${dir} is as it was`);
  expect(readdirSync(dir)).toEqual([]);
});

test("a module path Go itself refuses leaves the directory as it was", () => {
  const dir = sandboxDir("qsm-create-go-");
  expect(sh(dir, ["git", "init", "-q"]).exit).toBe(0);
  const before = readdirSync(join(dir, ".git")).toSorted();

  const result = create(dir, "gopkg.in/demo.v0-unstable", "cli");

  expect(result.exit).toBe(1);
  expect(result.stderr).toMatch(/failed\s+run:.*go mod init/);
  expect(readdirSync(dir)).toEqual([".git"]);
  expect(readdirSync(join(dir, ".git")).toSorted()).toEqual(before);
});

test.each(["1.026.00", "1.26", "2.0.0", "1.23.9"])(
  "a Go version %s go.mod cannot name or the created files cannot build with is usage",
  (version) => {
    const dir = sandboxDir("qsm-create-go-");

    const result = stack(
      dir,
      "create",
      "go",
      "--profile",
      "strict",
      "--go-version",
      version,
      "--module",
      "example.com/demo",
      "--kinds",
      "cli",
    );

    expect(result.exit).toBe(2);
    expect(result.stderr).toContain("--go-version");
    expect(readdirSync(dir)).toEqual([]);
  },
);

test.each(["", "imports"])(
  "the imports offer %j decides whether a dependency is forbidden",
  (offers) => {
    const dir = sandboxDir("qsm-create-go-");
    expect(
      create(dir, "example.com/demo", "cli,library", ...(offers === "" ? [] : ["--offers", offers]))
        .exit,
    ).toBe(0);
    const config = readFileSync(join(dir, ".golangci.json"), "utf8");
    expect(config.includes('"depguard"')).toBe(offers !== "");
    commit(dir);

    expect(sh(dir, ["go", "get", "github.com/google/go-cmp@v0.7.0"]).exit).toBe(0);
    const source =
      'import "github.com/google/go-cmp/cmp"\n\nfunc Equal(a, b string) bool {\n\treturn cmp.Equal(a, b)\n}\n';
    writeIn(dir, "compare.go", `package demo\n\n${source}`);
    writeIn(dir, "cmd/demo/compare.go", `package main\n\n${source}`);
    expect(sh(dir, ["go", "mod", "tidy"]).exit).toBe(0);
    expect(sh(dir, ["git", "add", "-A"]).exit).toBe(0);

    const checked = stack(dir, "check", "--json");

    // golangci-lint ran and was measured on both sides, so an absent depguard is no unrun checker
    expect(checked.stdout).toMatch(
      /"check":"golangci-lint","kind":"measured","pass":(true|false),"summary":"golangci-lint: \d+ -> \d+/,
    );
    if (offers === "") {
      expect(checked.stdout).not.toContain("depguard");
    } else {
      expect(checked.exit).toBe(3);
      expect(checked.stdout).toContain("depguard");
    }
  },
  120_000,
);

test("a create killed mid-run is cleaned up by the next one, which names the removal", () => {
  const dir = sandboxDir("qsm-create-go-");
  const tools = sandboxDir("qsm-create-go-tools-");
  // the first setup command ends the create that started it, the way a kill would
  writeIn(tools, "go", "#!/bin/sh\nkill -9 $PPID\n");
  chmodSync(join(tools, "go"), 0o755);

  const killed = sh(
    dir,
    [
      process.execPath,
      CLI,
      "create",
      "go",
      ...GO_ARGS,
      "--module",
      "example.com/demo",
      "--kinds",
      "library",
      "--no-input",
    ],
    { env: { PATH: `${tools}:${PATH}` } },
  );

  expect(killed.exit).toBeNull();
  const [left, ...others] = readdirSync(dir);
  expect(left).toMatch(/^\.qsm-stack-create\.\d+\./);
  expect(others).toEqual([]);

  const again = create(dir, "example.com/demo", "library", "--no-input");

  expect(again.exit).toBe(0);
  expect(again.stderr).toContain(
    `.qsm-stack-create: removed ${join(dir, left ?? "")}, left by a create that ended before`,
  );
  expect(readdirSync(dir)).not.toContain(left);
  expect(existsSync(join(dir, "go.mod"))).toBe(true);
}, 120_000);
