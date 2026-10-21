import { describe, expect, test } from "bun:test";
import type { HookEvent, ProtocolAdapter } from "@questi0nm4rk/hook-kit";
import { createModule, custom, deny, evaluate } from "@questi0nm4rk/hook-kit";
import { auditHook } from "@/check/audit";
import type { FileManager } from "@/infra/file-manager";
import { auditRecordSchema } from "@/models/audit-record";
import { FakeFileManager } from "../fakes/fake-file-manager";

const event: HookEvent = {
  eventName: "PreToolUse",
  sessionId: "t",
  cwd: "/repo",
  transcriptPath: "",
  toolName: "Bash",
  toolInput: { command: "rm -rf /" },
  raw: {},
};

const denyModule = createModule(
  { id: "deny-all", name: "deny all", events: ["PreToolUse"] },
  [custom("deny-all", () => deny("never"))]
);

function innerAdapter(sink: string[]): ProtocolAdapter {
  return {
    readInput: async () => event,
    writeOutput: (outcome) => {
      sink.push(outcome.terminal?.kind ?? "allow");
    },
    handleError: () => undefined,
  };
}

async function runOnce(fm: FileManager, sink: string[]) {
  const audited = auditHook([denyModule], innerAdapter(sink), fm, "/repo");
  const e = await audited.adapter.readInput();
  const outcome = await evaluate(e, audited.modules);
  await audited.adapter.writeOutput(outcome, e);
}

describe("auditHook", () => {
  test("records a deny with the module id that fired it", async () => {
    const fm = new FakeFileManager();
    const sink: string[] = [];
    await runOnce(fm, sink);

    const line = fm.appended[0]?.[1] ?? "";
    expect(line.endsWith("\n")).toBe(true);
    const record = auditRecordSchema.parse(JSON.parse(line));
    expect(record).toMatchObject({
      kind: "hook",
      decision: "deny",
      ruleIds: ["deny-all"],
      reason: "never",
      program: "rm",
    });
    expect(sink).toEqual(["deny"]);
  });

  test("a failed log write is reported and the decision still goes out", async () => {
    const fm = new FakeFileManager();
    fm.appendText = async () => {
      throw new Error("disk full");
    };
    const sink: string[] = [];
    await runOnce(fm, sink);
    expect(sink).toEqual(["deny"]);
  });
});
