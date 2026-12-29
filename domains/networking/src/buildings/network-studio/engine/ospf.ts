import { L, type LocalizedText } from '@techverse/i18n';
import { sameNetwork, type Mac, type Net } from '../../../live/packets';

/**
 * OSPF, small but real. Routers greet their neighbours, and each one writes a
 * note about itself: whom it has met, and which networks hang on it. The notes
 * are passed on until everybody has all of them. From the same notes every
 * router then works out its own shortest ways.
 */

const HELLO_EVERY = 2000;
const DEAD_AFTER = 6500;

/** What one router says about itself. The higher `seq`, the newer. */
export interface Note {
  router: string;
  seq: number;
  neighbours: string[];
  networks: string[];
}

export interface OspfPacket {
  kind: 'ospf';
  op: 'hello' | 'update';
  router: string;
  /** The address of the sender on this network, for whoever wants to use it as the next router. */
  ip: string;
  /** Hello: whom the sender hears here. Only who finds itself in the list knows that both directions work. */
  heard: string[];
  /** Hello: which notes the sender has, so that a note lost on the way is noticed. */
  digest: string;
  notes: Note[];
}

/** A network the router speaks OSPF in. */
export interface Mouth {
  readonly key: string;
  readonly ip: string | null;
  readonly prefix: number;
  speak(packet: OspfPacket, to: Mac | '*'): void;
}

export interface Speaker {
  readonly id: string;
  /** Every network with an address, except those that lead outside. */
  mouths(): Mouth[];
  /** The networks others can reach through this router. */
  offers(): string[];
  nameOf(id: string): LocalizedText;
  changed(): void;
}

interface Peer {
  id: string;
  ip: string;
  mac: Mac;
  mouth: Mouth;
  heardAt: number;
  /** It hears us as well. */
  met: boolean;
  /** How often in a row its notes were not the same as ours. */
  differs: number;
}

export interface OspfRoute {
  to: string;
  via: string;
  through: string;
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((entry, index) => entry === b[index]);

export class Ospf {
  running = false;
  private readonly peers = new Map<string, Peer>();
  private readonly notes = new Map<string, Note>();
  /** Survives a restart, or the others would take the new note for an old one. */
  private seq = 0;
  private run = 0;
  private digest = '';
  private known: OspfRoute[] | null = null;

  constructor(
    private readonly net: Net,
    private readonly speaker: Speaker,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.refresh();
    this.tick((this.run += 1));
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.run += 1;
    this.peers.clear();
    this.notes.clear();
    this.changed();
  }

  /** Routers that hear us and that we hear, each one once. */
  neighbours(): { id: string; ip: string }[] {
    const found = new Map<string, { id: string; ip: string }>();
    for (const { id, ip, met } of this.peers.values()) if (met && !found.has(id)) found.set(id, { id, ip });
    return [...found.values()];
  }

  /** This network is dead: nobody has to wait until the neighbours there have been silent for long enough. */
  lost(mouth: string): void {
    let gone = false;
    for (const [key, peer] of this.peers) {
      if (peer.mouth.key !== mouth) continue;
      this.peers.delete(key);
      gone = true;
    }
    if (gone) this.changed();
    this.refresh();
  }

  /** Something about ourselves may have changed: if so, write a new note and pass it on. */
  refresh(): void {
    if (!this.running) return;
    const neighbours = this.neighbours().map(({ id }) => id).sort();
    const networks = this.speaker.offers();
    const old = this.notes.get(this.speaker.id);
    if (old && old.seq === this.seq && sameList(old.neighbours, neighbours) && sameList(old.networks, networks)) return;
    const note: Note = { router: this.speaker.id, seq: (this.seq += 1), neighbours, networks };
    this.notes.set(note.router, note);
    this.changed();
    this.pass([note]);
  }

  hear(mouth: Mouth, packet: OspfPacket, from: Mac): void {
    const { id } = this.speaker;
    if (!this.running || packet.router === id || mouth.ip === null || !sameNetwork(mouth.ip, packet.ip, mouth.prefix)) return;
    const key = `${mouth.key}|${packet.router}`;
    const known = this.peers.get(key);
    if (packet.op === 'update') {
      if (known) this.learn(packet.notes, packet.router);
      return;
    }
    const peer: Peer = known ?? { id: packet.router, ip: packet.ip, mac: from, mouth, heardAt: 0, met: false, differs: 0 };
    Object.assign(peer, { ip: packet.ip, mac: from, mouth, heardAt: this.net.now });
    this.peers.set(key, peer);
    const met = packet.heard.includes(id);
    if (met && !peer.met) {
      peer.met = true;
      const { en, vi } = this.speaker.nameOf(peer.id);
      this.net.say(id, L(`Hello ${en}! From now on we tell each other which networks we know (OSPF).`, `Chào ${vi}! Từ giờ ta báo cho nhau biết mình biết những mạng nào (OSPF).`), 'good', 'aloud');
      this.changed();
      this.refresh();
      this.tell(peer, [...this.notes.values()]);
    } else if (!met && peer.met) {
      // It has started over and does not know us yet.
      peer.met = false;
      this.changed();
      this.refresh();
    } else if (met && packet.digest !== this.digest) {
      // Twice in a row: once may only mean that a note is still on its way.
      peer.differs += 1;
      if (peer.differs >= 2) {
        peer.differs = 0;
        this.tell(peer, [...this.notes.values()]);
      }
    } else {
      peer.differs = 0;
    }
    if (!known) this.greet(mouth);
  }

