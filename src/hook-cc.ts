// Entry of the Claude Code hook binary (dist/ai-guardrails-hk-cc-tools): the modules of
// src/hooks.ts run through hook-kit's Claude Code adapter, each evaluation audit-logged.
import { run } from "@questi0nm4rk/hook-kit";
import { claudeCodeAdapter } from "@questi0nm4rk/hook-kit/adapters/claude-code";
import { auditHook } from "@/check/audit";
import modules from "@/hooks";
import { RealFileManager } from "@/infra/file-manager";

const audited = auditHook(
  modules,
  claudeCodeAdapter,
  new RealFileManager(),
  process.cwd()
);
run(audited.modules, audited.adapter);
