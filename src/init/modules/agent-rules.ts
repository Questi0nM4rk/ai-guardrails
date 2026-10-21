import { agentRulesGenerator, detectAgentTools } from "@/generators/agent-rules";
import { writeConfigFile } from "@/init/modules/file-conflict";
import type { InitContext, InitModule, InitModuleResult } from "@/init/types";
import { setupAgentInstructionsStep } from "@/steps/setup-agent-instructions";

export const agentRulesModule: InitModule = {
  id: "agent-rules",
  name: "Agent Rules",
  description: "Write AI agent rules files for detected tools",
  category: "agent",
  defaultEnabled: true,
  disableFlag: "--no-agent-rules",

  // The base rules file is a generated config that `generate --check` expects,
  // so it is written in every project, whatever agent tools are detected.
  async detect(_ctx: InitContext): Promise<boolean> {
    return true;
  },

  async execute(ctx: InitContext): Promise<InitModuleResult> {
    const force = ctx.flags.force === true;
    const base = await writeConfigFile(
      ctx.projectDir,
      agentRulesGenerator.configFile,
      agentRulesGenerator.generate(ctx.config),
      force,
      ctx.fileManager
    );
    if (base.status === "error") {
      return { status: "error", message: base.message };
    }

    const tools = await detectAgentTools(ctx.projectDir, ctx.fileManager);
    const hasTools = Object.values(tools).some(Boolean);
    if (!hasTools) {
      return {
        status: "ok",
        message: `${agentRulesGenerator.configFile} written`,
        filesCreated: [agentRulesGenerator.configFile],
      };
    }

    const result = await setupAgentInstructionsStep(
      ctx.projectDir,
      ctx.fileManager,
      force
    );

    if (result.status === "error") {
      return { status: "error", message: result.message };
    }

    return {
      status: "ok",
      message: result.message,
    };
  },
};
