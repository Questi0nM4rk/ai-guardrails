// The Go stack: a new Go module of the kinds `cli` and `library`, the offers a person may add, and
// the commands that finish it. Every module and tool comes from the Go proxy at its latest version
// when create runs, and go.mod and tools/go.mod pin what it resolved. Each file is written in the
// form gofumpt keeps, so a fresh project has no formatting finding.

import { addProfileRules, type WantedFile } from "../../init/files.ts";
import type { Command, Offer, Project, Stack } from "../../init/stacks.ts";
import { GO_KIT } from "./kit-data.ts";

/** The oldest Go whose toolchain builds every file create writes: the bench offer's b.Loop and the
 * `tool` lines of tools/go.mod need Go 1.24 (measured with go vet at go lines 1.21 to 1.26: 1.21 to
 * 1.23 fail on testing.(*B).Loop); the library's test imports slices (1.21), the kit uses any
 * (1.18). */
const OLDEST_GO_MINOR = 24;

/** A minimum Go version as go.mod names one, `1.N.P` without leading zeros, and no older than the
 * created files build with. */
function versionErrors(version: string): string[] {
  const minor = /^1\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)?.[1];
  if (minor === undefined) {
    return [
      `--go-version: '${version}' is no Go version; use 1.N.P without leading zeros, such as 1.26.0`,
    ];
  }
  return Number(minor) < OLDEST_GO_MINOR
    ? [
        `--go-version: the created files need Go 1.${OLDEST_GO_MINOR}.0 or later; '${version}' is older`,
      ]
    : [];
}

/** A major version element as Go reads one: `v2` and up, no leading zero. */
const MAJOR = /^v(?:[2-9]|[1-9]\d+)$/;

/** Version-like suffixes whose spelling Go rejects. */
const NOT_MAJOR = /^v(?:0\d*|1|[\d.]*\.[\d.]*)$/;

function validModuleElement(part: string): boolean {
  const name = part.split(".")[0] ?? "";
  return (
    /^[a-zA-Z0-9_~.+-]+$/.test(part) &&
    !part.endsWith(".") &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name) &&
    !/~\d+$/.test(name)
  );
}

function modulePathErrors(path: string): string[] {
  const parts = path.split("/");
  if (
    path === "go" ||
    path === "toolchain" ||
    path.startsWith("-") ||
    !parts.every(validModuleElement)
  ) {
    return ["--module: use a Go module path with valid, nonempty path elements"];
  }
  return versionSuffixErrors(path, parts);
}

function versionSuffixErrors(path: string, parts: readonly string[]): string[] {
  if (path.startsWith("gopkg.in/")) {
    return /\.v(?:0|[1-9]\d*)(?:-unstable)?$/.test(path)
      ? []
      : ["--module: gopkg.in paths need a .vN major version suffix"];
  }
  const last = parts.at(-1) ?? "";
  return parts.length > 1 && NOT_MAJOR.test(last)
    ? [
        `--module: Go refuses a module path ending in /${last}: use v2 or more without a leading zero or dots`,
      ]
    : [];
}
/** The binary's name, as `go install` gives it: the module path's last element, a major version
 * suffix such as `/v2` skipped. */
function binaryOf(module: string): string {
  const parts = module.split("/");
  const last = parts.at(-1) ?? module;
  return parts.length > 1 && MAJOR.test(last) ? (parts.at(-2) ?? last) : last;
}

/** The package name of the module's root: the binary's name, letters and digits only. */
function packageOf(module: string): string {
  const name = binaryOf(module)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/g, "");
  return /^[a-z]/.test(name) ? name : `pkg${name}`;
}

/** The modules an offer brings, imported by the file it writes, and the tools it installs. */
interface GoOffer extends Offer {
  /** modules imported by the library's test files */
  readonly testModules?: readonly string[];
  /** modules imported by the binary's own code under cmd/ */
  readonly modules?: readonly string[];
  /** tools run as `go tool -modfile=tools/go.mod <name>` */
  readonly tools?: readonly string[];
  readonly files: (p: GoProject) => WantedFile[];
  /** the commands that run it, for the README */
  readonly use: (p: GoProject) => string[];
}

interface GoProject extends Project {
  readonly pkg: string;
  readonly library: boolean;
  readonly cli: boolean;
}

