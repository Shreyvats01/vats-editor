const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

/**
 * Indents JSON by two spaces. Only whitespace changes, so long numbers, duplicate keys and escape
 * sequences survive. Invalid JSON is returned as it is.
 */
export const formatJson = (code: string): string => {
  try {
    JSON.parse(code);
  } catch {
    return code;
  }
  const tokens = code.match(TOKENS) ?? [];
  let depth = 0;
  const line = () => `\n${"  ".repeat(depth)}`;
  return tokens
    .map((token, index) => {
      if (token === "{" || token === "[") {
        depth++;
        return /[}\]]/.test(tokens[index + 1]?.[0] ?? "") ? token : token + line();
      }
      if (token === "}" || token === "]") {
        depth--;
        return /[{[]/.test(tokens[index - 1]?.[0] ?? "") ? token : line() + token;
      }
      if (token === ",") return token + line();
      return token === ":" ? ": " : token;
    })
    .join("");
};
