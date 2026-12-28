import Peer from 'peerjs';

// Peer-to-peer networking over WebRTC. The PeerJS public broker is only used to introduce
// the two browsers; game messages go directly between them.
// To use your own broker, set VITE_PEER_HOST / VITE_PEER_PORT / VITE_PEER_PATH at build time.
const PREFIX = 'clutchslugger-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid typos
const PING_MS = 2000;
const TIMEOUT_MS = 10000; // no message for this long = the other player is gone

function peerOptions() {
  const env = import.meta.env || {};
  if (!env.VITE_PEER_HOST) return { debug: 0 };
  return {
    host: env.VITE_PEER_HOST,
    port: Number(env.VITE_PEER_PORT || 443),
    path: env.VITE_PEER_PATH || '/',
    secure: env.VITE_PEER_SECURE !== 'false',
    debug: 0,
  };
}

function randomCode(n = 5) {
  let s = '';
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  for (let i = 0; i < n; i++) s += ALPHABET[buf[i] % ALPHABET.length];
  return s;
}

export function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.handlers = {};
    this.isHost = false;
    this.code = '';
    this.closed = false;
  }

  on(type, fn) {
    this.handlers[type] = fn;
  }

  emit(type, data) {
    this.handlers[type]?.(data);
  }

  // Player 1: create a room and wait for player 2
  host() {
    this.isHost = true;
    return new Promise((resolve, reject) => {
      const tryOpen = (attempt) => {
        const code = randomCode();
        const peer = new Peer(PREFIX + code, peerOptions());
        peer.on('open', () => {
          this.peer = peer;
          this.code = code;
          resolve(code);
        });
        peer.on('connection', (conn) => {
          if (this.conn) {
            // room already has two players
            conn.on('open', () => {
              conn.send({ t: 'full' });
              setTimeout(() => conn.close(), 300);
            });
            return;
          }
          this.attach(conn);
        });
        peer.on('error', (err) => {
          if (err.type === 'unavailable-id' && attempt < 5) {
            peer.destroy();
            tryOpen(attempt + 1);
          } else if (!this.peer) reject(new Error(describe(err)));
          else this.emit('error', describe(err));
        });
        peer.on('disconnected', () => {
          // lost the broker; keep the direct connection if we have one
          if (!this.closed && !this.conn) peer.reconnect();
        });
      };
      tryOpen(0);
    });
  }

  // Player 2: join an existing room
  join(code) {
    this.isHost = false;
    this.code = normalizeCode(code);
    return new Promise((resolve, reject) => {
      const peer = new Peer(peerOptions());
      this.peer = peer;
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error('Could not reach the room. Check the code and try again.'));
        }
      }, 15000);
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + this.code, { reliable: true });
        conn.on('open', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        });
        this.attach(conn);
      });
      peer.on('error', (err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(new Error(describe(err)));
        } else this.emit('error', describe(err));
      });
    });
  }

  attach(conn) {
    this.conn = conn;
    let lastSeen = Date.now();
    let beat = null;
    const lost = () => {
      if (this.conn !== conn) return;
      clearInterval(beat);
      this.conn = null; // the host's room stays open for a new player 2
      try {
        conn.close();
      } catch {
        /* ignore */
      }
      if (!this.closed) this.emit('disconnected');
    };
    conn.on('open', () => {
      lastSeen = Date.now();
      // heartbeat: WebRTC can take a long time to notice a closed tab
      beat = setInterval(() => {
        if (Date.now() - lastSeen > TIMEOUT_MS) return lost();
        if (conn.open) conn.send({ t: 'ping' });
      }, PING_MS);
      this.emit('connected');
    });
    conn.on('data', (msg) => {
      lastSeen = Date.now();
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string' || msg.t === 'ping') return;
      this.emit('message', msg);
    });
    conn.on('close', lost);
    conn.on('error', lost);
  }

  send(msg) {
    if (this.conn && this.conn.open) this.conn.send(msg);
  }

  close() {
    this.closed = true;
    try {
      this.send({ t: 'bye' });
      this.conn?.close();
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.conn = null;
    this.peer = null;
  }
}

function describe(err) {
  switch (err?.type) {
    case 'peer-unavailable':
      return 'Room not found. Check the code.';
    case 'network':
    case 'server-error':
    case 'socket-error':
      return 'Network error. Check your internet connection.';
    case 'browser-incompatible':
      return 'This browser does not support online play.';
    default:
      return err?.message || 'Connection failed.';
  }
}
