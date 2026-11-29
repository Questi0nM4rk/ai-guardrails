// The TUI kit as a tool uses it: scripted keys in, the answer and the frames out.
import { expect, test } from "bun:test";
import { askScripted, askText, keysOf, type TuiQuestion, withScriptedKeys } from "./tui.ts";

const QUESTION: TuiQuestion = {
  id: "profile",
  kind: "one",
  prompt: "Which profile of rules?",
  options: [
    { id: "general", label: "general", reason: "the rules every project keeps" },
    { id: "strict", label: "strict", reason: "general, plus checked indexing" },
  ],
  recommended: ["strict"],
};

test("a question frame shows every option, marks the recommended one with a gap, and the keys", async () => {
  const frames: string[] = [];

  const answer = await askScripted(QUESTION, keysOf("k\r"), (plain) => {
    frames.push(plain);
  });

  expect(answer).toEqual(["general"]);
  expect(frames[0]).toBe(
    [
      "Which profile of rules?",
      "",
      "  general",
      "  the rules every project keeps",
      "› strict  recommended",
      "  general, plus checked indexing",
      "",
      "↑/↓ or j/k move   space tick   enter confirm   esc or q cancel   ? help",
    ].join("\n"),
  );
  expect(frames.at(-1)).toBe("✓ Which profile of rules?  general");
});

test("q cancels a list", async () => {
  const answer = await askScripted(QUESTION, keysOf("q"), () => {});

  expect(answer).toBeNull();
});

test("q is a letter where text is typed", async () => {
  const typed = await withScriptedKeys(keysOf("query?\r"), (io) => askText("Search for", io));

  expect(typed).toBe("query?");
});
