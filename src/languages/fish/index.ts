// fish.

import {
  POINT_NAMES,
  FROM_COMMIT,
  systemPackage,
  shipsWith,
  syntaxProbe,
  tool,
  type LanguageModule,
} from "../../engine/checker.ts";
import { countNonZeroExits } from "../../engine/findings.ts";

export const fish: LanguageModule<"fish"> = {
  name: "fish",
  configless: true,
  detects: [".fish"],
  checkers: [
    {
      name: "fish-syntax",
      measures: { counts: "files fish's own parser refuses, one per file" },
      points: POINT_NAMES,
      extensions: [".fish"],
      binary: "fish",
      install: systemPackage("fish"),
      fileSet: "changed",
      // -N: fish -n alone still runs config.fish/conf.d as a real startup.
      ...syntaxProbe(["-N", "-n"]),
    },
    {
      name: "fish-indent",
      measures: { counts: "files whose formatting differs from fish_indent's, one per file" },
      points: FROM_COMMIT,
      extensions: [".fish"],
      binary: "fish_indent",
      install: shipsWith("fish"),
      fileSet: "changed",
      args: (files) => ["--check", ...files],
      eachFile: true,
      count: countNonZeroExits,
    },
  ],
  fixers: [tool("fish-indent", /\.fish$/, ["fish_indent", "-w"])],
};
