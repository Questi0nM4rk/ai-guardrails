// What choosing a harness adds to a project: the guard rule file, the dependency it resolves, the
// script that builds the guard from it, and, where it can be written, the registration of that
// guard in the harness. The registration is the one place that knows a harness.

import { GUARD_RULES_PATH, GUARD_RULES_TEXT } from "./kit-data.ts";

interface HarnessFile {
  readonly path: string;
  readonly content: string;
}

/** hook-kit until it is released: a link to its checkout on this machine. At release it becomes
 * one exact version. */
const HOOK_KIT = "link:/home/qs_m4rk/.t3/worktrees/hook-kit/qsm-stack-beta-723e097e41e46bcc";
const HOOK_KIT_DIR = "./node_modules/@questi0nm4rk/hook-kit";

/** The guard a project builds, relative to the project. */
const GUARD = "dist/guard";

interface Harness {
  readonly label: string;
  /** why a person would pick it, one line */
  readonly reason: string;
  /** a person is present there and can be asked, so the guard may ask instead of denying */
  readonly asks: boolean;
  /** the file the harness reads to find the guard; absent where init cannot write it */
  readonly registration?: HarnessFile;
  /** what the person must know or do after init, said once in what init prints */
  readonly note: string;
}

const OPENCODE = `{
  "plugins": [
    {
      "package": "${HOOK_KIT_DIR}/adapters/opencode",
      "options": { "guard": "${GUARD}" }
    }
  ]
}
`;

const PI = `import { piGuard } from "../../node_modules/@questi0nm4rk/hook-kit/adapters/pi/index.ts";

export default piGuard("${GUARD}");
`;

const REGISTER_YOURSELF = `adds the guard rule file and its build; register ${GUARD} in its hooks yourself`;

/** The harnesses a project can run under, in the order the question lists them. */
const HARNESSES: Readonly<Record<string, Harness>> = {
  "claude-code": {
    label: "Claude Code",
    reason: REGISTER_YOURSELF,
    asks: false,
    note: `Claude Code: register ${GUARD} for PreToolUse (Bash), SessionStart and Stop in its hook settings; init does not write that file`,
  },
  "t3-code": {
    label: "T3 Code",
    reason: REGISTER_YOURSELF,
    asks: false,
    note: `T3 Code: register ${GUARD} for PreToolUse (Bash), SessionStart and Stop in its hook settings; init does not write that file`,
  },
  opencode: {
    label: "OpenCode",
    reason: "writes the plugin entry into opencode.json; proven on OpenCode 2",
    asks: true,
    registration: { path: "opencode.json", content: OPENCODE },
    note: "OpenCode: the guard asks the person before a guarded command; opencode --auto approves every ask",
  },
  pi: {
    label: "Pi (unverified)",
    reason: "writes .pi/extensions/hook-kit.ts; not yet run against a live Pi",
    asks: true,
    registration: { path: ".pi/extensions/hook-kit.ts", content: PI },
    note: "Pi: unverified against a live Pi, and it loads a project's extensions only after the person trusts the project",
  },
};

/** The options of the harness question. */
export const HARNESS_OPTIONS = Object.entries(HARNESSES).map(([id, harness]) => ({
  id,
  label: harness.label,
  reason: harness.reason,
}));

function chosen(harnesses: readonly string[]): Harness[] {
  return harnesses.flatMap((id) => {
    const harness = HARNESSES[id];
    return harness === undefined ? [] : [harness];
  });
}

/** What package.json gains: merged into the project's own, which keeps everything it has. Where a
 * person can be asked the guard asks; elsewhere what it cannot verify is denied. */
function packageAdditions(asks: boolean): string {
  const security = asks ? "strict-but-asks" : "strict-deny";
  const build = `bun ${HOOK_KIT_DIR}/src/build/cli.ts build ${GUARD_RULES_PATH} --out ${GUARD} --adapter cc-tools --security ${security}`;
  return `{
  "scripts": {
    "build:guard": "${build}"
  },
  "dependencies": {
    "@questi0nm4rk/hook-kit": "${HOOK_KIT}"
  }
}
`;
}

/** The files the chosen harnesses add; none when no harness is chosen. */
export function harnessFiles(harnesses: readonly string[]): HarnessFile[] {
  const picked = chosen(harnesses);
  if (picked.length === 0) {
    return [];
  }
  return [
    { path: GUARD_RULES_PATH, content: GUARD_RULES_TEXT },
    { path: "package.json", content: packageAdditions(picked.some((harness) => harness.asks)) },
    ...picked.flatMap((harness) =>
      harness.registration === undefined ? [] : [harness.registration],
    ),
  ];
}

/** What init says once it has applied, one line per chosen harness. */
export function harnessNotes(harnesses: readonly string[]): string[] {
  return chosen(harnesses).map((harness) => harness.note);
}
