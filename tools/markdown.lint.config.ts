import markdown from "@eslint/markdown";
import type { Rule } from "eslint";

const LIMIT = 2000;
const PROVENANCE = /^\[(?:source|added):.*\]$/;

type Node = { type: string; value?: string; children?: Node[] };

function countChars(text: string): number {
  const prose = text
    .replace(/https?:\/\/[^\s)>\]\u0080-\uffff]+/g, "")
    .replace(/\s/g, "");
  const halfWidth = prose.match(/[!-\u024f\uff61-\uff9f]/g)?.length ?? 0;
  return [...prose].length - halfWidth / 2;
}

function textOf({ type, value, children = [] }: Node): string {
  if (type === "text" || type === "inlineCode") return value ?? "";
  if (type === "break") return "\n";
  return children.map(textOf).join("");
}

const maxChars: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    messages: {
      over: "{{count}}字（上限 {{limit}}）。重複・自明な説明・他のページにある内容を削り、link で指す。",
    },
    schema: [],
  },
  create(context) {
    let total = 0;
    const add = (node: Node) => {
      const lines = textOf(node).split("\n");
      total += countChars(
        lines.filter((line) => !PROVENANCE.test(line)).join("\n"),
      );
    };
    return {
      paragraph: add,
      heading: add,
      tableCell: add,
      "root:exit"() {
        const count = Math.ceil(total);
        if (count > LIMIT) {
          context.report({
            loc: { line: 1, column: 1 },
            messageId: "over",
            data: { count: `${count}`, limit: `${LIMIT}` },
          });
        }
      },
    };
  },
};

export default [
  {
    files: ["**/*.md"],
    plugins: { markdown, local: { rules: { "max-chars": maxChars } } },
    language: "markdown/gfm",
    languageOptions: { frontmatter: "yaml" },
    rules: { "local/max-chars": "error" },
  },
];
