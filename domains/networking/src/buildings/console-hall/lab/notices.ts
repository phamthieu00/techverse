import { formatIp } from '../../../sim/addr';
import type { Machine } from '../cli/console';
import { portKey } from '../net/fabric';
import type { State } from '../net/solve';

/**
 * What a device says without being asked. Cisco and Huawei print it straight
 * into the console, in the middle of whatever somebody is typing. The others
 * keep it in a log.
 */

const CISCO = '*Dec 29 09:12:44.318: ';
const HUAWEI = 'Dec 29 2026 09:12:44+07:00 ';

export function notices(machines: ReadonlyMap<string, Machine>, before: State, after: State): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const machine of machines.values()) {
    const { id, name, model } = machine;
    if (model.os !== 'ios' && model.os !== 'vrp') continue;
    const cisco = model.os === 'ios';
    const lines: string[] = [];
    const say = (ios: string, vrp: string) => lines.push(cisco ? CISCO + ios : `${HUAWEI}${name} ${vrp}`);

    const box = after.fabric.boxes.get(id);
    const old = before.fabric.boxes.get(id);
    for (const iface of Object.values(box?.ifaces ?? {})) {
      const key = portKey(id, iface.id);
      const [was, is] = [before, after].map((state) => (iface.kind === 'port' ? state.fabric.signal.get(key) === true : state.isUp(id, iface.id)));
      if (iface.kind === 'port' && old?.ifaces[iface.id]?.enabled !== false && !iface.enabled) say(`%LINK-5-CHANGED: Interface ${iface.id}, changed state to administratively down`, `%%01IFPDT/4/IF_STATE(l)[1]:Interface ${iface.id} has turned into DOWN state.`);
      else if (was !== is) say(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${iface.id}, changed state to ${is ? 'up' : 'down'}`, `%%01IFNET/4/LINK_STATE(l)[2]:The line protocol IP on the interface ${iface.id} has entered the ${is ? 'UP' : 'DOWN'} state.`);
      const [then, now] = [before.fabric.members.get(key), after.fabric.members.get(key)];
      if (now === 'suspended' && then !== 'suspended' && iface.member?.mode !== 'static') say(`%ETC-5-L3DONTBNDL2: ${iface.id} suspended: LACP currently not enabled on the remote port.`, `%%01LACP/4/LACP_STATE_DOWN(l)[3]:The LACP state is down. (PortName=${iface.id}, TrunkName=${iface.member?.of}, Reason=The interface went down physically or LACP negotiation failed.)`);
    }

    const list = (state: State) => new Map((state.neighbors.get(id) ?? []).map((entry) => [`${entry.iface} ${entry.ip}`, entry]));
    const [then, now] = [list(before), list(after)];
    for (const [key, entry] of now) {
      const was = then.get(key)?.state;
      if (entry.state === was) continue;
      if (entry.state === 'Full') say(`%OSPF-5-ADJCHG: Process 1, Nbr ${formatIp(entry.routerId)} on ${entry.iface} from LOADING to FULL, Loading Done`, `%%01OSPF/4/NBR_CHANGE_E(l)[4]:Neighbor changes event: neighbor status changed. (ProcessId=1, NeighborAddress=${formatIp(entry.ip)}, NeighborEvent=LoadingDone, NeighborPreviousState=Loading, NeighborCurrentState=Full)`);
      else if (entry.state.startsWith('Ex')) say(`%OSPF-5-ADJCHG: Process 1, Nbr ${formatIp(entry.routerId)} on ${entry.iface} from EXSTART to DOWN, Neighbor Down: Too many retransmissions`, `%%01OSPF/3/NBR_CHG_DOWN(l)[5]:Neighbor event:neighbor state changed to Down. (ProcessId=1, NeighborAddress=${formatIp(entry.ip)}, NeighborEvent=RetransmissionLimit, NeighborPreviousState=ExStart, NeighborCurrentState=Down)`);
    }
    for (const [key, entry] of then) if (entry.state === 'Full' && !now.has(key)) say(`%OSPF-5-ADJCHG: Process 1, Nbr ${formatIp(entry.routerId)} on ${entry.iface} from FULL to DOWN, Neighbor Down: Dead timer expired`, `%%01OSPF/3/NBR_CHG_DOWN(l)[5]:Neighbor event:neighbor state changed to Down. (ProcessId=1, NeighborAddress=${formatIp(entry.ip)}, NeighborEvent=InactivityTimer, NeighborPreviousState=Full, NeighborCurrentState=Down)`);

    for (const session of after.bgp.get(id)?.sessions ?? []) {
      const was = before.bgp.get(id)?.sessions.find(({ neighbor }) => neighbor.ip === session.neighbor.ip)?.state === 'Established';
      const is = session.state === 'Established';
      if (was !== is) say(`%BGP-5-ADJCHANGE: neighbor ${formatIp(session.neighbor.ip)} ${is ? 'Up' : 'Down'}`, `%%01BGP/3/STATE_CHG_UPDOWN(l)[6]:The status of the peer ${formatIp(session.neighbor.ip)} changed to ${is ? 'ESTABLISHED' : 'IDLE'}.`);
    }

    for (const gateway of after.gateways.get(id) ?? []) {
      const was = before.gateways.get(id)?.find((entry) => entry.iface === gateway.iface && entry.shared.group === gateway.shared.group)?.role;
      if (was === undefined || was === gateway.role) continue;
      const hsrp = { master: 'Active', backup: 'Standby', init: 'Init' };
      const vrrp = { master: 'Master', backup: 'Backup', init: 'Init' };
      const { protocol, group } = gateway.shared;
      say(protocol === 'hsrp' ? `%HSRP-5-STATECHANGE: ${gateway.iface} Grp ${group} state ${hsrp[was]} -> ${hsrp[gateway.role]}` : `%VRRP-6-STATECHANGE: ${gateway.iface} Grp ${group} state ${vrrp[was]} -> ${vrrp[gateway.role]}`, `%%01VRRP/4/STATEWARNINGEXTEND(l)[7]:Virtual Router state ${vrrp[was].toUpperCase()} changed to ${vrrp[gateway.role].toUpperCase()}. (Interface=${gateway.iface}, VrId=${group}, InetType=IPv4)`);
    }
    if (lines.length > 0) out.set(id, lines.slice(0, 12));
  }
  return out;
}