  /** The best way to every network that others offer, the nearest router first. */
  routes(): OspfRoute[] {
    return (this.known ??= this.findWays());
  }

  /** Dijkstra. Every router on the way costs the same, so the nearest ones are simply those that are found first. */
  private findWays(): OspfRoute[] {
    const { id } = this.speaker;
    const first = new Map<string, Peer>();
    const queue: string[] = [];
    const visit = (router: string, peer: Peer) => {
      if (router === id || first.has(router)) return;
      first.set(router, peer);
      queue.push(router);
    };
    // A connection counts only when both ends say that it is there.
    const joined = (a: string, b: string) => this.notes.get(b)?.neighbours.includes(a) === true;
    for (const peer of this.peers.values()) if (peer.met && joined(id, peer.id)) visit(peer.id, peer);
    const ways = new Map<string, OspfRoute>();
    for (const router of queue) {
      const note = this.notes.get(router) as Note;
      const peer = first.get(router) as Peer;
      for (const to of note.networks) if (!ways.has(to)) ways.set(to, { to, via: peer.ip, through: peer.mouth.key });
      for (const next of note.neighbours) if (joined(router, next)) visit(next, peer);
    }
    return [...ways.values()];
  }

  private tick(run: number): void {
    if (run !== this.run) return;
    let gone = false;
    for (const [key, peer] of this.peers) {
      if (this.net.now - peer.heardAt < DEAD_AFTER) continue;
      this.peers.delete(key);
      gone = true;
      const { en, vi } = this.speaker.nameOf(peer.id);
      this.net.say(this.speaker.id, L(`${en} has gone quiet. I am looking for another way.`, `${vi} im lặng rồi. Tôi tìm đường khác.`), 'warn', 'aloud');
    }
    if (gone) this.changed();
    this.refresh();
    for (const mouth of this.speaker.mouths()) this.greet(mouth);
    this.net.after(HELLO_EVERY, () => this.tick(run));
  }

  private greet(mouth: Mouth): void {
    if (mouth.ip === null) return;
    const heard = [...this.peers.values()].filter((peer) => peer.mouth.key === mouth.key).map((peer) => peer.id);
    mouth.speak({ kind: 'ospf', op: 'hello', router: this.speaker.id, ip: mouth.ip, heard, digest: this.digest, notes: [] }, '*');
  }

  private learn(notes: Note[], from: string): void {
    const news = notes.filter((note) => {
      if (note.router === this.speaker.id) {
        // An old note of our own, from before we were taken away: ours has to be newer than that.
        const mine = this.notes.get(note.router);
        if (note.seq > this.seq || (note.seq === this.seq && mine && !(sameList(mine.neighbours, note.neighbours) && sameList(mine.networks, note.networks)))) {
          this.seq = note.seq + 1;
          this.refresh();
        }
        return false;
      }
      return note.seq > (this.notes.get(note.router)?.seq ?? 0);
    });
    if (news.length === 0) return;
    for (const note of news) this.notes.set(note.router, note);
    this.changed();
    this.pass(news, from);
  }

  /** To every neighbour, except the one it came from. */
  private pass(notes: Note[], except?: string): void {
    const told = new Set([except]);
    for (const peer of this.peers.values()) {
      if (!peer.met || told.has(peer.id)) continue;
      told.add(peer.id);
      this.tell(peer, notes);
    }
  }

  private tell({ mouth, mac }: Peer, notes: Note[]): void {
    if (mouth.ip !== null) mouth.speak({ kind: 'ospf', op: 'update', router: this.speaker.id, ip: mouth.ip, heard: [], digest: '', notes }, mac);
  }

  private changed(): void {
    this.known = null;
    this.digest = [...this.notes.values()].map(({ router, seq }) => `${router}.${seq}`).sort().join();
    this.speaker.changed();
  }
}
