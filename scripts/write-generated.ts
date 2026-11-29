// How every generator here lands its module: written, then formatted, so a regenerate is never a
// lint failure. JSON.stringify quotes every key and lays strings out its own way, which is not
// what this repository's formatter prints.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

export function writeGenerated(outFile: string, text: string): void {
  writeFileSync(outFile, text);
  const formatted = spawnSync("bunx", ["oxfmt", outFile], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (formatted.status !== 0) {
    console.error(`wrote ${outFile} but oxfmt could not format it`);
    process.exit(1);
  }
  console.log(`wrote ${outFile}`);
}
