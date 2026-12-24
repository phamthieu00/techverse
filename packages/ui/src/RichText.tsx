import { INLINE_MARK } from '@techverse/i18n';

/**
 * Lesson text supports exactly two inline marks: `code` and **strong**.
 * Everything else is rendered as plain text, so content can never inject markup.
 * Where markup cannot go (labels, options, SVG), use `plainText` instead.
 */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(INLINE_MARK).map((part, index) => {
        if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
          return (
            <code key={index} className="rounded-md border border-line bg-night-950/70 box-decoration-clone px-1.5 py-0.5 font-mono text-[0.86em] text-mint">
              {part.slice(1, -1)}
            </code>
          );
        }
        if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
          return (
            <strong key={index} className="font-semibold text-ink">
              {/* Strong text may hold code: **`Retry-After`**. */}
              <RichText text={part.slice(2, -2)} />
            </strong>
          );
        }
        return part;
      })}
    </>
  );
}
