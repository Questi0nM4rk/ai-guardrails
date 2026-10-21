import { createHash } from "node:crypto";
import type {
  EvaluationOutcome,
  HookEvent,
  HookModule,
  ProtocolAdapter,
  Rule,
} from "@questi0nm4rk/hook-kit";
import { findCalls, parse, resolvedCmd, unwrapDeep } from "@questi0nm4rk/shell-ast";
import type { FileManager } from "@/infra/file-manager";
import { appendAuditRecord } from "@/steps/append-audit-record";

// A program name is short and made of name characters; anything else, or a long
// token, may be a secret typed as the command word, so it is never logged.
const PROGRAM_NAME = /^[A-Za-z][A-Za-z0-9._+-]{0,31}$/;

function isLoggableProgram(name: string): boolean {
  return (
    PROGRAM_NAME.test(name) &&
    !/[A-Z0-9]{12,}/.test(name) &&
    !/^[A-Za-z0-9]{24,}$/.test(name)
  );
}

/** Resolved name of the first command in a Bash command (`sudo rm -rf x` is `rm`),
 *  or null when the command does not parse, has no static command word, or the word
 *  does not look like a program name. */
export async function resolveProgram(command: string): Promise<string | null> {
  try {
    const first = findCalls(await parse(command))[0];
    if (first === undefined) return null;
    const layers = unwrapDeep(first);
    const innermost = layers[layers.length - 1];
    const name = (innermost !== undefined ? resolvedCmd(innermost) : undefined) ?? null;
    return name !== null && isLoggableProgram(name) ? name : null;
  } catch {
    return null;
  }
}

function hashToolInput(toolInput: HookEvent["toolInput"]): string {
  return createHash("sha256").update(JSON.stringify(toolInput)).digest("hex");
}

function recordTerminals(mod: HookModule, fired: Set<string>): HookModule {
  const rules = mod.rules.map(
    (rule): Rule => ({
      kind: rule.kind,
      async evaluate(event, ctx) {
        const decision = await rule.evaluate(event, ctx);
        if (decision?.kind === "deny" || decision?.kind === "ask") fired.add(mod.id);
        return decision;
      },
    })
  );
  return { ...mod, rules };
}

/**
 * Makes a hook binary log one `hook` record per evaluation, allows included.
 *
 * hook-kit 0.8 has no observer hook, so this does by hand what a DecisionObserver would:
 * the modules are wrapped to note which ones returned a deny or an ask, and the adapter
 * is wrapped to write the record when the final outcome arrives, once per event, after
 * inline-shell recursion. A failed log write goes to stderr and never changes the decision.
 */
export function auditHook(
  modules: readonly HookModule[],
  inner: ProtocolAdapter,
  fileManager: FileManager,
  projectDir: string
): { modules: HookModule[]; adapter: ProtocolAdapter } {
  const fired = new Set<string>();
  let startedAt = performance.now();

  const adapter: ProtocolAdapter = {
    async readInput() {
      const event = await inner.readInput();
      startedAt = performance.now();
      return event;
    },
    async writeOutput(outcome: EvaluationOutcome, event: HookEvent) {
      const durationMs = Math.round(performance.now() - startedAt);
      const command = event.toolInput.command;
      try {
        await appendAuditRecord(
          projectDir,
          {
            kind: "hook",
            timestamp: new Date().toISOString(),
            toolName: event.toolName,
            decision: outcome.terminal?.kind ?? "allow",
            ruleIds: [...fired],
            reason: outcome.terminal?.reason ?? null,
            durationMs,
            program:
              event.toolName === "Bash" && typeof command === "string"
                ? await resolveProgram(command)
                : null,
            inputHash: hashToolInput(event.toolInput),
          },
          fileManager
        );
      } catch (err: unknown) {
        process.stderr.write(
          `[ai-guardrails] audit log write failed: ${String(err)}\n`
        );
      }
      return inner.writeOutput(outcome, event);
    },
    handleError: (error) => inner.handleError(error),
  };

  return { modules: modules.map((m) => recordTerminals(m, fired)), adapter };
}