const TOOL = "go tool -modfile=tools/go.mod";

const fuzzLibrary = (p: GoProject): string => `package ${p.pkg}

import (
	"strings"
	"testing"
)

// FuzzWords checks that no input makes Words lose a non-space byte.
func FuzzWords(f *testing.F) {
	f.Add("one two")
	f.Add(" \\t\\n")
	f.Fuzz(func(t *testing.T, s string) {
		joined := strings.Join(Words(s), "")
		if len(strings.Join(strings.Fields(s), "")) != len(joined) {
			t.Fatalf("Words(%q) lost bytes: %q", s, joined)
		}
	})
}
`;

const fuzzCli = (p: GoProject): string => `package main

import (
	"bytes"
	"encoding/json"
	"testing"

	"${p.module}/cmd/${p.name}/internal/kit"
)

// FuzzRun checks that every call ends in one of the six exits with one JSON envelope.
func FuzzRun(f *testing.F) {
	f.Add("doctor", "--json")
	f.Add("nope", "--x=")
	f.Fuzz(func(t *testing.T, verb, flag string) {
		var stdout, stderr bytes.Buffer
		exit := kit.Run("${p.name}", verbs(), []string{verb, flag, "--json"}, nil, &stdout, &stderr)
		if exit < 0 || exit > 5 {
			t.Fatalf("exit %d is none of the six", exit)
		}
		if !json.Valid(bytes.TrimSpace(stdout.Bytes())) {
			t.Fatalf("not one envelope: %q", stdout.String())
		}
	})
}
`;

