// What choosing a harness adds to a project: where it can be written, the registration of
// qsm-stack's one guard binary in that harness. The guard is the same for every project, so no
// project carries rules or a guard build of its own. The registration is the one place that knows
// a harness.

interface HarnessFile {
  readonly path: string;
  readonly content: string;
}

/** hook-kit's adapters until it is released: its checkout on this machine. At release they become
 * one exact version of a package. */
const HOOK_KIT_DIR = "/home/qs_m4rk/.t3/worktrees/hook-kit/qsm-stack-beta-723e097e41e46bcc";

/** The guard qsm-stack installs beside itself; init finds it on PATH. */
export const GUARD_NAME = "qsm-stack-guard";

interface Harness {
  readonly label: string;
  /** why a person would pick it, one line */
  readonly reason: string;
  /** the file the harness reads to find the guard, for the guard's absolute path; absent where
   * init cannot write it */
  readonly registration?: (guard: string) => HarnessFile;
  /** what the person must know or do after init, said once in what init prints */
  readonly note: (guard: string) => string;
}

const OPENCODE = (guard: string): string => `{
  "plugins": [
    {
      "package": "${HOOK_KIT_DIR}/adapters/opencode",
      "options": { "guard": "${guard}" }
    }
  ]
}
`;

const PI = (
  guard: string,
): string => `import { piGuard } from "${HOOK_KIT_DIR}/adapters/pi/index.ts";

export default piGuard("${guard}");
`;

const REGISTER_YOURSELF = `register ${GUARD_NAME} in its hooks yourself; init does not write that file`;

const registerNote =
  (harness: string) =>
  (guard: string): string =>
    `${harness}: register ${guard} for PreToolUse (Bash), SessionStart and Stop in its hook settings; init does not write that file`;

/** The harnesses a project can run under, in the order the question lists them. */
const HARNESSES: Readonly<Record<string, Harness>> = {
  "claude-code": {
    label: "Claude Code",
    reason: REGISTER_YOURSELF,
    note: registerNote("Claude Code"),
  },
  "t3-code": {
    label: "T3 Code",
    reason: REGISTER_YOURSELF,
    note: registerNote("T3 Code"),
  },
  opencode: {
    label: "OpenCode",
    reason: "writes the plugin entry into opencode.json; proven on OpenCode 2",
    registration: (guard) => ({ path: "opencode.json", content: OPENCODE(guard) }),
    note: (guard) => `OpenCode: opencode.json runs ${guard} before every tool call`,
  },
  pi: {
    label: "Pi (unverified)",
    reason: "writes .pi/extensions/hook-kit.ts; not yet run against a live Pi",
    registration: (guard) => ({ path: ".pi/extensions/hook-kit.ts", content: PI(guard) }),
    note: () =>
      "Pi: unverified against a live Pi, and it loads a project's extensions only after the person trusts the project",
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

/** The registration files of the chosen harnesses, naming the guard at `guard`. */
export function harnessFiles(harnesses: readonly string[], guard: string): HarnessFile[] {
  return chosen(harnesses).flatMap((harness) =>
    harness.registration === undefined ? [] : [harness.registration(guard)],
  );
}

/** What init says once it has applied, one line per chosen harness. */
export function harnessNotes(harnesses: readonly string[], guard: string): string[] {
  return chosen(harnesses).map((harness) => harness.note(guard));
}
