import type { PacketTone, StepStatus, TraceStep } from '@techverse/lab-engine';

/** One colour per protocol family, used for packets, timeline dots and ladder arrows. */
export const PACKET_TONE: Record<PacketTone, string> = {
  tcp: '#4fd1ff',
  udp: '#c4a1ff',
  dns: '#ffd166',
  tls: '#7df9c9',
  http: '#ff9a8a',
  arp: '#b9c8ff',
  icmp: '#ff8fd0',
  data: '#8ef0ff',
  control: '#ffc857',
};

export const STATUS_COLOR: Record<StepStatus, string> = {
  delivered: '#4fd1ff',
  dropped: '#ff6b6b',
  info: '#b9c0ee',
  success: '#3ddc97',
  error: '#ff6b6b',
};

/** The colour that best describes a step: failures win, then the packet's protocol. */
export function stepColor(step: TraceStep): string {
  if (step.status === 'dropped' || step.status === 'error') return STATUS_COLOR[step.status];
  if (step.status === 'success') return STATUS_COLOR.success;
  return step.packet ? PACKET_TONE[step.packet.tone] : STATUS_COLOR[step.status];
}

/** Simulated time, as a capture tool would print it; scenarios that span hours or days switch to larger units. */
export function formatSimTime(ms: number): string {
  const total = Math.round(ms / 1000);
  const pair = (big: number, bigUnit: string, small: number, smallUnit: string) =>
    small === 0 ? `${big}${bigUnit}` : `${big}${bigUnit} ${String(small).padStart(2, '0')}${smallUnit}`;
  if (total >= 48 * 3600) return pair(Math.floor(total / 86400), 'd', Math.floor((total % 86400) / 3600), 'h');
  if (total >= 3600) return pair(Math.floor(total / 3600), 'h', Math.floor((total % 3600) / 60), 'm');
  if (total >= 600) return pair(Math.floor(total / 60), 'm', total % 60, 's');
  if (ms >= 1000) return `${(ms / 1000).toFixed(3).replace(/\.?0+$/, '')} s`;
  return `${Math.round(ms)} ms`;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/**
 * Scrolls an item into view inside its nearest scrolling ancestor only.
 * Unlike `scrollIntoView`, it never moves the page or any outer panel.
 */
export function revealWithin(item: Element | null, behavior: ScrollBehavior = 'auto'): void {
  let box = item?.parentElement ?? null;
  while (box) {
    const { overflowY } = getComputedStyle(box);
    if ((overflowY === 'auto' || overflowY === 'scroll') && box.scrollHeight > box.clientHeight) break;
    box = box.parentElement;
  }
  if (!item || !box) return;
  const outer = box.getBoundingClientRect();
  const inner = item.getBoundingClientRect();
  const margin = 12;
  if (inner.top < outer.top + margin) box.scrollBy({ top: inner.top - outer.top - margin, behavior });
  else if (inner.bottom > outer.bottom - margin) box.scrollBy({ top: inner.bottom - outer.bottom + margin, behavior });
}
