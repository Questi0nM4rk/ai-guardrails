import { join } from "node:path";
import type { InitContext, InitModule, InitModuleResult } from "@/init/types";
import { AUDIT_PATH } from "@/models/paths";

export const auditGitignoreModule: InitModule = {
  id: "audit-gitignore",
  name: "Audit log gitignore",
  description: "Keep .ai-guardrails/audit.jsonl out of version control",
  category: "baseline",
  defaultEnabled: true,

  async detect(_ctx: InitContext): Promise<boolean> {
    return true;
  },

  async execute(ctx: InitContext): Promise<InitModuleResult> {
    const file = join(ctx.projectDir, ".gitignore");
    const existing = (await ctx.fileManager.exists(file))
      ? await ctx.fileManager.readText(file)
      : "";

    if (existing.split("\n").some((l) => l.trim() === AUDIT_PATH)) {
      return { status: "skipped", message: `${AUDIT_PATH} already ignored` };
    }

    const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";
    await ctx.fileManager.appendText(file, `${separator}${AUDIT_PATH}\n`);
    return {
      status: "ok",
      message: `${AUDIT_PATH} added to .gitignore`,
      filesModified: [".gitignore"],
    };
  },
};
