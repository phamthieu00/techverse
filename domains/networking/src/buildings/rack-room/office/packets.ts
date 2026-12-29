import type { Frame as LiveFrame } from '../../../live/packets';
import type { VlanId } from './hardware';

/** A frame in this office: its tag is one of the five VLANs. */
export interface Frame extends LiveFrame {
  vlan?: VlanId;
}
