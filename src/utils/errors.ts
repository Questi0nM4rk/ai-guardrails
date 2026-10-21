/** Returns true if `err` is a Node.js ENOENT (file not found) error. */
export function isEnoent(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  return "code" in err && err.code === "ENOENT";
}

/** Stable codes: what the person sees and what a script can match on. */
export type GuardrailsErrorCode =
  | "AG_HOOK_CONFIG_INVALID"
  | "AG_LINTER_OUTPUT_UNPARSEABLE"
  | "AG_AUDIT_READ_FAILED"
  | "AG_AUDIT_WRITE_FAILED";

/** A failure the project names: a stable code plus a message that says what to do. */
export class GuardrailsError extends Error {
  readonly code: GuardrailsErrorCode;

  constructor(code: GuardrailsErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "GuardrailsError";
    this.code = code;
  }
}
