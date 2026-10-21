import type { HookModule, Rule } from "@questi0nm4rk/hook-kit";
import { ask, cmd, createModule } from "@questi0nm4rk/hook-kit";
import { findCalls, wordToLit } from "@questi0nm4rk/shell-ast";

const LABEL = "[ai-guardrails]";
const EXEC_FLAGS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

function basename(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/** `find ... -delete` and `find ... -exec rm ...` delete a tree without ever naming rm
 *  as the command word, so the rm rule cannot see them. */
function findDeletes(words: readonly (string | null)[]): boolean {
  if (words[0] == null || basename(words[0]) !== "find") return false;
  return words.some(
    (w, i) =>
      w === "-delete" ||
      (w != null &&
        EXEC_FLAGS.has(w) &&
        words[i + 1] != null &&
        basename(String(words[i + 1])) === "rm")
  );
}

const findDeleteRule: Rule = {
  kind: "find-delete",
  async evaluate(event, ctx) {
    if (event.toolName !== "Bash") return null;
    const ast = await ctx.getBashAst();
    if (ast === null) return null;
    for (const call of findCalls(ast)) {
      if (findDeletes(call.args.map((w) => wordToLit(w)))) {
        return ask("find with -delete or -exec rm", LABEL);
      }
    }
    return null;
  },
};

export const destructiveRmModule: HookModule = createModule(
  {
    id: "destructive-rm",
    name: "Destructive rm",
    events: ["PreToolUse"],
    matchers: ["Bash"],
  },
  [
    cmd("rm")
      .withFlag("--recursive")
      .withFlag("--force")
      .ask("rm with --recursive and --force flags", LABEL),
    findDeleteRule,
  ]
);
