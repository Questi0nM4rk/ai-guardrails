import { buildContext } from "@/commands/context";
import { checkExitCode, checkPipeline } from "@/pipelines/check";

export async function runCheck(
  projectDir: string,
  flags: Record<string, unknown>
): Promise<void> {
  const ctx = buildContext(projectDir, flags);
  const result = await checkPipeline.run(ctx);
  const exitCode = checkExitCode(result);
  if (exitCode === 2) {
    process.stderr.write(`Error: ${result.message ?? "unknown error"}\n`);
  }
  if (exitCode !== 0) process.exit(exitCode);
}
