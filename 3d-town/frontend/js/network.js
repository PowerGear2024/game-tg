// @ts-check
/** WebSocket client (reconnect with backoff, queue, clock offset), REST helpers and the snapshot interpolation buffer. */

/** @typedef {import('./types.js').AuthCredentials} AuthCredentials */
/** @typedef {import('./types.js').AuthSessionResponse} AuthSessionResponse */
/** @typedef {import('./types.js').NetMessage} NetMessage */
/** @typedef {import('./types.js').NetHandler} NetHandler */
/** @typedef {import('./types.js').QueuedMessage} QueuedMessage */
/** @typedef {import('./types.js').InterpSample} InterpSample */

const QUEUE_TTL_MS = 8000;
const QUEUE_MAX = 40;
const NEVER_QUEUE = new Set(['move', 'ping']);

export class NetworkClient {
  /** @param {{ WebSocketImpl?: typeof WebSocket }} [opts] */
  constructor({ WebSocketImpl } = {}) {
    this.WS = WebSocketImpl || window.WebSocket;
    /** @type {string | null} */ this.token = null;
    /** @type {WebSocket | null} */ this.ws = null;
    /** @type {Map<string, NetHandler[]>} */ this.handlers = new Map();
    /** @type {QueuedMessage[]} */ this.queue = [];
    this.attempts = 0;
    this.connected = false;
    this.wanted = false;
    this.rtt = 0;
    /** @type {AuthCredentials | null} */ this._cred = null;
    /** @type {number | null} */ this._offset = null;      // localNow - serverT, smallest recent value = least delayed packet
    this._winMin = Infinity;
    this._winAt = 0;
    this._lastRx = 0;
    /** @type {string | undefined} */ this.lang = undefined;
    /** @type {ReturnType<typeof setTimeout> | null} */ this._retry = null;
    /** @type {ReturnType<typeof setInterval> | undefined} */ this._ping = undefined;
    this._saidOffline = false;
    window.addEventListener('online', () => this._wake());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this._wake(); });
  }

  /**
   * @param {string} type
   * @param {NetHandler} fn
   */
  on(type, fn) {
    let list = this.handlers.get(type);
    if (!list) this.handlers.set(type, (list = []));
    list.push(fn);
    return this;
  }

  /**
   * @param {string} type
   * @param {any} msg
   */
  emit(type, msg) {
    const list = this.handlers.get(type);
    if (!list) return false;
    for (const fn of list) {
      try { fn(msg); } catch (e) { console.error(`[net] обработчик ${type}:`, e); }
    }
    return true;
  }

  // ---- REST ----
  /**
   * @param {string} [initData]
   * @param {string | null} [devKey]
   * @param {string} [lang]
   * @param {string} [startParam]
   * @returns {Promise<AuthSessionResponse>}
   */
  async authenticate(initData, devKey, lang, startParam) {
    this._cred = { initData, devKey };
    if (lang) { this.lang = lang; this._cred.lang = lang; }
    if (startParam) this._cred.startParam = startParam;
    const res = await fetch('/api/auth/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this._cred),
    });
    const data = /** @type {AuthSessionResponse} */ (await res.json().catch(() => ({})));
    if (!res.ok || !data.token) {
      throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
    }
    this.token = data.token;
    return data;
  }

  /** @param {string} lang */
  setLang(lang) {
    this.lang = lang;
    if (this._cred) this._cred.lang = lang;
  }

  /**
   * @param {string} url
   * @param {any} [fallback]
   * @returns {Promise<any>}
   */
  async _get(url, fallback) {
    try {
      const res = await fetch(url, { headers: this.token ? { Authorization: `Bearer ${this.token}` } : {} });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (fallback === undefined) throw e;
      return fallback;
    }
  }

  /** @param {string | number} tgId */
  fetchProfile(tgId) { const q = this.lang ? `?lang=${encodeURIComponent(this.lang)}` : ''; return this._get(`/api/profile/${encodeURIComponent(tgId)}${q}`); }
  async fetchDmConversations() { return (await this._get('/api/dm', {})).conversations || []; }
  /** @param {string | number} peerId */
  async fetchDmHistory(peerId) { return (await this._get(`/api/dm/${encodeURIComponent(peerId)}`, {})).messages || []; }
  fetchStarsCatalog() { const q = this.lang ? `?lang=${encodeURIComponent(this.lang)}` : ''; return this._get(`/api/stars/catalog${q}`); }
  /**
   * @param {string} url
   * @param {Record<string, any>} [body]
   * @returns {Promise<any>}
   */
  async _post(url, body = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status }); }
    return data;
  }
  /** @param {string} sku */
  createStarsInvoice(sku) { return this._post('/api/stars/invoice', { sku, lang: this.lang || 'uk' }); }
  /** @param {string} orderId */
  devCompleteStars(orderId) { return this._post('/api/stars/dev-complete', { orderId }); }

  // ---- socket ----
  connect() {
    this.wanted = true;
    if (this._retry != null) clearTimeout(this._retry); this._retry = null;
    if (!this.token || (this.ws && this.ws.readyState <= 1)) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    /** @type {WebSocket} */ let ws;
    const langQ = this.lang ? `&lang=${encodeURIComponent(this.lang)}` : '';
    try { ws = new this.WS(`${proto}://${location.host}/ws?token=${encodeURIComponent(this.token)}${langQ}`); } catch { return this._schedule(); }
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      opened = true;
      this.connected = true;
      this.attempts = 0;
      this._lastRx = performance.now();
      this._offset = null; this._winMin = Infinity;
      this.emit('connection', { connected: true });
      this._startPing();
      this._flush();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this._lastRx = performance.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || !msg.type) return;
      if (msg.type === 'pong') { if (msg.t) { const r = Date.now() - msg.t; this.rtt = this.rtt ? this.rtt * 0.7 + r * 0.3 : r; } return; }
      if (msg.type === 'snap') this._syncClock(msg.t);
      this.emit(msg.type, msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this._ping != null) clearInterval(this._ping);
      const was = this.connected;
      this.connected = false;
      if (was || !this._saidOffline) { this._saidOffline = true; this.emit('connection', { connected: false }); }
      if (this.wanted) this._schedule(!opened);
    };
    ws.onerror = () => {};
  }

  _startPing() {
    this._saidOffline = false;
    if (this._ping != null) clearInterval(this._ping);
    this.send('ping', { t: Date.now() });
    this._ping = setInterval(() => {
      // A dead mobile connection often never fires "close".
      if (performance.now() - this._lastRx > 25000) { const w = this.ws; try { w?.close(); } catch { /* already gone */ } w?.onclose?.(/** @type {any} */ ({})); return; }
      this.send('ping', { t: Date.now() });
    }, 7000);
  }

  _schedule(reauth = false) {
    if (this._retry || !this.wanted) return;
    const delay = Math.min(12000, 600 * 1.8 ** Math.min(this.attempts, 6)) * (0.8 + Math.random() * 0.4);
    this.attempts += 1;
    this._retry = setTimeout(async () => {
      this._retry = null;
      // The socket was refused outright: the session secret may have changed after a server restart.
      if (reauth && this._cred) { try { await this.authenticate(this._cred.initData, this._cred.devKey, this._cred.lang || this.lang); } catch { return this._schedule(true); } }
      this.connect();
    }, delay);
  }

  _wake() {
    if (this.wanted && !this.connected && this._retry) { this.attempts = 0; this.connect(); }
  }

  /**
   * send('move', {...}) or send({type:'move', ...})
   * @param {string | NetMessage} type
   * @param {Record<string, any>} [payload]
   */
  send(type, payload) {
    const msg = typeof type === 'string' ? { ...payload, type } : type;
    if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(msg)); return true; }
    if (!NEVER_QUEUE.has(msg.type)) {
      this.queue.push({ msg, at: performance.now() });
      if (this.queue.length > QUEUE_MAX) this.queue.shift();
    }
    return false;
  }

  _flush() {
    const now = performance.now(), q = this.queue;
    this.queue = [];
    for (const { msg, at } of q) if (now - at < QUEUE_TTL_MS) this.send(msg);
  }

  /** @param {number} t */
  _syncClock(t) {
    if (!Number.isFinite(t)) return;
    const now = performance.now(), d = now - t;
    if (this._offset === null || Math.abs(d - this._offset) > 5000) { this._offset = d; this._winMin = d; this._winAt = now; return; }
    this._winMin = Math.min(this._winMin, d);
    if (d < this._offset) this._offset += (d - this._offset) * 0.5;
    if (now - this._winAt > 8000) { this._offset += (this._winMin - this._offset) * 0.5; this._winMin = d; this._winAt = now; }
  }

  /** Server time (ms) that corresponds to this instant. */
  serverNow() { return performance.now() - (this._offset ?? 0); }
  get synced() { return this._offset !== null; }

  disconnect() {
    this.wanted = false;
    if (this._retry != null) clearTimeout(this._retry); this._retry = null;
    if (this._ping != null) clearInterval(this._ping);
    const w = this.ws; this.ws = null; this.connected = false;
    try { w?.close(); } catch { /* already closed */ }
  }
}

