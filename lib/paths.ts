// Where a tool keeps what it writes on this machine. Every location comes from the environment:
// the XDG variable when it is set, else the XDG default under HOME. No other machine path exists.
import { isAbsolute, join } from "node:path";
import { QsmError } from "./qsm-error.ts";

export type Env = Readonly<Record<string, string | undefined>>;

function home(env: Env): string {
  const dir = env["HOME"];
  if (dir === undefined || !isAbsolute(dir)) {
    throw new QsmError("missing", "HOME is not set to an absolute path", {
      next: "set HOME, or set XDG_CONFIG_HOME, XDG_STATE_HOME and XDG_CACHE_HOME",
    });
  }
  return dir;
}

/** The XDG base directory `variable` names; the specification ignores a relative value. */
function base(env: Env, variable: string, fallback: readonly string[]): string {
  const dir = env[variable];
  return dir !== undefined && isAbsolute(dir) ? dir : join(home(env), ...fallback);
}

/** `tool`'s configuration directory: what the person wrote or chose. */
export function configDir(env: Env, tool: string): string {
  return join(base(env, "XDG_CONFIG_HOME", [".config"]), tool);
}

/** `tool`'s state directory: what must survive a restart and is not configuration. */
export function stateDir(env: Env, tool: string): string {
  return join(base(env, "XDG_STATE_HOME", [".local", "state"]), tool);
}

/** `tool`'s cache directory: what can be removed and built again. */
export function cacheDir(env: Env, tool: string): string {
  return join(base(env, "XDG_CACHE_HOME", [".cache"]), tool);
}