const OFFERS: readonly GoOffer[] = [
  {
    id: "fuzz",
    label: "Fuzz target",
    reason: "a native Go fuzz target over the library's function, or over the binary's arguments",
    kinds: ["cli", "library"],
    recommended: true,
    files: (p) => [
      ...(p.library ? [{ path: "words_fuzz_test.go", content: fuzzLibrary(p) }] : []),
      ...(p.cli ? [{ path: `cmd/${p.name}/fuzz_test.go`, content: fuzzCli(p) }] : []),
    ],
    use: (p) => [
      ...(p.library ? ["go test -run '^$' -fuzz FuzzWords -fuzztime 30s ."] : []),
      ...(p.cli ? [`go test -run '^$' -fuzz FuzzRun -fuzztime 30s ./cmd/${p.name}`] : []),
    ],
  },
  {
    id: "go-cmp",
    label: "go-cmp",
    reason: "github.com/google/go-cmp: a readable diff of two values in a test",
    kinds: ["library"],
    recommended: true,
    testModules: ["github.com/google/go-cmp"],
    files: (p) => [
      {
        path: "words_cmp_test.go",
        content: `package ${p.pkg}

import (
	"testing"

	"github.com/google/go-cmp/cmp"
)

func TestWordsDiff(t *testing.T) {
	if diff := cmp.Diff([]string{"one", "two"}, Words(" one  two ")); diff != "" {
		t.Fatalf("Words (-want +got):\\n%s", diff)
	}
}
`,
      },
    ],
    use: () => [],
  },
  {
    id: "testify",
    label: "testify",
    reason: "github.com/stretchr/testify: require and assert helpers in a test",
    kinds: ["library"],
    recommended: false,
    testModules: ["github.com/stretchr/testify"],
    files: (p) => [
      {
        path: "words_require_test.go",
        content: `package ${p.pkg}

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWordsRequire(t *testing.T) {
	require.Equal(t, []string{"one", "two"}, Words("one two"))
}
`,
      },
    ],
    use: () => [],
  },
  {
    id: "rapid",
    label: "rapid",
    reason: "pgregory.net/rapid: property tests over generated inputs",
    kinds: ["library"],
    recommended: false,
    testModules: ["pgregory.net/rapid"],
    files: (p) => [
      {
        path: "words_property_test.go",
        content: `package ${p.pkg}

import (
	"strings"
	"testing"

	"pgregory.net/rapid"
)

func TestWordsHoldNoSpace(t *testing.T) {
	rapid.Check(t, func(t *rapid.T) {
		for _, word := range Words(rapid.String().Draw(t, "s")) {
			if strings.ContainsAny(word, " \\t\\n") {
				t.Fatalf("word %q holds a space", word)
			}
		}
	})
}
`,
      },
    ],
    use: () => [],
  },
  {
    id: "bench",
    label: "Benchmark and benchstat",
    reason: "a benchmark, and golang.org/x/perf's benchstat to compare two runs",
    kinds: ["library"],
    recommended: false,
    tools: ["golang.org/x/perf/cmd/benchstat"],
    files: (p) => [
      {
        path: "words_bench_test.go",
        content: `package ${p.pkg}

import "testing"

func BenchmarkWords(b *testing.B) {
	for b.Loop() {
		Words("one two three four")
	}
}
`,
      },
    ],
    use: () => [
      "go test -run '^$' -bench . -count 10 . > old.txt   # before the change",
      "go test -run '^$' -bench . -count 10 . > new.txt   # after it",
      `${TOOL} benchstat old.txt new.txt`,
    ],
  },
  {
    id: "gremlins",
    label: "gremlins (mutation testing)",
    reason: "github.com/go-gremlins/gremlins: v0.5.1 from 2024, measured working on Go 1.27",
    kinds: ["cli", "library"],
    recommended: false,
    tools: ["github.com/go-gremlins/gremlins/cmd/gremlins"],
    files: () => [],
    use: () => [`${TOOL} gremlins unleash`],
  },
  {
    id: "apidiff",
    label: "apidiff",
    reason: "golang.org/x/exp's apidiff: what changed in the exported API since the last tag",
    kinds: ["library"],
    recommended: true,
    tools: ["golang.org/x/exp/cmd/apidiff"],
    files: () => [],
    use: (p) => [
      "# the exported API against the last tag; before the first tag there is no API to keep",
      'base="$(git describe --tags --abbrev=0)" && tmp="$(mktemp -d)"',
      'git worktree add "$tmp/base" "$base"',
      `(cd "$tmp/base" && ${TOOL} apidiff -m -w "$tmp/api" ${p.module})`,
      `${TOOL} apidiff -m -incompatible "$tmp/api" ${p.module}`,
      'git worktree remove "$tmp/base" && rm -r "$tmp"',
    ],
  },
  {
    id: "imports",
    label: "Import rules",
    reason:
      "depguard: the library's code imports the standard library and the module itself only, its tests also the test modules; a new dependency is a decision",
    kinds: ["library"],
    recommended: false,
    files: () => [],
    use: () => [],
  },
  {
    id: "pure",
    label: "Pure library",
    reason:
      "the library's code may not import os, os/exec, net, syscall, unsafe, plugin or math/rand: it reads, runs and opens nothing",
    kinds: ["library"],
    recommended: false,
    files: () => [],
    use: () => [],
  },
  {
    id: "bubbletea",
    label: "Bubble Tea",
    reason:
      "charm.land/bubbletea/v2: a terminal UI for the binary, one model that a test drives without a terminal",
    kinds: ["cli"],
    recommended: false,
    modules: ["charm.land/bubbletea/v2"],
    files: (p) => [
      {
        path: `cmd/${p.name}/tui.go`,
        content: `package main

import (
	"strconv"

	tea "charm.land/bubbletea/v2"
)

// counter is a Bubble Tea model: up and down change the count, q quits.
// Run it with tea.NewProgram(counter{}).Run() from a verb of your own.
type counter struct{ count int }

func (c counter) Init() tea.Cmd { return nil }

func (c counter) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	key, isKey := msg.(tea.KeyPressMsg)
	if !isKey {
		return c, nil
	}
	switch key.String() {
	case "up":
		c.count++
	case "down":
		c.count--
	case "q", "ctrl+c":
		return c, tea.Quit
	}
	return c, nil
}

func (c counter) View() tea.View {
	return tea.NewView("count: " + strconv.Itoa(c.count) + " (up, down, q)\\n")
}
`,
      },
      {
        path: `cmd/${p.name}/tui_test.go`,
        content: `package main

import (
	"testing"

	tea "charm.land/bubbletea/v2"
)

func TestCounterCountsAKeyPress(t *testing.T) {
	var model tea.Model = counter{}
	model, _ = model.Update(tea.KeyPressMsg{Code: tea.KeyUp})
	if got := model.View().Content; got != "count: 1 (up, down, q)\\n" {
		t.Fatalf("after up the view is %q", got)
	}
}
`,
      },
    ],
    use: () => [],
  },
  {
    id: "goreleaser",
    label: "GoReleaser",
    reason: "a .goreleaser.yaml for one static binary; the version comes from the build info",
    kinds: ["cli"],
    recommended: false,
    files: (p) => [
      {
        path: ".goreleaser.yaml",
        content: `version: 2
builds:
  - main: ./cmd/${p.name}
    binary: ${p.name}
    env:
      - CGO_ENABLED=0
    goos: [linux, darwin]
    goarch: [amd64, arm64]
`,
      },
    ],
    use: () => [
      "goreleaser release --snapshot --clean   # install: https://goreleaser.com/install/",
    ],
  },
];

