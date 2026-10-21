import { AUDIT_PATH } from "@/models/paths";
import type { Pipeline, PipelineContext, PipelineResult } from "@/pipelines/types";
import { appendAuditRecord } from "@/steps/append-audit-record";
import { checkStep } from "@/steps/check-step";
import { detectLanguagesStep } from "@/steps/detect-languages";
import { loadConfigStep } from "@/steps/load-config";
import type { ReportFormat } from "@/steps/report-step";
import { reportStep } from "@/steps/report-step";
import { GuardrailsError } from "@/utils/errors";

/** Exit 0 = clean, 1 = new issues found, 2 = config or tool error (no issues counted). */
export function checkExitCode(result: PipelineResult): number {
  if (result.status === "ok") return 0;
  return (result.issueCount ?? 0) === 0 ? 2 : 1;
}

interface CheckRun {
  result: PipelineResult;
  /** Every issue left after allow rules, baselined ones included. */
  totalIssues: number;
}

async function runChecks(ctx: PipelineContext): Promise<CheckRun> {
  const { projectDir, fileManager, commandRunner, console: cons } = ctx;

  cons.step("Detecting languages...");
  const { result: detectResult, languages } = await detectLanguagesStep(
    projectDir,
    fileManager
  );
  if (detectResult.status === "error") {
    return {
      result: { status: "error", message: detectResult.message },
      totalIssues: 0,
    };
  }
  cons.success(detectResult.message);

  cons.step("Loading config...");
  const { result: configResult, config } = await loadConfigStep(
    projectDir,
    fileManager
  );
  if (configResult.status === "error" || config === null) {
    return {
      result: { status: "error", message: configResult.message },
      totalIssues: 0,
    };
  }
  cons.success(configResult.message);

  cons.step("Running checks...");
  const {
    result: checkResult,
    issues,
    newIssueCount,
  } = await checkStep(projectDir, languages, config, commandRunner, fileManager, cons);

  const rawFormat = ctx.flags.format;
  const format: ReportFormat = rawFormat === "sarif" ? "sarif" : "text";
  await reportStep(issues, format, cons, fileManager);

  if (checkResult.status === "error") {
    return {
      result: {
        status: "error",
        message: checkResult.message,
        issueCount: newIssueCount,
      },
      totalIssues: issues.length,
    };
  }

  cons.success(checkResult.message);
  return {
    result: { status: "ok", issueCount: newIssueCount },
    totalIssues: issues.length,
  };
}

export const checkPipeline: Pipeline = {
  async run(ctx: PipelineContext): Promise<PipelineResult> {
    const startedAt = Date.now();
    const { result, totalIssues } = await runChecks(ctx);
    try {
      await appendAuditRecord(
        ctx.projectDir,
        {
          kind: "check",
          timestamp: new Date(startedAt).toISOString(),
          command: "check",
          projectDir: ctx.projectDir,
          durationMs: Date.now() - startedAt,
          issueCount: totalIssues,
          newIssueCount: result.issueCount ?? 0,
          exitCode: checkExitCode(result),
        },
        ctx.fileManager
      );
    } catch (err: unknown) {
      throw new GuardrailsError(
        "AG_AUDIT_WRITE_FAILED",
        `cannot write ${AUDIT_PATH}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }
    return result;
  },
};
