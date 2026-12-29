import { formatIp, maskOf, parseIp, type Ip } from '../../../sim/addr';
import { delay, echoOf, lead, listHelp, pad, stops, type Console, type World } from '../cli/console';
import { finish } from '../cli/grammar';
import { HOST_PORT, type Host } from '../net/model';

/** The command prompt of a computer at the end of a cable. It can only ask, the way a user can. */

const COMMANDS: Record<string, string> = {
  arp: 'arp -a: who answered lately',
  curl: 'curl http://10.0.0.1: fetch a page',
  help: 'this list',
  ipconfig: 'the address of this computer; ipconfig /renew asks for a new one',
  ping: 'ping 10.0.0.1: does somebody answer?',
  tracert: 'tracert 10.0.0.1: every router on the way',
};
const ALIAS: Record<string, string> = { traceroute: 'tracert', ifconfig: 'ipconfig', '?': 'help' };

const card = (mac: string): string => mac.replaceAll(':', '-');

export class HostConsole implements Console {
  readonly prompt: string;

  constructor(
    private readonly host: Host,
    private readonly world: World,
  ) {
    this.prompt = `C:\\${host.name}> `;
  }

  home(): string[] {
    return [];
  }

  help(): string[] {
    return listHelp(Object.entries(COMMANDS).map(([word, help]) => ({ word, help, literal: true })), '');
  }

  complete(line: string): { line: string; options: string[] } {
    return /\s/.test(line.trimStart()) ? { line, options: [] } : finish(line, Object.keys(COMMANDS).filter((name) => name.startsWith(line.trim())));
  }

  run(line: string): string[] {
    const [typed, ...args] = line.trim().split(/\s+/);
    if (!typed) return [];
    const name = ALIAS[typed.toLowerCase()] ?? typed.toLowerCase();
    if (name === 'help') return this.help();
    if (name === 'ipconfig') return this.address(args);
    if (name === 'arp') return this.arp();
    const target = args.filter((entry) => !entry.startsWith('-')).at(-1);
    if (name === 'ping') return this.target(target, (ip) => this.ping(ip));
    if (name === 'tracert') return this.target(target, (ip) => this.trace(ip));
    if (name === 'curl') return this.fetch(target);
    return [`'${typed}' is not recognized as an internal or external command,`, 'operable program or batch file.'];
  }

  private target(text: string | undefined, then: (ip: Ip) => string[]): string[] {
    if (text === undefined) return ['A target address must be specified.'];
    const ip = parseIp(text);
    return ip === null ? [`Ping request could not find host ${text}. Please check the name and try again.`] : then(ip);
  }

  private address(args: string[]): string[] {
    const state = this.world.state();
    const own = state.addressOf(this.host.id);
    const up = state.fabric.isUp(this.host.id, HOST_PORT);
    // The dots stand in the same columns on every line, whatever the length of the name.
    const row = (name: string, value: string) => `   ${Array.from({ length: 34 }, (_, index) => name[index] ?? (index % 2 === 0 ? '.' : ' ')).join('')}: ${value}`;
    const dhcp = this.host.address.mode === 'dhcp';
    const head = ['', 'Windows IP Configuration', '', 'Ethernet adapter Ethernet:', ''];
    if (!up) return [...head, row('Media State', 'Media disconnected')];
    const more = args.includes('/all') ? [row('Physical Address', card(this.host.mac).toUpperCase()), row('DHCP Enabled', dhcp ? 'Yes' : 'No')] : [];
    if (!own) return [...(args.includes('/renew') ? ['An error occurred while renewing interface Ethernet : unable to contact your DHCP server.'] : []), ...head, ...more, row('Autoconfiguration IPv4 Address', '169.254.83.107'), row('Subnet Mask', '255.255.0.0'), row('Default Gateway', '')];
    return [...head, ...more, row('IPv4 Address', formatIp(own.ip)), row('Subnet Mask', formatIp(maskOf(own.prefix))), row('Default Gateway', own.gateway === null ? '' : formatIp(own.gateway)), ...(own.dns.length > 0 ? [row('DNS Servers', own.dns.map(formatIp).join(', '))] : [])];
  }

