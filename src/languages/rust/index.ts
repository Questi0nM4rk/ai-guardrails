// Rust, through cargo.

import {
  POINT_NAMES,
  FROM_COMMIT,
  FROM_PUSH,
  uvTool,
  rustupComponent,
  SEMGREP_ENGINE_SET,
  semgrepRules,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countSemgrep, countNonZeroExits } from "../../engine/findings.ts";
import { countClippy } from "./parsers.ts";

/** clippy's rule set, passed on the command line because clippy has nowhere
 * else to read it: clippy.toml carries thresholds, not lint levels, and the
 * `[lints]` table belongs to the repository's Cargo.toml, which is not ours to
 * rewrite. Deny, never warn — a warning is a finding nobody decided about.
 *
 * Every lint clippy ships is denied except the two groups and the two lints
 * named here, and each carries why.
 *
 * `all` is correctness, suspicious, style, complexity and perf. `pedantic` is
 * the smell tier. `cargo` reads the manifest. The general and strict profiles
 * deny the same set: rust strictness is the two thresholds in clippy.toml,
 * cognitive complexity and argument count, which is where that axis already
 * lives.
 *
 * `nursery` is off because clippy itself calls it unstable, the argument that
 * keeps oxlint's nursery off. `restriction` is off because it is not a quality
 * set: it holds lints that contradict each other, and clippy ships
 * `blanket_clippy_restriction_lints` to say so. */
const CLIPPY_LINTS: readonly string[] = [
  "-D",
  "clippy::all",
  "-D",
  "clippy::pedantic",
  "-D",
  "clippy::cargo",
  // A transitive dependency's version, decided by the dependency, not by the
  // code under review.
  "-A",
  "clippy::multiple_crate_versions",
  // Publishing metadata: description, license, repository. A crate that never
  // goes to crates.io owes none of it.
  "-A",
  "clippy::cargo_common_metadata",
];

// rustfmt on a standalone file needs the edition, or 2015 parsing rejects
// current syntax; Cargo.toml would know, but the file is scored without it.
const RUSTFMT = { edition: 2021 };

export const rust: LanguageModule<"rust"> = {
  name: "rust",
  detects: [".rs"],
  checkers: [
    {
      name: "clippy",
      measures: {
        counts:
          "clippy and rustc warnings plus clippy-coded errors, one per compiler message; an E-coded compile error is a broken build rather than a finding",
      },
      points: FROM_PUSH,
      extensions: [".rs"],
      binary: "cargo",
      install: rustupComponent("clippy"),
      fileSet: "given",
      configFiles: [
        "**/Cargo.toml",
        "Cargo.lock",
        "clippy.toml",
        ".clippy.toml",
        "rust-toolchain",
        "rust-toolchain.toml",
      ],
      // clippy lints a cargo project, not loose files.
      appliesWhen: {
        needs: "a Cargo.toml at the repository root",
        probe: (read) => read("Cargo.toml") !== null,
        startsWithout: true,
      },
      args: () => ["clippy", "--message-format=json", "--quiet", "--", ...CLIPPY_LINTS],
      count: (stdout, _stderr, exitCode) => countClippy(stdout, exitCode),
    },
    {
      name: "rustfmt",
      measures: { counts: "files whose formatting differs from rustfmt's, one per file" },
      points: POINT_NAMES,
      extensions: [".rs"],
      binary: "rustfmt",
      install: rustupComponent("rustfmt"),
      fileSet: "changed",
      thresholds: RUSTFMT,
      configFiles: ["**/rustfmt.toml", "**/.rustfmt.toml"],
      // One spawn per file: given several, rustfmt exits 1 once for any
      // difference and cannot say how many were unformatted.
      args: (files) => ["--check", "--edition", String(RUSTFMT.edition), ...files],
      eachFile: true,
      count: countNonZeroExits,
    },
    {
      name: "semgrep-rust",
      measures: { counts: "rule matches from p/rust" },
      points: FROM_COMMIT,
      extensions: [".rs"],
      binary: "semgrep",
      install: uvTool("semgrep"),
      fileSet: SEMGREP_ENGINE_SET,
      ...semgrepRules(["p/rust"]),
      count: countSemgrep,
    },
  ],
  fixers: [tool("rustfmt", /\.rs$/, ["rustfmt", "--edition", String(RUSTFMT.edition)])],
};
