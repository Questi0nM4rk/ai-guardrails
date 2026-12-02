import type { Handler } from "../../lib/cli-base.ts";
import { ok } from "../../lib/outcome.ts";
import { requireRepo } from "../call.ts";
import { installHooks, uninstallHooks } from "../engine/git-hooks.ts";
import { pathNotes, targetOf } from "./verbs.ts";

const install: Handler = (call) => {
  const hooks = installHooks(requireRepo(targetOf(call)));
  const notes = pathNotes();
  return ok({ hooks, notes }, [...hooks, ...notes.map((note) => `note      ${note}`)].join("\n"));
};

const uninstall: Handler = (call) => {
  const hooks = uninstallHooks(requireRepo(targetOf(call)));
  return ok({ hooks }, hooks.join("\n"));
};

export const hookHandlers = { install, uninstall };
