// Scaffolded per-tool configs.

import { PROFILE_DATA } from "./profiles-data.ts";
import type { ReadFile } from "./checker.ts";
import { isConfigless, LANGUAGES, type Language } from "./registry.ts";

export function listProfiles(): string[] {
  return Object.keys(PROFILE_DATA).toSorted();
}

export interface ProfileFile {
  language: Language;
  file: string;
  content: string;
}

/**
 * The files one profile ships for one language: the language's own, then the named target's on
 * top, a target file replacing the base file of the same name.
 */
function filesFor(
  table: Readonly<Record<string, readonly { file: string; content: string }[]>>,
  language: Language,
  target: string | undefined,
): { file: string; content: string }[] {
  const base = [...(table[language] ?? [])];
  if (target === undefined) {
    return base;
  }
  const overlay = table[`${language}@${target}`] ?? [];
  const byName = new Map(base.map((entry) => [entry.file, entry]));
  for (const entry of overlay) {
    byName.set(entry.file, entry);
  }
  return [...byName.values()];
}

/** The files one profile ships for `languages`, in the order of `LANGUAGES`, the module list. A
 * language with nothing embedded for this profile ships nothing. */
export function profileFiles(
  profile: string,
  languages: readonly Language[],
  targets: Readonly<Record<string, string>> = {},
): ProfileFile[] {
  const table = PROFILE_DATA[profile];
  if (table === undefined) {
    return [];
  }
  const out: ProfileFile[] = [];
  for (const language of LANGUAGES) {
    if (!languages.includes(language)) {
      continue;
    }
    for (const entry of filesFor(table, language, targets[language])) {
      out.push({ language, ...entry });
    }
  }
  return out;
}

/** Whether the side `read` reads already carries a config file this or any shipped profile
 * would put there for `language` — the check that stands behind "a selected
 * language has no scaffolded config": a language declared configless always
 * passes, since there is nothing to scaffold. */
export function hasScaffoldedConfig(read: ReadFile, language: Language): boolean {
  if (isConfigless(language)) {
    return true;
  }
  const names = new Set<string>();
  for (const profile of listProfiles()) {
    for (const entry of profileFiles(profile, [language])) {
      names.add(entry.file);
    }
  }
  if (names.size === 0) {
    // no profile ships anything for this language at all
    return true;
  }
  return [...names].some((name) => read(name) !== null);
}
