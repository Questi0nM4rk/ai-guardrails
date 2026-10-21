import type { EvaluationOutcome, HookEvent } from "@questi0nm4rk/hook-kit";
import { evaluate } from "@questi0nm4rk/hook-kit";
import { buildAllModules, loadHookConfig } from "@/check/ruleset";

export type CheckDecision = "allow" | "ask" | "deny";

export type CheckResult =
  | { decision: "allow" }
  | { decision: "ask"; reason: string }
  | { decision: "deny"; reason: string };

export type ToolEvent =
  | { type: "bash"; command: string }
  | { type: "write"; path: string }
  | { type: "read"; path: string };

const PRETOOLUSE = "PreToolUse" as const;

function synthesizeEvent(event: ToolEvent, sessionId: string): HookEvent {
  const base = {
    eventName: PRETOOLUSE,
    sessionId,
    cwd: process.cwd(),
    transcriptPath: "",
    raw: {},
  };
  if (event.type === "bash") {
    return { ...base, toolName: "Bash", toolInput: { command: event.command } };
  }
  return {
    ...base,
    toolName: event.type === "write" ? "Write" : "Read",
    toolInput: { file_path: event.path },
  };
}

/** In-process Bash command evaluation for BDD steps and tests. */
export async function isDangerous(command: string): Promise<CheckResult | null> {
  const result = await evaluateInProcess({ type: "bash", command });
  return result.decision === "allow" ? null : result;
}

/** Generic in-process evaluation — used by BDD step files. */
export async function evaluateInProcess(event: ToolEvent): Promise<CheckResult> {
  const modules = buildAllModules(loadHookConfig());
  return toCheckResult(
    await evaluate(synthesizeEvent(event, "ag-in-process"), modules)
  );
}

/** Maps a hook-kit outcome to the check result; only the terminal decides. */
export function toCheckResult(outcome: EvaluationOutcome): CheckResult {
  const terminal = outcome.terminal;
  if (terminal === null) return { decision: "allow" };
  return { decision: terminal.kind, reason: terminal.reason };
}

export { synthesizeEvent };
