import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadHookConfig } from "@/check/ruleset";
import { GuardrailsError } from "@/utils/errors";

function repoWithConfig(toml: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "ag-cfg-"));
  if (toml !== null) {
    mkdirSync(join(dir, ".ai-guardrails"));
    writeFileSync(join(dir, ".ai-guardrails", "config.toml"), toml);
  }
  return dir;
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e: unknown) {
    return e;
  }
  return undefined;
}

describe("loadHookConfig", () => {
  test("a missing config.toml means defaults", () => {
    expect(loadHookConfig(repoWithConfig(null))).toEqual({});
  });

  test("reads the hooks section", () => {
    const dir = repoWithConfig('[hooks]\nprotected_read_paths = ["secrets/"]\n');
    expect(loadHookConfig(dir)).toEqual({ protectedReadPaths: ["secrets/"] });
  });

  test("a config that does not parse throws AG_HOOK_CONFIG_INVALID naming the file", () => {
    const dir = repoWithConfig("[hooks\nmanaged_paths = ");
    const err = catchError(() => loadHookConfig(dir));
    expect(err).toBeInstanceOf(GuardrailsError);
    expect(err).toMatchObject({ code: "AG_HOOK_CONFIG_INVALID" });
    expect((err as Error).message).toContain(
      join(dir, ".ai-guardrails", "config.toml")
    );
    expect((err as Error).message).toContain("Fix or delete the file");
  });

  test("a config that fails the schema throws, naming the bad key", () => {
    const dir = repoWithConfig("[hooks]\nmanaged_paths = 5\n");
    const err = catchError(() => loadHookConfig(dir));
    expect(err).toMatchObject({ code: "AG_HOOK_CONFIG_INVALID" });
    expect((err as Error).message).toContain("hooks.managed_paths");
  });
});
