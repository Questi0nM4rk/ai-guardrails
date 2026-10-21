import type { ResolvedConfig } from "@/config/schema";
import type { ConfigGenerator } from "@/generators/types";
import { withHashHeader } from "@/utils/hash";

/** golangci-lint v2 config: `version: "2"` is required, and staticcheck there
 *  already includes the old gosimple and stylecheck. */
function renderGolangciYml(_config: ResolvedConfig): string {
  const content = `version: "2"
linters:
  enable:
    - staticcheck
`;
  return withHashHeader(content);
}

export const golangciGenerator: ConfigGenerator = {
  id: "golangci",
  configFile: ".golangci.yml",
  languages: ["go"],
  generate(config: ResolvedConfig): string {
    return renderGolangciYml(config);
  },
};
