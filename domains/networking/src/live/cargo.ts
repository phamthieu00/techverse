import { L, type LocalizedText } from '@techverse/i18n';
import type { App, Packet } from './packets';

/** What the moving dots stand for. */
export type Cargo = 'arp' | 'dhcp' | 'ospf' | 'error' | App;

export const CARGO: Record<Cargo, { color: string; name: LocalizedText }> = {
  dhcp: { color: '#ff8ad1', name: L('asking for an address (DHCP)', 'xin địa chỉ (DHCP)') },
  arp: { color: '#ffd166', name: L('looking for a neighbour (ARP)', 'tìm hàng xóm (ARP)') },
  dns: { color: '#7df9c9', name: L('looking up a name (DNS)', 'hỏi tên miền (DNS)') },
  web: { color: '#4fd1ff', name: L('web', 'web') },
  files: { color: '#e7a6ff', name: L('files', 'tệp') },
  print: { color: '#c4a1ff', name: L('printing', 'in ấn') },
  voice: { color: '#8be36b', name: L('voice', 'cuộc gọi') },
  video: { color: '#ff9a3d', name: L('video', 'hình camera') },
  ping: { color: '#ffffff', name: L('ping', 'ping') },
  vpn: { color: '#5b8cff', name: L('inside a tunnel (VPN)', 'trong đường hầm (VPN)') },
  ospf: { color: '#b3bbe8', name: L('routers comparing notes (OSPF)', 'router trao đổi với nhau (OSPF)') },
  error: { color: '#ff6b6b', name: L('refusal', 'báo lỗi') },
};

export const cargoOf = (packet: Packet): Cargo => (packet.kind !== 'ip' ? packet.kind : packet.op === 'error' ? 'error' : packet.app);
export const isAnswer = (packet: Packet): boolean => (packet.kind === 'dhcp' ? packet.op === 'offer' || packet.op === 'ack' : packet.op === 'reply' || packet.op === 'error');
