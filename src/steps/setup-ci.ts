import { join } from "node:path";
import type { FileManager } from "@/infra/file-manager";
import type { StepResult } from "@/models/step-result";
import { error, ok } from "@/models/step-result";

const PACKAGE = "@questi0nm4rk/ai-guardrails";

function buildCiWorkflow(languages: ReadonlySet<string>): string {
  const hasTs = languages.has("typescript");
  const hasPython = languages.has("python");

  const steps: string[] = [];
  steps.push(
    "      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4"
  );

  // Bun is always needed for universal tools (markdownlint-cli2 via bunx)
  steps.push(
    "      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2"
  );
  if (hasPython) {
    steps.push(
      "      - uses: actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065 # v5"
    );
    steps.push("        with:");
    steps.push('          python-version: "3.12"');
  }

  // Install dependencies
  if (hasTs) {
    steps.push("      - name: Install JS dependencies");
    steps.push("        run: bun install --frozen-lockfile");
    steps.push("        if: hashFiles('bun.lock', 'bun.lockb') != ''");
  }

  // pip installs: Python tools + codespell (always needed)
  const pipPackages: string[] = ["codespell"];
  if (hasPython) pipPackages.unshift("ruff", "pyright");
  const pipStepName = hasPython ? "Install Python tools" : "Install codespell";
  steps.push(`      - name: ${pipStepName}`);
  steps.push(`        run: pip install ${pipPackages.join(" ")}`);

  // Language-specific checks
  if (hasTs) {
    steps.push("      - name: Lint (biome)");
    steps.push("        run: bunx biome check .");
    steps.push("      - name: Typecheck (tsc)");
    steps.push("        run: bunx tsc --noEmit");
  }
  if (hasPython) {
    steps.push("      - name: Lint (ruff)");
    steps.push("        run: ruff check .");
    steps.push("      - name: Typecheck (pyright)");
    steps.push("        run: pyright");
  }

  // Universal checks (always)
  steps.push("      - name: Spell check");
  steps.push('        run: codespell --skip="*.lock,node_modules,dist" .');
  steps.push("      - name: Markdown lint");
  steps.push('        run: bunx markdownlint-cli2 "**/*.md" "#node_modules"');
  steps.push("      - name: Secret scan");
  steps.push(
    "        uses: gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7 # v2"
  );
  steps.push("        env:");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions expression syntax, not JS template
  steps.push("          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");

  // The tool itself: suppression-comment scan and generated-config drift
  steps.push("      - name: ai-guardrails check");
  steps.push(`        run: bunx ${PACKAGE} check`);
  steps.push("      - name: ai-guardrails generated configs");
  steps.push(`        run: bunx ${PACKAGE} generate --check`);

  return `name: AI Guardrails Check
on:
  push:
    branches: ["**"]
  pull_request:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
${steps.join("\n")}
`;
}

export async function setupCiStep(
  projectDir: string,
  fileManager: FileManager,
  languages: ReadonlySet<string>
): Promise<StepResult> {
  try {
    const workflowDir = join(projectDir, ".github", "workflows");
    await fileManager.mkdir(workflowDir, { parents: true });

    const dest = join(workflowDir, "ai-guardrails.yml");
    await fileManager.writeText(dest, buildCiWorkflow(languages));

    return ok("CI workflow written to .github/workflows/ai-guardrails.yml");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return error(`CI setup failed: ${message}`);
  }
}
