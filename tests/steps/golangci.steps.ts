import { expect } from "bun:test";
import type { World } from "@questi0nm4rk/feats";
import { Given, Then, When } from "@questi0nm4rk/feats";
import {
  buildResolvedConfig,
  MachineConfigSchema,
  ProjectConfigSchema,
} from "@/config/schema";
import { golangciGenerator } from "@/generators/golangci";
import { golangciConfigModule } from "@/init/modules/golangci-config";
import type { InitContext } from "@/init/types";
import type { LanguagePlugin } from "@/languages/types";
import { FakeCommandRunner } from "../fakes/fake-command-runner";
import { FakeConsole } from "../fakes/fake-console";
import { FakeFileManager } from "../fakes/fake-file-manager";

const PROJECT_DIR = "/project";

interface GolangciWorld extends World {
  fm: FakeFileManager;
  generatedContent: string;
  detected: boolean;
}

function makeLanguagePlugin(id: string): LanguagePlugin {
  return {
    id,
    name: id,
    detect: async () => true,
    runners: () => [],
  };
}

function makeInitCtx(
  fm: FakeFileManager,
  languages: LanguagePlugin[],
  flags: Record<string, unknown> = {}
): InitContext {
  return {
    projectDir: PROJECT_DIR,
    fileManager: fm,
    commandRunner: new FakeCommandRunner(),
    console: new FakeConsole(),
    config: buildResolvedConfig(
      MachineConfigSchema.parse({}),
      ProjectConfigSchema.parse({})
    ),
    languages,
    selections: new Map(),
    isTTY: false,
    createReadline: () => {
      throw new Error("readline not available in test");
    },
    flags,
  };
}

Given<GolangciWorld>("a Go project for golangci testing", (world: GolangciWorld) => {
  world.fm = new FakeFileManager();
  world.fm.seed(`${PROJECT_DIR}/main.go`, "package main\n");
});

Given<GolangciWorld>(
  "a TypeScript project for golangci testing",
  (world: GolangciWorld) => {
    world.fm = new FakeFileManager();
    world.fm.seed(`${PROJECT_DIR}/index.ts`, "export const x = 1;\n");
  }
);

When<GolangciWorld>(
  "the golangci config is generated",
  async (world: GolangciWorld) => {
    const config = buildResolvedConfig(
      MachineConfigSchema.parse({}),
      ProjectConfigSchema.parse({})
    );
    world.generatedContent = golangciGenerator.generate(config);

    // Also execute the module to write the file
    const ctx = makeInitCtx(world.fm, [makeLanguagePlugin("go")]);
    await golangciConfigModule.execute(ctx);
  }
);

When<GolangciWorld>("golangci detection runs", async (world: GolangciWorld) => {
  const ctx = makeInitCtx(world.fm, [makeLanguagePlugin("typescript")]);
  world.detected = await golangciConfigModule.detect(ctx);
});

Then<GolangciWorld>(
  "the golangci output should contain {string}",
  (world: GolangciWorld, text: unknown) => {
    expect(world.generatedContent).toContain(String(text));
  }
);

Then<GolangciWorld>("golangci should not be applicable", (world: GolangciWorld) => {
  expect(world.detected).toBe(false);
});
