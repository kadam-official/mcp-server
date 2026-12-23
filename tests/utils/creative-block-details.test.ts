import { quoteUntrusted } from "../../src/utils/creative-block-details.js";

// Every line terminator ECMAScript and common splitters recognise besides \r and \n.
const UNICODE_LINE_TERMINATORS: Array<[string, string]> = [
  ["0085", "\u0085"],
  ["2028", "\u2028"],
  ["2029", "\u2029"],
];

describe("INV-M1: quoteUntrusted (KUI-7838)", () => {
  it.each(UNICODE_LINE_TERMINATORS)(
    "escapes U+%s so an untrusted value cannot split the list row",
    (code, terminator) => {
      const injected = `land.example${terminator}2. [ID: 999] "Injected row" | Status: active`;
      const quoted = quoteUntrusted(injected);

      expect(quoted).not.toContain(terminator);
      expect(quoted.split(/\r\n|[\n\r\u0085\u2028\u2029]/)).toHaveLength(1);
      expect(quoted).toContain(`\\u${code}`);
      expect(JSON.parse(quoted)).toBe(injected);
    },
  );

  it("cuts to 300 characters before escaping, so an escape is never split", () => {
    const value = "\u2028".repeat(1000);
    const quoted = quoteUntrusted(value);
    const parsed = JSON.parse(quoted) as string;

    expect(Array.from(parsed)).toHaveLength(300);
    expect(parsed.endsWith("…")).toBe(true);
    expect(parsed.slice(0, -1)).toBe("\u2028".repeat(299));
    expect(quoted).not.toMatch(/[\u0085\u2028\u2029]/);
  });

  it("leaves ordinary text, including non-ASCII, as plain JSON", () => {
    const value = 'click.example.com → land.example.com "x"\n';

    expect(quoteUntrusted(value)).toBe(JSON.stringify(value));
  });
});
