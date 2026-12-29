import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";

export type CodeFormatterFn = (
  code: string,
  language?: string | null,
) => Promise<string> | string;

const JSON_TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

/**
 * Formats a JSON string with 2-space indentation. Only whitespace changes, so long numbers,
 * duplicate keys and escape sequences survive. Invalid JSON is returned as it is.
 */
export const formatJson = (code: string): string => {
  try {
    JSON.parse(code);
  } catch {
    return code;
  }

  const tokens = code.match(JSON_TOKENS) ?? [];
  let depth = 0;
  let result = "";
  const newLine = () => `\n${"  ".repeat(depth)}`;

  tokens.forEach((token, index) => {
    if (token === "{" || token === "[") {
      depth++;
      const isEmpty = /[}\]]/.test(tokens[index + 1]?.[0] ?? "");
      result += isEmpty ? token : token + newLine();
    } else if (token === "}" || token === "]") {
      depth--;
      const isEmpty = /[{[]/.test(tokens[index - 1]?.[0] ?? "");
      result += isEmpty ? token : newLine() + token;
    } else if (token === ",") {
      result += token + newLine();
    } else {
      result += token === ":" ? ": " : token;
    }
  });

  return result;
};

/**
 * Formats JavaScript / TypeScript code with structured indentation.
 * @deprecated Works line by line and changes template literals. Pass a real formatter, such as
 * Prettier, to the `formatCode` option of `CodeBlock` instead.
 */
export const formatJavaScript = (code: string): string => {
  const lines = code.split("\n");
  let indentLevel = 0;
  const indentSize = 2;
  const result: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      result.push("");
      continue;
    }

    // Decrement indent for closing brackets
    const closingMatch = trimmed.match(/^[}\])]/);
    if (closingMatch && indentLevel > 0) {
      indentLevel--;
    }

    const currentIndent = " ".repeat(indentLevel * indentSize);
    result.push(`${currentIndent}${trimmed}`);

    // Increment indent for opening brackets at end of line (excluding inline blocks)
    const openBrackets = (trimmed.match(/[{[(]/g) || []).length;
    const closeBrackets = (trimmed.match(/[}\])]/g) || []).length;
    const netIndent = openBrackets - closeBrackets;

    if (netIndent > 0 && !closingMatch) {
      indentLevel += netIndent;
    } else if (netIndent > 0 && closingMatch) {
      indentLevel += netIndent;
    }
  }

  return result.join("\n");
};

/**
 * Formats HTML / XML markup with tag indentation.
 * @deprecated Changes whitespace inside `<pre>` and inline text. Use the `formatCode` option instead.
 */
export const formatHtml = (code: string): string => {
  const tokens = code.replace(/>\s*</g, ">\n<").split("\n");
  let indentLevel = 0;
  const indentSize = 2;
  const result: string[] = [];
  const voidTags = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ]);

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    const isClosing = /^<\//.test(trimmed);
    const isSelfClosing = /\/>$/.test(trimmed);
    const tagMatch = trimmed.match(/^<([a-zA-Z0-9-]+)/);
    const tagName = tagMatch?.[1] ? tagMatch[1].toLowerCase() : "";
    const isVoid = voidTags.has(tagName);

    if (isClosing && indentLevel > 0) {
      indentLevel--;
    }

    const currentIndent = " ".repeat(indentLevel * indentSize);
    result.push(`${currentIndent}${trimmed}`);

    if (!isClosing && !isSelfClosing && !isVoid && /^<[a-zA-Z0-9-]/.test(trimmed)) {
      indentLevel++;
    }
  }

  return result.join("\n");
};

/**
 * Formats CSS / SCSS rules with indentation.
 * @deprecated Breaks values that contain `;` or braces, such as data URLs. Use the `formatCode` option instead.
 */
export const formatCss = (code: string): string => {
  const lines = code
    .replace(/\{/g, " {\n")
    .replace(/\}/g, "\n}\n")
    .replace(/;/g, ";\n")
    .split("\n");

  let indentLevel = 0;
  const indentSize = 2;
  const result: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed === "}" && indentLevel > 0) {
      indentLevel--;
    }

    const currentIndent = " ".repeat(indentLevel * indentSize);
    result.push(`${currentIndent}${trimmed}`);

    if (trimmed.endsWith("{")) {
      indentLevel++;
    }
  }

  return result.join("\n");
};

/**
 * Formats SQL queries with uppercase keywords and clause indentation.
 * @deprecated Also changes text inside string literals. Use the `formatCode` option instead.
 */
export const formatSql = (code: string): string => {
  const sqlKeywords = [
    "SELECT",
    "FROM",
    "WHERE",
    "JOIN",
    "LEFT JOIN",
    "RIGHT JOIN",
    "INNER JOIN",
    "OUTER JOIN",
    "ON",
    "GROUP BY",
    "HAVING",
    "ORDER BY",
    "LIMIT",
    "OFFSET",
    "INSERT INTO",
    "VALUES",
    "UPDATE",
    "SET",
    "DELETE FROM",
    "CREATE TABLE",
    "ALTER TABLE",
    "DROP TABLE",
  ];

  let formatted = code;

  // Capitalize common SQL keywords
  for (const kw of sqlKeywords) {
    const regex = new RegExp(`\\b${kw}\\b`, "gi");
    formatted = formatted.replace(regex, kw);
  }

  return formatted;
};

const isJson = (language?: string | null) => language?.toLowerCase().trim() === "json";

/**
 * The built-in formatter. It covers JSON, and returns every other language unchanged because
 * formatting code safely needs a real parser.
 */
export const defaultFormatCode: CodeFormatterFn = (code, language) => (isJson(language) ? formatJson(code) : code);

/** Whether a "Format" control can do anything for this language. */
export const canFormatCode = (formatter: CodeFormatterFn | undefined, language?: string | null) =>
  Boolean(formatter && formatter !== defaultFormatCode) || isJson(language);

/**
 * Formats a code block in place, as one undo step. Resolves with `false` when nothing changed,
 * including when the code was edited while an async formatter was running.
 */
export const formatCodeBlock = async ({
  editor,
  node,
  getPos,
  formatter = defaultFormatCode,
}: {
  editor: Editor;
  node: Node;
  getPos: () => number | undefined;
  formatter?: CodeFormatterFn;
}): Promise<boolean> => {
  const code = node.textContent;
  const formatted = await formatter(code, node.attrs.language);
  if (!formatted || formatted === code || editor.isDestroyed) return false;

  const pos = getPos();
  if (pos === undefined || editor.state.doc.nodeAt(pos)?.textContent !== code) return false;

  // A text node, not parsed content: code such as `<div>` must never be read as HTML.
  const { schema, tr } = editor.state;
  editor.view.dispatch(closeHistory(tr.replaceWith(pos + 1, pos + 1 + code.length, schema.text(formatted))));
  return true;
};
