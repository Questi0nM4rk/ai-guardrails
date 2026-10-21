import { describe, expect, test } from "bun:test";
import type { ResolvedConfig } from "@/config/schema";
import { golangciGenerator } from "@/generators/golangci";

function makeConfig(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
  return {
    profile: "standard",
    ignore: [],
    allow: [],
    values: { line_length: 88, indent_width: 2 },
    ignoredRules: new Set(),
    ignorePaths: [],
    noConsoleLevel: "warn",
    isAllowed: () => false,
    ...overrides,
  };
}

describe("golangciGenerator", () => {
  test("generates a v2 .golangci.yml with staticcheck enabled", () => {
    const output = golangciGenerator.generate(makeConfig());
    expect(output).toContain('version: "2"');
    expect(output).toContain("- staticcheck");
  });

  test("includes hash header", () => {
    const output = golangciGenerator.generate(makeConfig());
    expect(output).toMatch(/^# ai-guardrails:sha256=/);
  });

  test("has configFile set to .golangci.yml", () => {
    expect(golangciGenerator.configFile).toBe(".golangci.yml");
  });

  test("has languages set to go", () => {
    expect(golangciGenerator.languages).toEqual(["go"]);
  });

  test("output matches snapshot", () => {
    const output = golangciGenerator.generate(makeConfig());
    expect(output).toMatchSnapshot();
  });
});
