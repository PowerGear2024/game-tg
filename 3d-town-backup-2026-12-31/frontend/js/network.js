/**
 * Real WebSocket multiplayer client with exponential backoff auto-reconnect,
 * heartbeat ping/pong, authenticated REST helpers, and typed event dispatch.
 */

export class NetworkClient {
  constructor() {
    this.token = null;
    this.ws = null;
    this.handlers = new Map();
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.shouldReconnect = true;
    this.connected = false;
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, []);
    this.handlers.get(event).push(fn);
  }

  emit(event, payload) {
    const list = this.handlers.get(event);
    if (!list) return;
    for (const fn of list) fn(payload);
  }

  async authenticate(initData, devKey) {
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, devKey }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Auth failed' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const data = await res.json();
    this.token = data.token;
    return data;
  }

  async fetchLayout() {
    const res = await fetch('/api/world-layout');
    if (!res.ok) throw new Error('Failed to load shared world_layout.json');
    return res.json();
  }

  async fetchProfile(tgId) {
    const res = await fetch(`/api/profile/${tgId}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error('Profile unavailable');
    return res.json();
  }

  async fetchDmConversations() {
    const res = await fetch('/api/dm', {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data.conversations || [];
  }

  async fetchDmHistory(peerId) {
    const res = await fetch(`/api/dm/${peerId}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data.messages || [];
  }

  connect() {
    if (!this.token) return;
    this.shouldReconnect = true;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.host}/ws?token=${encodeURIComponent(this.token)}`;
    try {
      this.ws = new WebSocket(url);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.connected = true;
      this.reconnectAttempts = 0;
      this.emit('connection', { connected: true });
      this._startPing();
    });

    this.ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg && msg.type) {
        this.emit(msg.type, msg);
      }
    });

    this.ws.addEventListener('close', () => {
      this.connected = false;
      this._stopPing();
      this.emit('connection', { connected: false });
      if (this.shouldReconnect) this._scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      // Close handler triggers reconnect
    });
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping', t: Date.now() });
    }, 20000);
  }

  _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = Math.min(15000, 1000 * 2 ** Math.min(this.reconnectAttempts, 4));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  disconnect() {
    this.shouldReconnect = false;
    this._stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