const RING = 8;
/** @param {number} d */
const wrapPi = (d) => { d %= Math.PI * 2; return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d; };

/** Position history of one remote entity: interpolates ~250 ms in the past, extrapolates briefly when packets are late. */
export class InterpBuffer {
  /**
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @param {number} rot
   */
  constructor(x, y, z, rot) {
    /** @type {InterpSample[]} */ this.buf = Array.from({ length: RING }, () => ({ t: 0, x: 0, y: 0, z: 0, r: 0 }));
    this.n = 0;           // samples stored
    this.head = -1;       // newest
    this.interval = 200;  // measured packet spacing
    this.delay = 250;
    this.moving = false;
    /** @type {boolean | undefined} */ this.going = undefined; // the last message showed it walking or driving (undefined: not told)
    this.v = 0;           // m/s between the two newest samples
    this.x = x; this.y = y; this.z = z; this.rot = rot;
  }

  _at(back) { return this.buf[(this.head - back + RING * 2) % RING]; }

  _put(t, x, y, z, r) {
    this.head = (this.head + 1) % RING;
    const s = this.buf[this.head];
    s.t = t; s.x = x; s.y = y; s.z = z; s.r = r;
    if (this.n < RING) this.n++;
  }

  reset(t, x, y, z, r) { this.n = 0; this.head = -1; this.v = 0; this._put(t, x, y, z, r); this.x = x; this.y = y; this.z = z; this.rot = r; }

