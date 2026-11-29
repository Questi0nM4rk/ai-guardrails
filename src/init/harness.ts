// What choosing a harness adds to a project, the same for every harness: the guard rule file, the
// dependencies it resolves, and the script that builds the guard from it. The harness's own
// registration of that guard is not written here.

import { GUARD_RULES_PATH, GUARD_RULES_TEXT } from "./kit-data.ts";

interface HarnessFile {
  readonly path: string;
  readonly content: string;
}

/** hook-kit and shell-ast until they are released: a link to their checkouts on this machine. At
 * release each becomes one exact version. */
const HOOK_KIT = "link:/home/qs_m4rk/.t3/worktrees/hook-kit/qsm-stack-beta-723e097e41e46bcc";
const SHELL_AST = "link:/home/qs_m4rk/.t3/worktrees/shell-ast/qsm-stack-beta-0ce529d0efd30b13";

const BUILD_GUARD = `bun node_modules/@questi0nm4rk/hook-kit/src/build/cli.ts build ${GUARD_RULES_PATH} --out dist/guard --adapter cc-tools --security strict-deny`;

/** What package.json gains: merged into the project's own, which keeps everything it has. */
const PACKAGE_ADDITIONS = `{
  "scripts": {
    "build:guard": "${BUILD_GUARD}"
  },
  "dependencies": {
    "@questi0nm4rk/hook-kit": "${HOOK_KIT}",
    "@questi0nm4rk/shell-ast": "${SHELL_AST}"
  }
}
`;

/** The files a chosen harness adds; none when no harness is chosen. */
export function harnessFiles(harnesses: readonly string[]): HarnessFile[] {
  if (harnesses.length === 0) {
    return [];
  }
  return [
    { path: GUARD_RULES_PATH, content: GUARD_RULES_TEXT },
    { path: "package.json", content: PACKAGE_ADDITIONS },
  ];
}
