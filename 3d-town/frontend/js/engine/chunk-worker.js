// @ts-check
/**
 * Main-thread client wrapper for the CityStream Chunk Web Worker.
 * Automatically disables itself (available = false) in environments without Web Workers or on fatal worker errors.
 */

/** @typedef {import('../types.js').ChunkWorkerRequest} ChunkWorkerRequest */
/** @typedef {import('../types.js').ChunkWorkerResponse} ChunkWorkerResponse */

export class ChunkWorkerClient {
  constructor() {
    /** @type {boolean} */ this.available = false;
    /** @type {Worker | null} */ this._worker = null;
    /** @type {number} */ this._seq = 1;
    /** @type {Map<number, { resolve: (res: ChunkWorkerResponse) => void, reject: (err: Error) => void }>} */
    this._pending = new Map();

    if (typeof Worker !== 'function') return;
    try {
      const worker = new Worker(new URL('./chunk.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (ev) => this._onMessage(ev.data);
      worker.onerror = (ev) => this._fail(new Error(ev?.message || 'chunk worker error'));
      worker.onmessageerror = () => this._fail(new Error('chunk worker messageerror'));
      this._worker = worker;
      this.available = true;
    } catch {
      this._worker = null;
      this.available = false;
    }
  }

  /** @param {ChunkWorkerResponse} data */
  _onMessage(data) {
    const entry = this._pending.get(data?.id);
    if (!entry) return;
    this._pending.delete(data.id);
    if (data.ok) entry.resolve(data);
    else entry.reject(new Error(data.error || 'chunk worker failed'));
  }

  /** @param {Error} err */
  _fail(err) {
    this.available = false;
    const w = this._worker;
    this._worker = null;
    try { w?.terminate(); } catch { /* ignore */ }
    for (const entry of this._pending.values()) entry.reject(err);
    this._pending.clear();
  }

  /**
   * @param {ChunkWorkerRequest} req
   * @returns {Promise<ChunkWorkerResponse>}
   */
  prepare(req) {
    if (!this.available || !this._worker) {
      return Promise.reject(new Error('chunk worker unavailable'));
    }
    const id = this._seq++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      try {
        /** @type {Worker} */ (this._worker).postMessage({ ...req, id });
      } catch (err) {
        this._pending.delete(id);
        const e = err instanceof Error ? err : new Error(String(err));
        this._fail(e);
        reject(e);
      }
    });
  }

  dispose() {
    this._fail(new Error('chunk worker disposed'));
  }
}
