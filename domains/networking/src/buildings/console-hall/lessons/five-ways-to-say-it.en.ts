import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One idea, five languages' },
    {
      type: 'p',
      text: 'Hardly any company has devices from one manufacturer only. Somebody bought a cheaper switch, the firewall came from a specialist, a branch joined with everything it had. The boxes get along, because what travels on the cable is a **standard**: VLAN tags, LACP, OSPF, BGP, IPsec. What is not standard is how you tell a box to do it. You need the idea once, and then the words of five languages.',
    },
    {
      type: 'table',
      head: ['Maker', 'System', 'Where you meet it', 'Prompt while you configure'],
      rows: [
        ['Cisco', 'IOS XE', 'switches and routers in offices of every size', '`SW1(config)#`'],
        ['Huawei', 'VRP', 'the same places, and many providers', '`[SW1]`'],
        ['Juniper', 'Junos', 'providers, data centres, campus networks', '`admin@SW1#`'],
        ['MikroTik', 'RouterOS', 'small offices, branches, small providers', '`[admin@R1] >`'],
        ['Fortinet', 'FortiOS', 'the edge: firewall, VPN, way to the internet', '`FW1 #`'],
      ],
    },
    { type: 'heading', text: 'The first question: when does a line count?' },
    {
      type: 'p',
      text: 'This matters more than any single command. On some systems a line works the moment you press Enter, and yet is gone after a power cut. On others nothing at all happens until you say so. Whoever mixes the two up either cuts off a building or wonders why nothing changes.',
    },
    {
      type: 'table',
      head: ['System', 'Takes effect', 'Survives a power cut', 'The way back'],
      rows: [
        ['Cisco IOS XE', 'at once', 'after `write memory`', '`no` and the line'],
        ['Huawei VRP', 'at once', 'after `save`', '`undo` and the line'],
        ['Juniper Junos', 'after `commit`', 'after `commit`', '`rollback 1` and `commit`'],
        ['MikroTik RouterOS', 'at once', 'at once', '`remove`, `set` or `disable`'],
        ['FortiOS', 'at `next` or `end`', 'at `next` or `end`', '`unset` or `delete`'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Before you touch the line you came in on',
      text: 'One wrong line on the interface that carries your own session, and you are outside. Prepare for it. Junos takes the change back by itself after `commit confirmed 5` unless you confirm. On Cisco, `reload in 10` before you begin brings back the saved configuration, and `reload cancel` calls it off. MikroTik has a safe mode on Ctrl+X that undoes everything if the connection breaks.',
    },
    { type: 'heading', text: 'The same port, four times' },
    { type: 'p', text: 'A computer belongs in VLAN 10. First the VLAN has to exist, then the port has to carry frames without a tag, then it needs a number. All four do exactly these three things.' },
    { type: 'code', title: 'Cisco IOS XE', code: 'vlan 10\ninterface GigabitEthernet1/0/5\n switchport mode access\n switchport access vlan 10' },
    { type: 'code', title: 'Huawei VRP', code: 'vlan batch 10\ninterface GigabitEthernet0/0/5\n port link-type access\n port default vlan 10' },
    { type: 'code', title: 'Juniper Junos', code: 'set vlans STAFF vlan-id 10\nset interfaces ge-0/0/5 unit 0 family ethernet-switching vlan members STAFF\ncommit' },
    { type: 'code', title: 'MikroTik RouterOS', code: '/interface bridge port add bridge=bridge interface=ether5 pvid=10\n/interface bridge vlan add bridge=bridge tagged=bridge vlan-ids=10\n/interface bridge set bridge vlan-filtering=yes' },
    {
      type: 'p',
      text: 'Two things differ in more than the words. Junos gives the VLAN a **name** and hangs the number on the name. And on a MikroTik nothing you say about VLANs counts until `vlan-filtering` is on. Set it last: with half a configuration it locks you out.',
    },
    { type: 'heading', text: 'The same word, another meaning' },
    {
      type: 'table',
      head: ['Word', 'Here it means', 'There it means'],
      rows: [
        ['Trunk', 'Cisco: one port that carries many VLANs', 'Huawei `Eth-Trunk`: several cables used as one'],
        ['Bundle of cables', 'Cisco: port channel, EtherChannel', 'Juniper: aggregated Ethernet, `ae0`; MikroTik: bonding'],
        ['The VLAN without a tag', 'Cisco: native VLAN', 'Huawei and MikroTik: PVID'],
        ['A gateway address in a VLAN', 'Cisco: `interface Vlan10`', 'Huawei: `Vlanif10`; Juniper: `irb.10`'],
        ['Trust in a route', 'Cisco: administrative distance', 'Huawei and Juniper: preference'],
      ],
    },
    { type: 'heading', text: 'Let the box help you' },
    {
      type: 'p',
      text: 'Nobody knows all of this by heart. Type `?` and the device lists what may come next, Tab finishes a word, and short forms are fine as long as only one word fits: `sh ip int br` on a Cisco, `dis ip int b` on a Huawei. When a line is refused, the device usually shows with a `^` how far it understood you. Read from there.',
    },
    { type: 'heading', text: 'A routine for a box you have never seen' },
    {
      type: 'list',
      ordered: true,
      items: [
        'Read the whole configuration and keep a copy outside of the device.',
        'Look who is at the other end of each cable, and believe that more than the description on the port.',
        'Write down what works now. Otherwise you cannot say later what you broke.',
        'Decide how you get back before you go forward.',
        'Change one thing, look, and only then change the next.',
        'Save, and remember which of your boxes need to be told.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What is real in this hall',
      text: 'The consoles here are simulated, because the systems of the manufacturers may not be passed on. The commands, the refusals and the defaults follow the real devices, and the network behind them is worked out from what you typed. Only a part of each system is there. A command the hall does not know may well exist on the real box.',
    },
  ],
  check: [
    {
      question: 'You changed a Cisco switch and a Huawei switch, and everything works. At night the power fails. In the morning both have forgotten your changes. What was missing?',
      options: ['A `commit` on both', '`write memory` on the Cisco and `save` on the Huawei', 'The right firmware', 'Nothing, a power cut always deletes the configuration'],
      answer: 1,
      explanation: 'On both systems a line works at once, but only in memory. The saved configuration is a separate copy, and it is what the device reads when it starts. `commit` belongs to Junos.',
    },
    {
      question: 'On a Juniper you typed ten `set` lines, and the network behaves as before. Why?',
      options: ['The lines were wrong', 'Junos needs a restart', 'You are missing the password for changes', 'The lines are only a candidate until you `commit`'],
      answer: 3,
      explanation: 'Junos collects changes in a candidate configuration. `show | compare` shows what would change, `commit check` tests it, and `commit` makes it count, all ten lines in one moment.',
    },
    {
      question: 'A colleague who knows Huawei says: “I made an Eth-Trunk to your Cisco.” What do you configure on your side?',
      options: ['A bundle of cables, a port channel', 'One port with `switchport mode trunk`', 'A VLAN called Eth-Trunk', 'A VPN'],
      answer: 0,
      explanation: 'An `Eth-Trunk` is several cables used as one, what Cisco calls a port channel. Whether many VLANs run over it is a second question, and there Cisco says trunk.',
    },
    {
      question: 'You are connected to a Juniper far away and want to change the address of the very interface you came in on. What is the safest way?',
      options: ['Type quickly', 'Change it and restart the device', '`commit confirmed 5`, connect again, and confirm if it worked', 'Save the configuration first'],
      answer: 2,
      explanation: 'If the change locks you out, nobody confirms, and after five minutes the device goes back to the old configuration by itself. Saving first does not help, because the new configuration would still be the active one.',
    },
  ],
};
