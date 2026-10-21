import { golangciGenerator } from "@/generators/golangci";
import { writeConfigFile } from "@/init/modules/file-conflict";
import type { InitContext, InitModule, InitModuleResult } from "@/init/types";

export const golangciConfigModule: InitModule = {
  id: "golangci-config",
  name: "golangci-lint Config",
  description: "Generate .golangci.yml with staticcheck enabled for Go",
  category: "language-config",
  defaultEnabled: true,
  disableFlag: "--no-golangci",
  dependsOn: ["config-tuning"],

  async detect(ctx: InitContext): Promise<boolean> {
    return ctx.languages.some((l) => l.id === "go");
  },

  async execute(ctx: InitContext): Promise<InitModuleResult> {
    const content = golangciGenerator.generate(ctx.config);
    const force = ctx.flags.force === true;

    const result = await writeConfigFile(
      ctx.projectDir,
      golangciGenerator.configFile,
      content,
      force,
      ctx.fileManager
    );

    if (result.status === "skipped") {
      return { status: "skipped", message: result.reason };
    }
    if (result.status === "error") {
      return { status: "error", message: result.message };
    }

    return {
      status: "ok",
      message: `${golangciGenerator.configFile} written`,
      filesCreated: [golangciGenerator.configFile],
    };
  },
};