  /** going: it walks or drives from now on; what was told the time before says whether a long silence was a stand or only distance. */
  push(t, x, y, z, r, going) {
    const went = this.going; this.going = going;
    if (!Number.isFinite(t + x + y + z + r)) return;
    if (!this.n) return this.reset(t, x, y, z, r);
    const last = this._at(0);
    if (t <= last.t) return;
    const gap = t - last.t, dist = Math.hypot(x - last.x, z - last.z) + Math.abs(y - last.y);
    if (dist > Math.max(6, gap * 0.02)) return this.reset(t, x, y, z, r); // teleport
    this.v = dist / gap * 1000;
    if (gap < 1600 || (went && gap < 3700)) this.interval += (gap - this.interval) * 0.25;
    // "changed only": a long silence means it stood still, so pretend the old pose was repeated just now.
    else { const li = Math.min(this.interval, 1000); this._put(t - li, last.x, last.y, last.z, last.r); }
    this._put(t, x, y, z, r);
  }

  /**
   * Writes this.x/y/z/rot for server time `now`. far: near the distance from which the server tells only once a second, or beyond it:
   * the delay grows before the messages get rare. A gap between the old and the new place is walked off, not jumped.
   */
  sample(now, dt, far = false) {
    if (!this.n) return;
    const x = this.x, y = this.y, z = this.z; this._sample(now, dt, far);
    const dx = this.x - x, dy = this.y - y, dz = this.z - z, d = Math.hypot(dx, dz), most = (this.v * 1.6 + 0.5) * dt;
    if (d > most && d < 4 && Math.abs(dy) < 1.5) { const k = most / d; this.x = x + dx * k; this.z = z + dz * k; this.y = y + dy * Math.max(k, Math.min(1, dt * 8)); }
  }
  _sample(now, dt, far) {
    const want = far ? Math.min(3800, Math.max(1250, this.interval * 1.25)) : Math.min(1300, Math.max(250, this.interval * 1.25));
    this.delay += Math.max(-dt * 120, Math.min(dt * 400, want - this.delay));
    const t = now - this.delay, newest = this._at(0);
    if (t >= newest.t || this.n === 1) {
      const p = this.n > 1 ? this._at(1) : newest, span = newest.t - p.t;
      const on = this.going ? Math.min(1200, Math.max(220, this.interval * 1.2)) : 220, ex = span > 0 ? Math.min(t - newest.t, on) / span : 0;
      const k = Math.max(0, ex);
      this.x = newest.x + (newest.x - p.x) * k; this.z = newest.z + (newest.z - p.z) * k; this.y = newest.y;
      // Overshoot is pulled back once the entity is known to be silent.
      if (t - newest.t > on) { const b = Math.min(1, (t - newest.t - on) / 250); this.x += (newest.x - this.x) * b; this.z += (newest.z - this.z) * b; }
      this.rot = newest.r;
      return;
    }
    for (let i = 0; i < this.n - 1; i++) {
      const b = this._at(i), a = this._at(i + 1);
      if (t >= a.t) {
        const k = (t - a.t) / Math.max(1, b.t - a.t);
        this.x = a.x + (b.x - a.x) * k; this.y = a.y + (b.y - a.y) * k; this.z = a.z + (b.z - a.z) * k;
        this.rot = a.r + wrapPi(b.r - a.r) * k;
        return;
      }
    }
    const o = this._at(this.n - 1);
    this.x = o.x; this.y = o.y; this.z = o.z; this.rot = o.r;
  }
}
