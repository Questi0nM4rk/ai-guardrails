import type { HookModule } from "@questi0nm4rk/hook-kit";
import { ask, createModule, custom } from "@questi0nm4rk/hook-kit";
import { suppressCommentsRule } from "@/check/rules/suppress-comments";
import { buildAllModules, loadHookConfig } from "@/check/ruleset";
import { GuardrailsError } from "@/utils/errors";

/** The ruleset could not be built: every tool call asks, with the error code and
 *  the fix in the reason. Never an allow, never the half-ruleset. */
function configErrorModules(error: GuardrailsError): HookModule[] {
  const reason = `${error.code}: ${error.message}`;
  return [
    createModule(
      {
        id: "hook-config-error",
        name: "Hook config could not be loaded",
        events: ["PreToolUse", "PostToolUse"],
      },
      [custom("hook-config-error", () => ask(reason, "[ai-guardrails]"))]
    ),
  ];
}

function buildModules(): HookModule[] {
  try {
    return [
      ...buildAllModules(loadHookConfig()),
      createModule(
        {
          id: "suppress-comments",
          name: "Suppress unjustified linter-disable comments",
          events: ["PostToolUse"],
          matchers: ["Edit", "Write", "NotebookEdit"],
        },
        [suppressCommentsRule()]
      ),
    ];
  } catch (e: unknown) {
    if (e instanceof GuardrailsError) return configErrorModules(e);
    throw e;
  }
}

const modules: HookModule[] = buildModules();

export default modules;
