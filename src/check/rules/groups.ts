import type { HookModule } from "@questi0nm4rk/hook-kit";
import { chmodWorldWritableModule } from "@/check/rules/groups/chmod-world-writable";
import { destructiveRmModule } from "@/check/rules/groups/destructive-rm";
import { gitBypassHooksModule } from "@/check/rules/groups/git-bypass-hooks";
import { gitDestructiveModule } from "@/check/rules/groups/git-destructive";
import { gitForcePushModule } from "@/check/rules/groups/git-force-push";
import { remoteCodeExecModule } from "@/check/rules/groups/remote-code-exec";

/** A logical AG rule group: one hook-kit module, toggled by id in `disabled_groups`. */
export interface RuleGroup {
  readonly id: string;
  readonly module: HookModule;
}

export const ALL_RULE_GROUPS: readonly RuleGroup[] = [
  {
    id: "destructive-rm",
    module: destructiveRmModule,
  },
  {
    id: "git-force-push",
    module: gitForcePushModule,
  },
  {
    id: "git-destructive",
    module: gitDestructiveModule,
  },
  {
    id: "git-bypass-hooks",
    module: gitBypassHooksModule,
  },
  {
    id: "chmod-world-writable",
    module: chmodWorldWritableModule,
  },
  {
    id: "remote-code-exec",
    module: remoteCodeExecModule,
  },
] as const;

export function collectModules(groups: readonly RuleGroup[]): HookModule[] {
  return groups.map((g) => g.module);
}
