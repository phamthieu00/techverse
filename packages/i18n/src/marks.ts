/**
 * Content supports exactly two inline marks: `code` and **strong**. `RichText`
 * in the UI package renders them; this file is what everything else needs.
 */
export const INLINE_MARK = /(`[^`]+`|\*\*[^*]+\*\*)/g;

/** The same words without the marks, for places that cannot hold markup: labels, options, SVG text. */
export function plainText(text: string): string {
  return text.replace(INLINE_MARK, (part) => (part.startsWith('`') ? part.slice(1, -1) : plainText(part.slice(2, -2))));
}

/** True when a text would show a literal backtick or asterisks if it were printed as it is. */
export function hasInlineMarks(text: string): boolean {
  return text.includes('`') || plainText(text) !== text;
}
