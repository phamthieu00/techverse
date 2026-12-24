import type { LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel } from '@techverse/lab-engine';

/** A state panel that shows code, headers or terminal output: one numbered row per line. Only a comment in it is ever translated. */
export function linesPanel(id: string, nodeId: string, title: LocalizedText, lines: readonly Label[]): StatePanel {
  return { id, nodeId, title, rows: lines.map((line, index) => ({ label: String(index + 1), value: line })) };
}
