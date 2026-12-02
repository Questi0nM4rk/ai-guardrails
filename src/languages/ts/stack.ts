// The TypeScript stack: a new CLI project, the smallest tool that keeps the contracts. Each file
// is written in the form the formatter keeps, so a fresh project has no formatting finding.

import type { WantedFile } from "../../init/files.ts";
import type { Stack } from "../../init/stacks.ts";
import { KIT_DATA } from "./kit-data.ts";

const PACKAGE = (name: string): string => `{
  "name": "${name}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "bin": {
    "${name}": "./dist/${name}"
  },
  "scripts": {
    "build": "bun build src/cli.ts --compile --outfile dist/${name}",
    "test": "bun test",
    "lint": "oxlint --deny-warnings && oxfmt --check .",
    "typecheck": "bun check --no-pretty"
  },
  "dependencies": {
    "@clack/core": "1.6.0"
  },
  "devDependencies": {
    "@types/bun": "1.4.4",
    "oxfmt": "0.73.0",
    "oxlint": "1.88.0",
    "oxlint-tsgolint": "7.0.2004",
    "typescript": "7.0.2"
  }
}
`;

const TSCONFIG = `{
  "extends": "./tsconfig.qsm.json",
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "types": ["bun"]
  },
  "include": ["lib/**/*.ts", "src/**/*.ts"],
  "exclude": ["node_modules", "dist"]
}
`;

const MANIFEST = (name: string): string => `{
  "name": "${name}",
  "qsm": {
    "bin": { "${name}": "src/cli.ts" },
    "build": { "run": "bun run build", "out": "dist/${name}" },
    "commands": {
      "${name} doctor": {
        "description": "Report which tools this one needs are present, with how to install each missing one (exit 4 = missing)"
      }
    }
  }
}
`;

const CLI = (name: string): string => `#!/usr/bin/env bun

// ${name}: one binary, every verb declared in qsm.json.

import { type Handler, runCli } from "../lib/cli-base.ts";
import { checkTools, doctorVerdict, type RequiredTool } from "../lib/outcome.ts";
import { parseManifest } from "../lib/qsm-manifest.ts";
import manifestJson from "../qsm.json" with { type: "json" };

const manifest = parseManifest(manifestJson, "${name}/qsm.json");

/** The tools this one needs on PATH; doctor names each that is missing. */
const TOOLS: readonly RequiredTool[] = [];

const doctor: Handler = () => doctorVerdict("${name}", checkTools(TOOLS));

if (import.meta.main) {
  process.exit(await runCli(manifest, "${name}", { doctor }));
}
`;

const CLI_TEST = `// The binary as a shell meets it: one call, one envelope, the exit the envelope names.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

function run(...argv: string[]): { exit: number | null; envelope: unknown } {
  const result = spawnSync(process.execPath, [join(import.meta.dir, "cli.ts"), ...argv, "--json"], {
    encoding: "utf8",
  });
  const envelope: unknown = JSON.parse(result.stdout);
  return { exit: result.status, envelope };
}

test("doctor answers ok with one envelope", () => {
  const { exit, envelope } = run("doctor");

  expect(envelope).toMatchObject({ code: "ok", exit: 0 });
  expect(exit).toBe(0);
});

test("an undeclared verb is a usage error with exit 2", () => {
  const { exit, envelope } = run("nope");

  expect(envelope).toMatchObject({ code: "usage", exit: 2 });
  expect(exit).toBe(2);
});
`;

const README = (name: string): string => `# ${name}

## Why it exists

Write this first, in at most five sentences: why ${name} exists, what it refuses to be, and when it
would have no reason to exist.

## Install

\`\`\`bash
bun install
bun run build        # writes dist/${name}
\`\`\`

## Use

\`\`\`bash
${name} doctor         # which tools it needs are missing
\`\`\`

Every verb takes \`--json\` and prints one line: \`code\`, \`exit\`, \`reason\`, \`message\`,
\`warnings\`, \`data\`.
`;

const BUNFIG = `# The preload points TMPDIR at one directory per run and fails the run on anything left in it.
[test]
preload = ["./lib/fixtures/sandbox.ts"]
`;

/** Every file of a new TypeScript CLI project named \`name\`, beside the kit and the configs. */
function projectFiles(name: string): WantedFile[] {
  return [
    { path: "package.json", content: PACKAGE(name) },
    { path: "tsconfig.json", content: TSCONFIG },
    { path: "qsm.json", content: MANIFEST(name) },
    { path: "bunfig.toml", content: BUNFIG },
    { path: ".gitignore", content: "node_modules/\ndist/\n" },
    { path: "README.md", content: README(name) },
    { path: "src/cli.ts", content: CLI(name) },
    { path: "src/cli.test.ts", content: CLI_TEST },
  ];
}

function refuse(project: { name: string }): string[] {
  return /^[a-z0-9][a-z0-9._-]*$/.test(project.name)
    ? []
    : [
        `'${project.name}' cannot name a TypeScript package and binary; choose a name with lowercase letters, digits, periods, underscores and hyphens`,
      ];
}

export const TS_STACK: Stack = {
  label: "TypeScript",
  kinds: [
    {
      id: "cli",
      label: "A CLI",
      reason: "one binary that keeps the contracts: qsm.json, src/cli.ts, a test",
    },
  ],
  recommendedKinds: ["cli"],
  offers: [],
  asksModule: false,
  asksVersion: false,
  refuse,
  // the kit comes with the project it serves, never with the language
  files: (project, checks) => [
    ...Object.entries(KIT_DATA).map(([path, content]) => ({ path, content })),
    ...projectFiles(project.name),
    ...checks,
  ],
  setup: () => [],
};