/** The standard-library packages a pure library's code may not import; `net$` is net itself, so
 * net/url and net/netip stay allowed. */
const IMPURE = ["os", "os/exec", "net$", "net/http", "syscall", "unsafe", "plugin", "math/rand"];

/** The message of a pure library's own forbidigo patterns: golangci-lint prints it in the finding,
 * so an exclusion can lift these and nothing else. */
const PURE_ONLY = "(qsm-stack pure)";

/** What a pure library's code may not call: the clock and a panic, lifted outside its code. The
 * profile's own forbidigo rules, such as strict's print rule, join this list when init merges the
 * two. */
const IMPURE_CALLS = [
  { pattern: "^time\\.(Now|Since|Until)$", msg: `a pure library reads no clock ${PURE_ONLY}` },
  { pattern: "^panic$", msg: `a pure library returns an error, it does not panic ${PURE_ONLY}` },
];

function chosen(p: GoProject): GoOffer[] {
  return OFFERS.filter(
    (offer) => p.offers.includes(offer.id) && offer.kinds.some((kind) => p.kinds.includes(kind)),
  );
}

/** The rules of the chosen rule offers, or null when none is chosen: a kind writes no rule.
 * `imports`: the library's code imports the standard library and the module itself, its tests also
 * the chosen test modules. `pure` prevents impure imports and calls in the library code. */
function golangci(p: GoProject): Record<string, unknown> | null {
  const imports = p.library && p.offers.includes("imports");
  const pure = p.library && p.offers.includes("pure");
  if (!imports && !pure) {
    return null;
  }
  const testModules = chosen(p).flatMap((offer) => offer.testModules ?? []);
  const deny = IMPURE.map((pkg) => ({ pkg, desc: "the library reads, runs and opens nothing" }));
  const library = {
    // without `imports` a pure library only denies: everything else stays allowed
    "list-mode": imports ? "strict" : "lax",
    files: ["$all", "!$test", "!**/cmd/**"],
    ...(imports ? { allow: ["$gostd", ...allowed([p.module])] } : {}),
    ...(pure ? { deny } : {}),
  };
  const libraryTests = {
    "list-mode": "strict",
    files: ["$test", "!**/cmd/**"],
    allow: ["$gostd", ...allowed([p.module]), ...testModules],
  };
  return {
    linters: {
      enable: ["depguard", ...(pure ? ["forbidigo"] : [])],
      settings: {
        depguard: {
          rules: { library, ...(imports ? { "library-tests": libraryTests } : {}) },
        },
        // with types, an alias such as clock.Now is still time.Now
        ...(pure
          ? {
              forbidigo: {
                "analyze-types": true,
                forbid: IMPURE_CALLS,
              },
            }
          : {}),
      },
      ...(pure
        ? {
            exclusions: {
              // only the library's own patterns are lifted outside its code: a profile's forbidigo
              // rules keep holding in cmd/ and in tests
              rules: [
                { path: "(^|/)cmd/", linters: ["forbidigo"], text: "\\(qsm-stack pure\\)" },
                { path: "_test\\.go$", linters: ["forbidigo"], text: "\\(qsm-stack pure\\)" },
              ],
            },
          }
        : {}),
    },
  };
}

const MANIFEST = (p: GoProject): string => `{
  "name": "${p.name}",
  "qsm": {
    "bin": { "${p.name}": "cmd/${p.name}" },
    "build": { "run": "go build -o dist/${p.name} ./cmd/${p.name}", "out": "dist/${p.name}" },
    "commands": {
      "${p.name} doctor": {
        "description": "Report which tools this one needs are present, with how to install each missing one (exit 4 = missing)"
      }
    }
  }
}
`;

