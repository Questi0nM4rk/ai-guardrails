// Go: one module, judged whole, with the toolchain on PATH.

import { spawnSync } from "node:child_process";
import {
  FROM_COMMIT,
  FROM_PUSH,
  goInstall,
  tool,
  type Install,
  type LanguageModule,
  type ReadFile,
} from "../../engine/checker.ts";
import { GO_STACK } from "./stack.ts";
import {
  countGolangci,
  countGoBuild,
  countGoModDiff,
  countGoTest,
  countGovulncheck,
} from "./parsers.ts";

/** What every Go checker reads besides the .go files. */
const GO_FILES = ["go.mod", "go.sum"];

const GO_INSTALL: Install = "https://go.dev/doc/install, or your package manager: go";

/** No Go gate downloads or runs another toolchain than the one on PATH. */
const GO_ENV = { GOTOOLCHAIN: "local" };

/** What a Go checker shares: the module it judges whole, and the toolchain on PATH. */
const GO_MODULE = {
  extensions: [".go"],
  names: /^go\.(mod|sum)$/,
  fileSet: "given",
  env: GO_ENV,
  versionArgs: ["version"],
  appliesWhen: {
    needs: "a go.mod at the repository root",
    probe: (read: ReadFile) => read("go.mod") !== null,
    startsWithout: true,
  },
  unmet: goTooOld,
} as const;

/** The version of the go on PATH, asked once: `[major, minor, patch]`, or null without one. */
let goOnPath: readonly number[] | null | undefined;

function localGo(): readonly number[] | null {
  if (goOnPath === undefined) {
    const said = spawnSync("go", ["env", "GOVERSION"], {
      encoding: "utf8",
      env: { ...process.env, ...GO_ENV },
    });
    goOnPath = versionOf(said.status === 0 ? said.stdout : "");
  }
  return goOnPath;
}

function versionOf(text: string): readonly number[] | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

/** Why the go on PATH cannot build this module: go.mod asks for a newer one. */
function goTooOld(read: ReadFile): string | null {
  const mod = read("go.mod");
  if (mod === null) {
    return null;
  }
  // the directive may carry a comment: `go 1.99.0 // minimum version`
  const line = /^\s*go\s+(\d[^\s/]*)/m.exec(mod);
  const wanted = line === null ? null : versionOf(line[1] ?? "");
  const local = localGo();
  if (wanted === null || local === null) {
    return null;
  }
  const order = wanted.findIndex((part, at) => part !== local[at]);
  const newer = order !== -1 && (wanted[order] ?? 0) > (local[order] ?? 0);
  return newer
    ? `go.mod asks for go ${wanted.join(".")}, and the go on PATH is ${local.join(".")}; install go ${wanted.join(".")}`
    : null;
}

export const go: LanguageModule<"go"> = {
  name: "go",
  aliases: ["golang"],
  detects: [".go"],
  checkers: [
    {
      name: "golangci-lint",
      measures: {
        counts:
          "golangci-lint issues, one per issue, named by linter and text; the formatters the config names report each unformatted file",
      },
      ...GO_MODULE,
      points: FROM_COMMIT,
      binary: "golangci-lint",
      install: goInstall("github.com/golangci/golangci-lint/v2/cmd/golangci-lint@latest"),
      configFiles: [...GO_FILES, ".golangci.json"],
      ownConfig: ".golangci.json",
      // the stats summary would follow the JSON on stdout, and the two sides of a comparison run at
      // once, which its lock refuses without the flag
      args: () => [
        "run",
        "--allow-parallel-runners",
        "--config",
        ".golangci.json",
        "--output.json.path=stdout",
        "--show-stats=false",
        // its defaults cap issues per linter and per text, which would hide a new one
        "--max-issues-per-linter=0",
        "--max-same-issues=0",
        "./...",
      ],
      count: (stdout, _stderr, exitCode) => countGolangci(stdout, exitCode),
    },
    {
      name: "go-build",
      measures: { counts: "compile errors, one per line the compiler prints" },
      ...GO_MODULE,
      env: { ...GO_ENV, CGO_ENABLED: "0" },
      points: FROM_COMMIT,
      binary: "go",
      install: GO_INSTALL,
      configFiles: GO_FILES,
      // -o /dev/null links every main package and writes nothing: a module of one main package
      // would write its binary into the tree, and -o <dir>/ refuses a module with no main package
      args: () => ["build", "-o", "/dev/null", "./..."],
      count: (_stdout, stderr, exitCode) => countGoBuild(stderr, exitCode),
    },
    {
      name: "go-mod",
      measures: { counts: "lines go mod tidy would add to or remove from go.mod and go.sum" },
      ...GO_MODULE,
      points: FROM_COMMIT,
      binary: "go",
      install: GO_INSTALL,
      configFiles: GO_FILES,
      args: () => ["mod", "tidy", "-diff"],
      count: (stdout, _stderr, exitCode) => countGoModDiff(stdout, exitCode),
    },
    {
      name: "go-test",
      measures: {
        counts:
          "failed tests with the race detector, one per test, and one per package whose tests did not build",
      },
      ...GO_MODULE,
      points: FROM_PUSH,
      binary: "go",
      install: GO_INSTALL,
      configFiles: GO_FILES,
      args: () => ["test", "-race", "-json", "./..."],
      count: (stdout, _stderr, exitCode) => countGoTest(stdout, exitCode),
    },
    {
      name: "govulncheck",
      measures: {
        counts: "known vulnerabilities whose function the module calls, one per vulnerability",
      },
      ...GO_MODULE,
      points: FROM_PUSH,
      binary: "govulncheck",
      install: goInstall("golang.org/x/vuln/cmd/govulncheck@latest"),
      versionFromFile: ["go", "version", "-m"],
      configFiles: GO_FILES,
      guardsSafety: true,
      absolute: true,
      notStored: "it reads the vulnerability database over the network",
      offline: (stderr) =>
        /creating client|dial tcp|no such host|network is unreachable|connection refused|i\/o timeout|TLS handshake|503 Service Unavailable/.test(
          stderr,
        ),
      args: () => ["-json", "./..."],
      count: (stdout, _stderr, exitCode) => countGovulncheck(stdout, exitCode),
    },
  ],
  fixers: [
    // the formatters the project's .golangci.json names, gofumpt or gofmt, and goimports
    tool("golangci-lint", /\.go$/, ["golangci-lint", "fmt"]),
  ],
  stack: GO_STACK,
};
