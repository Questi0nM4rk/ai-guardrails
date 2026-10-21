import { dirname, join } from "node:path";
import type { FileManager } from "@/infra/file-manager";
import type { AuditRecord } from "@/models/audit-record";
import { AUDIT_PATH } from "@/models/paths";

/** Append one record as one line to .ai-guardrails/audit.jsonl, creating the directory. */
export async function appendAuditRecord(
  projectDir: string,
  record: AuditRecord,
  fileManager: FileManager
): Promise<void> {
  const file = join(projectDir, AUDIT_PATH);
  await fileManager.mkdir(dirname(file), { parents: true });
  await fileManager.appendText(file, `${JSON.stringify(record)}\n`);
}