const MAIN = (
  p: GoProject,
): string => `// Command ${p.name} is one binary whose verbs qsm.json declares.
package main

import (
	"os"

	"${p.module}/cmd/${p.name}/internal/kit"
)

func main() {
	os.Exit(kit.Run("${p.name}", verbs(), os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

// verbs are the verbs qsm.json declares, each with its flags and what it runs.
func verbs() []kit.Verb {
	return []kit.Verb{
		{
			Name:    "doctor",
			Summary: "Report which tools this one needs are present, with how to install each missing one (exit 4 = missing)",
			Run:     doctor,
		},
	}
}

// doctor names each tool ${p.name} needs that is not on PATH.
func doctor(kit.Call) (kit.Result, error) {
	return kit.Doctor("${p.name}", []kit.Tool{}), nil
}
`;

const MAIN_TEST = (p: GoProject): string => `package main

import (
	"bytes"
	"encoding/json"
	"testing"

	"${p.module}/cmd/${p.name}/internal/kit"
)

type envelope struct {
	Code string \`json:"code"\`
	Exit int    \`json:"exit"\`
}

// run calls the binary's verbs as a shell does, and reads its one envelope.
func run(t *testing.T, argv ...string) envelope {
	t.Helper()
	var stdout, stderr bytes.Buffer
	exit := kit.Run("${p.name}", verbs(), append(argv, "--json"), nil, &stdout, &stderr)
	var got envelope
	if err := json.Unmarshal(stdout.Bytes(), &got); err != nil {
		t.Fatalf("not one envelope: %q: %v", stdout.String(), err)
	}
	if got.Exit != exit {
		t.Fatalf("the envelope says exit %d and Run returned %d", got.Exit, exit)
	}
	return got
}

func TestDoctorAnswersOK(t *testing.T) {
	if got := run(t, "doctor"); got.Code != "ok" {
		t.Fatalf("doctor: %+v", got)
	}
}

func TestUndeclaredVerbIsUsage(t *testing.T) {
	if got := run(t, "nope"); got.Code != "usage" || got.Exit != 2 {
		t.Fatalf("nope: %+v", got)
	}
}
`;

const LIBRARY = (p: GoProject): string => `// Package ${p.pkg} is the library of ${p.module}.
package ${p.pkg}

import "strings"

// Words returns the fields of s, split at white space. It is the example the first tests use;
// replace it with the library's first real function.
func Words(s string) []string {
	return strings.Fields(s)
}
`;

const LIBRARY_TEST = (p: GoProject): string => `package ${p.pkg}

import (
	"slices"
	"testing"
)

func TestWords(t *testing.T) {
	if got := Words(" one  two "); !slices.Equal(got, []string{"one", "two"}) {
		t.Fatalf("Words: %q", got)
	}
}
`;

function readme(p: GoProject): string {
  const use = chosen(p).flatMap((offer) => offer.use(p));
  const build = p.cli ? [`go build -o dist/${p.name} ./cmd/${p.name}`] : [];
  const lines = [...build, "go test ./...", ...use];
  return `# ${p.name}

## Why it exists

Write this first, in at most five sentences: why ${p.name} exists, what it refuses to be, and when
it would have no reason to exist.

## Develop

\`\`\`bash
${lines.join("\n")}
\`\`\`

The commit hook runs golangci-lint, the build and the module check; the push hook adds the tests
and govulncheck. \`qsm-stack check --at pre-push\` runs what a push runs.
`;
}

function goProject(project: Project): GoProject {
  return {
    ...project,
    name: binaryOf(project.module),
    pkg: packageOf(project.module),
    library: project.kinds.includes("library"),
    cli: project.kinds.includes("cli"),
  };
}

