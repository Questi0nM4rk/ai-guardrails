import { join } from "node:path";
import { buildContext } from "@/commands/context";
import { type AuditRecord, auditRecordSchema } from "@/models/audit-record";
import { AUDIT_PATH } from "@/models/paths";
import { GuardrailsError, isEnoent } from "@/utils/errors";

export type ReportKind = AuditRecord["kind"];

function formatRecord(r: AuditRecord): string {
  const date = r.timestamp.slice(0, 16).replace("T", " ");
  if (r.kind === "check") {
    const status = r.exitCode === 0 ? "ok   " : "error";
    return `  ${date}  check  ${status}  ${r.newIssueCount} new,  ${r.issueCount} total`;
  }
  const subject = r.program === null ? r.toolName : `${r.toolName} ${r.program}`;
  const rules = r.ruleIds.length > 0 ? `  [${r.ruleIds.join(", ")}]` : "";
  return `  ${date}  hook   ${r.decision.padEnd(5)}  ${subject}${rules}  ${r.durationMs}ms`;
}

export async function runReport(
  projectDir: string,
  flags: Record<string, unknown>
): Promise<void> {
  const ctx = buildContext(projectDir, flags);
  const { fileManager, console: cons } = ctx;

  const last = typeof flags.last === "number" ? flags.last : 10;
  const kind = flags.kind;

  let text: string;
  try {
    text = await fileManager.readText(join(projectDir, AUDIT_PATH));
  } catch (err: unknown) {
    if (!isEnoent(err)) {
      throw new GuardrailsError(
        "AG_AUDIT_READ_FAILED",
        `cannot read ${AUDIT_PATH}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }
    cons.info("No audit log found. Run ai-guardrails check first.");
    return;
  }

  const records: AuditRecord[] = [];
  let malformed = 0;
  for (const l of text.split("\n")) {
    const trimmed = l.trim();
    if (!trimmed) continue;
    try {
      const parsed = auditRecordSchema.parse(JSON.parse(trimmed));
      if (kind === undefined || parsed.kind === kind) records.push(parsed);
    } catch {
      malformed++;
    }
  }
  if (malformed > 0) {
    process.stderr.write(`${malformed} malformed audit line(s) skipped\n`);
  }

  const recent = records.slice(Math.max(0, records.length - last));
  if (recent.length === 0) {
    cons.info(kind === undefined ? "No audit records." : `No ${String(kind)} records.`);
    return;
  }

  cons.info("Recent audit history:");
  for (const r of recent) {
    cons.info(formatRecord(r));
  }
}
