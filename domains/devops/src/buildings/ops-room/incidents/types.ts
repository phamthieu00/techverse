import { L, type LocalizedText } from '@techverse/i18n';
import type { OpsLab } from '../../../ops/lab';
import { hash } from '../../../ops/cluster/units';

export type Area = 'release' | 'config' | 'network' | 'capacity' | 'storage' | 'nodes' | 'platform';

export const AREAS: Record<Area, LocalizedText> = {
  release: L('Releases', 'Phát hành'),
  config: L('Configuration and secrets', 'Cấu hình và secret'),
  network: L('Network and entry', 'Mạng và lối vào'),
  capacity: L('Capacity and scaling', 'Tài nguyên và co giãn'),
  storage: L('Storage and data', 'Lưu trữ và dữ liệu'),
  nodes: L('Nodes', 'Node'),
  platform: L('Platform and control plane', 'Nền tảng và control plane'),
};

/** One thing that goes wrong in production, from the first symptom to what is learned from it. */
export interface Incident {
  id: string;
  area: Area;
  /** Said by whoever noticed it: only what can be seen from outside. */
  page: LocalizedText;
  /** What it could be. The first one is true; the pager shows them in another order. */
  causes: [LocalizedText, LocalizedText, LocalizedText, LocalizedText];
  /** Breaks it, and lets the cluster run on until the symptom shows. */
  inject(lab: OpsLab): void;
  /** The cause is gone and customers are served. */
  fixed(lab: OpsLab): boolean;
  /** Where to look, without saying what is there. */
  look: LocalizedText;
  /** What to do about it, without the command. */
  remedy: LocalizedText;
  /** One way to find the cause, and one way to repair it. */
  find: string[];
  fix: string[];
  /** Told when the page is closed. */
  lesson: LocalizedText;
}

/** The causes as the pager lists them, with the place of the true one. */
export function choices(incident: Incident): { texts: LocalizedText[]; answer: number } {
  const order = [...incident.causes.keys()].sort((a, b) => hash(`${incident.id}/${a}`) - hash(`${incident.id}/${b}`));
  return { texts: order.map((index) => incident.causes[index]), answer: order.indexOf(0) + 1 };
}
