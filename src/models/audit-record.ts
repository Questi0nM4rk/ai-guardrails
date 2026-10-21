import { z } from "zod";

const checkRecordSchema = z.object({
  kind: z.literal("check"),
  timestamp: z.string(), // ISO 8601
  command: z.string(),
  projectDir: z.string(),
  durationMs: z.number(),
  issueCount: z.number(),
  newIssueCount: z.number(),
  exitCode: z.number(),
});

/** One hook evaluation. `inputHash` is the sha256 of the tool input, never the input:
 *  a command can hold secrets and the log is plain text. */
const hookRecordSchema = z.object({
  kind: z.literal("hook"),
  timestamp: z.string(), // ISO 8601
  toolName: z.string(),
  decision: z.enum(["allow", "ask", "deny"]),
  ruleIds: z.array(z.string()),
  reason: z.string().nullable(),
  durationMs: z.number(),
  program: z.string().nullable(), // resolved command name, Bash only
  inputHash: z.string(),
});

/**
 * One line in .ai-guardrails/audit.jsonl, append-only.
 * "check" is written by every `check` run, "hook" by every hook evaluation.
 */
export const auditRecordSchema = z.discriminatedUnion("kind", [
  checkRecordSchema,
  hookRecordSchema,
]);

export type AuditRecord = z.infer<typeof auditRecordSchema>;
export type CheckAuditRecord = z.infer<typeof checkRecordSchema>;
export type HookAuditRecord = z.infer<typeof hookRecordSchema>;