function files(project: Project, checks: readonly WantedFile[]): WantedFile[] {
  const p = goProject(project);
  const rules = golangci(p);
  const kit = Object.entries(GO_KIT).map(([file, content]) => ({
    path: `cmd/${p.name}/internal/kit/${file}`,
    content,
  }));
  return [
    { path: ".gitignore", content: "/dist/\n/go.work\n/go.work.sum\n" },
    { path: ".gitattributes", content: "testdata/** -text\n" },
    { path: "README.md", content: readme(p) },
    ...(p.cli
      ? [
          { path: "qsm.json", content: MANIFEST(p) },
          { path: `cmd/${p.name}/main.go`, content: MAIN(p) },
          { path: `cmd/${p.name}/main_test.go`, content: MAIN_TEST(p) },
          ...kit,
        ]
      : []),
    ...(p.library
      ? [
          { path: "words.go", content: LIBRARY(p) },
          { path: "words_test.go", content: LIBRARY_TEST(p) },
        ]
      : []),
    ...chosen(p).flatMap((offer) => offer.files(p)),

    ...checks.map((file) =>
      file.path === ".golangci.json" && rules !== null
        ? { ...file, content: addProfileRules(file.content, rules) }
        : file,
    ),
  ];
}

const LOCAL = { GOTOOLCHAIN: "local" };

/** Each module at the latest version the proxy has; go.mod pins what it resolved. */
const latest = (modules: readonly string[]): string[] => modules.map((one) => `${one}@latest`);

function setup(project: Project): Command[] {
  const p = goProject(project);
  const offers = chosen(p);
  const tools = latest(offers.flatMap((offer) => offer.tools ?? []));
  const modules = latest(
    offers.flatMap((offer) => [...(offer.modules ?? []), ...(offer.testModules ?? [])]),
  );
  return [
    { argv: ["go", "mod", "init", p.module], cwd: ".", env: LOCAL },
    { argv: ["go", "mod", "edit", `-go=${p.version}`], cwd: ".", env: LOCAL },
    ...(tools.length > 0
      ? [
          {
            argv: ["go", "mod", "init", `${p.module}/tools`],
            cwd: "tools",
            env: LOCAL,
          },
          ...tools.map((tool) => ({
            argv: ["go", "get", "-tool", "-modfile=tools/go.mod", tool],
            cwd: ".",
            env: LOCAL,
          })),
        ]
      : []),
    // go@<version> holds the minimum the person chose: a module that needs a newer Go fails here
    ...modules.map((module) => ({
      argv: ["go", "get", `go@${p.version}`, module],
      cwd: ".",
      env: LOCAL,
    })),
    { argv: ["go", "mod", "tidy"], cwd: ".", env: LOCAL },
  ];
}

export const GO_STACK: Stack = {
  label: "Go",
  kinds: [
    {
      id: "cli",
      label: "A CLI",
      reason: "one binary under cmd/ that keeps the contracts: qsm.json, the Go kit, a test",
    },
    {
      id: "library",
      label: "A library",
      reason: "a package at the module root",
    },
  ],
  recommendedKinds: ["cli"],
  offers: OFFERS,
  asksModule: true,
  asksVersion: true,
  files,
  setup,
  offerCommands: (project) => {
    const p = goProject(project);
    return chosen(p).flatMap((offer) => offer.use(p));
  },
  refuse: (project) => {
    const pkg = packageOf(project.module);
    const bin = binaryOf(project.module);
    return [
      ...modulePathErrors(project.module),
      ...versionErrors(project.version),
      ...(project.kinds.includes("library") && (GO_KEYWORDS.has(pkg) || pkg === "main")
        ? [
            `--module: its last word gives the package name '${pkg}', ${pkg === "main" ? "the package of a command" : "a Go keyword"}; choose another path`,
          ]
        : []),
      // go build ./... skips these directories, a package under vendor/ cannot import the kit, and
      // go install names a cmd/v2 binary `cmd`
      ...(project.kinds.includes("cli") &&
      (/^([_.]|(testdata|vendor)$)/.test(bin) || MAJOR.test(bin))
        ? [
            `--module: its last word gives the command cmd/${bin}, which go build ./... skips, cannot build or go install names otherwise; choose another path`,
          ]
        : []),
    ];
  },
};

/** Each module and its packages, never another module whose path starts the same way. A module
 * nested in another is left out: the parent's prefix covers it, and with both, depguard missed
 * the parent's match for the parent's own packages (golangci-lint 2.15.0). */
function allowed(paths: readonly string[]): string[] {
  return paths.flatMap((one) =>
    paths.some((other) => one.startsWith(`${other}/`)) ? [] : [`${one}$`, `${one}/`],
  );
}

const GO_KEYWORDS = new Set([
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "type",
  "var",
]);
