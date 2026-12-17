import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { trackPoll, usageView } from './flock-resources.js';

export const digest = value => createHash('sha256').update(value).digest('hex');
const maxBytes = 240 * 1024;

// A node has no inbound port. A pending HTTPS poll is a single outbound tunnel.
// Only main supplies the command IDs and keys. Node replies never become commands.
export class FlockRelay {
  constructor(probe) { this.probe = probe; }
  peers = new Map();
  latency(id) { return this.peers.get(id)?.rtt ?? Infinity; }
  resources(id, fingerprint) {
    const peer=this.peers.get(id), view=usageView(peer,fingerprint);
    if(!view)return null;
    return {...view,delivery:peer.delivery??null,capacity:peer.capacity??null};
  }

  close(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.wait?.({ type: 'idle' });
    for (const pending of peer.jobs.values()) pending.finish(null);
  }

  live(id, fingerprint) {
    const peer = this.peers.get(id);
    return !!peer && peer.fingerprint === fingerprint && Date.now() - peer.seen < 35000 &&
      Date.now() - peer.proved < 75000;
  }

  send(peer, type, key, body, timeout = 4000) {
    if (this.peers.get(peer.id) !== peer || peer.jobs.size >= 16) return Promise.resolve(null);
    const id = randomUUID();
    const command = { type, id, key, ...(type === 'put' && { body }) };
    return new Promise(resolve => {
      const finish = value => {
        clearTimeout(timer);
        peer.jobs.delete(id);
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeout);
      peer.jobs.set(id, { command, finish, sent: false });
      this.flush(peer);
    });
  }

  flush(peer) {
    if (!peer.wait) return;
    for (const job of peer.jobs.values()) {
      if (!job.sent) {
        job.sent = true;
        peer.wait(job.command);
        return;
      }
    }
  }

  async poll(id, fingerprint, reply, signal, verify, report) {
    let peer = this.peers.get(id);
    if (!peer || peer.fingerprint !== fingerprint) {
      this.close(id);
      peer = { id, fingerprint, jobs: new Map(), proved: 0, next: 0 };
      this.peers.set(id, peer);
    }
    peer.seen = Date.now();
    const usage = trackPoll(peer,report);
    if (reply && typeof reply.id === 'string') {
      const job = peer.jobs.get(reply.id);
      if (job?.sent) {
        const valid = reply.ok === true && typeof reply.body === 'string' &&
          Buffer.byteLength(reply.body) <= maxBytes && digest(reply.body) === job.command.key;
        job.finish(reply.ok !== true ? null : job.command.type === 'put' ? true : valid ? reply.body : null);
      }
    }
    if (peer.next <= peer.seen && !peer.testing) {
      peer.testing = true;
      this.challenge(peer, verify).catch(() => { peer.proved = 0; peer.previous = null; })
        .finally(() => { peer.testing = false; peer.next = Date.now() + (peer.proved ? 25000 : 10000); });
    }
    peer.wait?.({ type: 'idle' });
    return new Promise(resolve => {
      const cancel = () => finish({ type: 'idle' });
      const finish = value => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        if (peer.wait === finish) peer.wait = null;
        if (!signal?.aborted) usage.received += Buffer.byteLength(JSON.stringify(value));
        resolve(value);
      };
      const timer = setTimeout(cancel, 14000);
      if (signal?.aborted) return cancel();
      peer.wait = finish;
      signal?.addEventListener('abort', cancel, { once: true });
      this.flush(peer);
    });
  }

  // Successful consecutive proofs cover only merchants hosted in the previous
  // snapshot. A replayed heartbeat, stale snapshot or restart cannot fill a gap.
  async challenge(peer, verify) {
    // A responsive runner alone cannot qualify a node with an unreachable address.
    if (this.probe) await this.probe(peer.id);
    const previous = peer.previous;
    const retained = previous && this.live(peer.id, peer.fingerprint) &&
      await this.send(peer, 'get', previous.key) !== null;
    const cards = await verify.cards();
    const body = JSON.stringify({ nonce: randomBytes(24).toString('hex'), merchants: cards });
    if (Buffer.byteLength(body) > maxBytes) throw Error('Flock node capacity exceeded');
    const key = digest(body);
    const sentAt = performance.now();
    if (!await this.send(peer, 'put', key, body) || !await this.send(peer, 'get', key)) throw Error('Node proof failed');
    const elapsed = Math.max(1,(performance.now()-sentAt)/2);
    peer.rtt = peer.rtt ? (peer.rtt*3 + elapsed)/4 : elapsed;
    if (this.peers.get(peer.id) !== peer) return;
    const timestamp = await verify.confirm(retained ? previous : null);
    peer.previous = { key, ids: cards.map(m => m.id), timestamp };
    peer.proved = Date.now();
  }

  // The origin has already removed private fields and checked live availability.
  // Only an exact match to the current origin bytes can be used. No client
  // address, session, merchant settings or payment details enter the tunnel.
  async read(id, fingerprint, fragment) {
    if (!this.live(id, fingerprint)) return null;
    const peer = this.peers.get(id);
    const body = JSON.stringify(fragment);
    if (Buffer.byteLength(body) > maxBytes) return null;
    const key = digest(body);
    const cached = await this.send(peer, 'get', key, undefined, 350);
    if (cached === null) {
      if (peer.jobs.size < 6) void this.send(peer, 'put', key, body, 1500);
      return null;
    }
    return this.live(id, fingerprint) && cached === body ? JSON.parse(cached) : null;
  }

  sweep() {
    for (const peer of this.peers.values()) if (Date.now() - peer.seen > 75000) this.close(peer.id);
  }
}