  private arp(): string[] {
    const state = this.world.state();
    const own = state.addressOf(this.host.id);
    if (!own) return ['No ARP Entries Found.'];
    const found = own.gateway === null ? [] : state.owners(this.host.id, HOST_PORT, own.gateway).map((joint) => state.fabric.boxes.get(joint.device)?.mac ?? state.net.hosts.find((host) => host.id === joint.device)?.mac ?? '');
    if (found.length === 0 || own.gateway === null) return ['No ARP Entries Found.'];
    return ['', `Interface: ${formatIp(own.ip)} --- 0xb`, '  Internet Address      Physical Address      Type', ...found.map((mac) => `  ${pad(formatIp(own.gateway as Ip), 22)}${pad(card(mac), 22)}dynamic`)];
  }

  private ping(ip: Ip): string[] {
    const state = this.world.state();
    const probe = state.probe(this.host.id, ip);
    const echo = echoOf(probe);
    const target = formatIp(ip);
    const own = state.addressOf(this.host.id);
    const router = state.fabric.boxes.get(probe.at);
    const from = formatIp(Object.values(router?.ifaces ?? {}).find((iface) => iface.ips.length > 0)?.ips[0].ip ?? 0);
    const ttl = 128 - Math.max(0, probe.there.hops.length - 2);
    const line = {
      reply: () => `Reply from ${target}: bytes=32 time<1ms TTL=${ttl}`,
      'net-unreachable': () => `Reply from ${from}: Destination net unreachable.`,
      'host-unreachable': () => `Reply from ${from}: Destination host unreachable.`,
      prohibited: () => `Reply from ${from}: Destination net unreachable.`,
      expired: () => `Reply from ${from}: TTL expired in transit.`,
      silence: () => 'Request timed out.',
      // The computer itself found nobody to hand the packet to.
      'own-unreachable': () => `Reply from ${formatIp(own?.ip ?? 0)}: Destination host unreachable.`,
      'local-unreachable': () => (own ? `Reply from ${formatIp(own.ip)}: Destination host unreachable.` : 'PING: transmit failed. General failure.'),
    }[echo]();
    const ok = echo === 'reply';
    return ['', `Pinging ${target} with 32 bytes of data:`, line, line, line, line, '', `Ping statistics for ${target}:`, `    Packets: Sent = 4, Received = ${ok ? 4 : 0}, Lost = ${ok ? 0 : 4} (${ok ? 0 : 100}% loss)`];
  }

  private trace(ip: Ip): string[] {
    const state = this.world.state();
    const probe = state.probe(this.host.id, ip);
    const way = stops(state, probe, ip);
    return ['', `Tracing route to ${formatIp(ip)} over a maximum of 30 hops`, '', ...way.map((stop, index) => `${lead(index + 1, 3)}  ${[0, 1, 2].map((turn) => `${lead(delay(index, turn), 4)} ms`).join('  ')}  ${stop.ip}`), ...(probe.ok ? ['', 'Trace complete.'] : [1, 2].map((more) => `${lead(way.length + more, 3)}     *        *        *     Request timed out.`))];
  }

  private fetch(text: string | undefined): string[] {
    const match = /^(?:(https?):\/\/)?([\d.]+)(?::(\d+))?(?:\/.*)?$/.exec(text ?? '');
    const ip = match && parseIp(match[2]);
    if (!match || ip === null) return [`curl: (6) Could not resolve host: ${text ?? ''}`];
    const port = Number(match[3] ?? (match[1] === 'https' ? 443 : 80));
    const probe = this.world.state().probe(this.host.id, ip, { proto: 'tcp', port });
    if (probe.ok) return ['HTTP/1.1 200 OK', 'Content-Type: text/html', '', '<h1>It works!</h1>'];
    if (probe.fail === 'refused') return [`curl: (7) Failed to connect to ${formatIp(ip)} port ${port}: Connection refused`];
    return [`curl: (28) Failed to connect to ${formatIp(ip)} port ${port} after 21042 ms: Timed out`];
  }
}
