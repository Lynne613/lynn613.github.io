// Progress in this browser only: IndexedDB "p036-nho-tu". Answers are appended one at a time; memories and settings are
// kept beside them. A newer format is read but never written; unreadable data is kept as it is and saving stops.
// A second tab opens read-only. Backup: a JSON file; import replaces the progress and can be undone once.
import { replay, key } from './sched.js';

export const DB_NAME = 'p036-nho-tu';
export const FORMAT = 1;
export const APP = 'nho-tu';
const KINDS = new Set(['guess', 'quiz', 'recall', 'spell', 'extra']);
export const DEFAULTS = { newPerDay: 10, startLevel: 'A1', rate: 0.9, autoplay: true, showHan: true, typing: null,
  shortcuts: true, voice: null, allowOnline: false, skipped: [] }; // skipped: word ids ticked in the library, never changed in place

export function validRecord(r) {
  return !!r && typeof r.id === 'string' && typeof r.item === 'string' && (r.card === 'r' || r.card === 'p')
    && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 4 && Number.isFinite(r.time) && KINDS.has(r.kind)
    && typeof r.counted === 'boolean';
}

export function newID(time = Date.now()) {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `${time.toString(36)}-${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

const done = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const finished = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

/** Holds the page's write lock while it is open. Resolves false when another tab holds it. */
/**
 * Resolves true when this tab may write. steal: take the page over from another tab (that tab is told through onLost).
 * Web Locks where available, else a BroadcastChannel handshake.
 */
export function tabLock(name = DB_NAME, { steal = false, onLost = null } = {}) {
  if (globalThis.navigator?.locks?.request) {
    return new Promise(resolve => {
      navigator.locks.request(name, steal ? { steal: true } : { ifAvailable: true }, lock => {
        resolve(!!lock);
        return lock ? new Promise(() => {}) : undefined;
      }).catch(e => { if (e?.name === 'AbortError') onLost?.(); else resolve(true); });
    });
  }
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(true);
  return new Promise(resolve => {
    const channel = new BroadcastChannel(name);
    let mine = true;
    channel.onmessage = e => {
      if (e.data === 'here?' && mine) channel.postMessage('here');
      if (e.data === 'here' && !steal) mine = false;
      if (e.data === 'take' && mine) { mine = false; onLost?.(); }
    };
    channel.postMessage(steal ? 'take' : 'here?');
    setTimeout(() => resolve(mine), 250);
  });
}

function openDB(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('records', { keyPath: 'id' });
      db.createObjectStore('mems', { keyPath: 'k' });
      db.createObjectStore('kv', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('blocked'));
  });
}

export class Store {
  /** mode: ok | newer (made by a newer version: read only) | broken (unreadable: kept, not saved) | tab (another tab) | none (no storage) */
  static async open({ idb = globalThis.indexedDB, lock = tabLock } = {}) {
    const s = new Store();
    if (!idb) { s.mode = 'none'; return s; }
    try { s.db = await openDB(idb); } catch { s.mode = 'none'; return s; }
    await s.load();
    if (s.mode === 'ok' && !(await lock())) s.mode = 'tab';
    return s;
  }

  constructor() {
    this.mode = 'ok';
    this.records = [];
    this.mems = new Map();
    this.settings = { ...DEFAULTS };
    this.kv = {};
  }

  get writable() { return this.mode === 'ok'; }

  async load() {
    const tx = this.db.transaction(['records', 'mems', 'kv'], 'readonly');
    const [records, mems, kv] = await Promise.all([done(tx.objectStore('records').getAll()), done(tx.objectStore('mems').getAll()),
      done(tx.objectStore('kv').getAll())]);
    this.kv = Object.fromEntries(kv.filter(e => e.k !== 'undo').map(e => [e.k, e.v]));
    this.hasUndo = kv.some(e => e.k === 'undo');
    const format = this.kv.format ?? FORMAT;
    if (format > FORMAT) this.mode = 'newer';
    else if (!records.every(validRecord)) this.mode = 'broken';
    this.records = records.filter(validRecord).sort((a, b) => a.time - b.time);
    this.mems = new Map(mems.map(({ k, ...m }) => [k, m]));
    this.settings = { ...DEFAULTS, ...(this.kv.settings ?? {}) };
    if (this.mode === 'ok' && this.kv.format === undefined && records.length === 0) await this.setKV('format', FORMAT);
  }

  /** One answer and the card's new memory, in one transaction. */
  async add(rec, mem) {
    this.records.push(rec);
    if (mem) this.mems.set(key(rec.item, rec.card), mem);
    if (!this.writable) return false;
    const tx = this.db.transaction(['records', 'mems'], 'readwrite');
    tx.objectStore('records').add(rec);
    if (mem) tx.objectStore('mems').put({ k: key(rec.item, rec.card), ...mem });
    await finished(tx);
    return true;
  }

  async setKV(k, v) {
    this.kv[k] = v;
    if (!this.writable) return false;
    const tx = this.db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ k, v });
    await finished(tx);
    return true;
  }

  saveSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    return this.setKV('settings', this.settings);
  }

  /** What a backup file holds. */
  exportData(now = Date.now()) {
    return { app: APP, format: FORMAT, exported: new Date(now).toISOString(), records: this.records, settings: this.settings };
  }

  async markBackup(now = Date.now()) {
    await this.setKV('backup', { time: now, records: this.records.length });
  }

  /** Throws a message for the learner when the file cannot be used. */
  static check(data) {
    if (!data || data.app !== APP || !Array.isArray(data.records)) throw new Error('這不是這個網頁的備份檔。');
    if (data.format > FORMAT) throw new Error('這個備份來自比較新的版本，請先重新整理網頁。');
    if (!data.records.every(validRecord)) throw new Error('備份檔裡有看不懂的紀錄，沒有匯入。');
  }

  /** Replaces the progress with a backup. The current progress is kept once, so it can be restored. */
  async importData(data, { saveUndo = true } = {}) {
    Store.check(data);
    if (!this.writable) throw new Error('現在不能寫入進度。');
    const records = [...data.records].sort((a, b) => a.time - b.time);
    const mems = replay(records);
    const settings = { ...DEFAULTS, ...(data.settings ?? {}) };
    const tx = this.db.transaction(['records', 'mems', 'kv'], 'readwrite');
    const [rs, ms, kv] = ['records', 'mems', 'kv'].map(n => tx.objectStore(n));
    if (saveUndo) kv.put({ k: 'undo', v: this.exportData() });
    rs.clear();
    ms.clear();
    for (const r of records) rs.add(r);
    for (const [k, m] of mems) ms.put({ k, ...m });
    kv.put({ k: 'settings', v: settings });
    kv.put({ k: 'format', v: FORMAT });
    await finished(tx);
    this.records = records;
    this.mems = mems;
    this.settings = settings;
    this.hasUndo = saveUndo || this.hasUndo;
    return records.length;
  }

  async undoImport() {
    const tx = this.db.transaction('kv', 'readonly');
    const undo = await done(tx.objectStore('kv').get('undo'));
    if (!undo) return false;
    await this.importData(undo.v, { saveUndo: false });
    const del = this.db.transaction('kv', 'readwrite');
    del.objectStore('kv').delete('undo');
    await finished(del);
    this.hasUndo = false;
    return true;
  }

  /** Deletes all progress and settings in this browser. */
  async clear() {
    if (!this.writable) return false;
    const tx = this.db.transaction(['records', 'mems', 'kv'], 'readwrite');
    for (const n of ['records', 'mems', 'kv']) tx.objectStore(n).clear();
    tx.objectStore('kv').put({ k: 'format', v: FORMAT });
    await finished(tx);
    this.records = [];
    this.mems = new Map();
    this.settings = { ...DEFAULTS };
    this.kv = { format: FORMAT };
    this.hasUndo = false;
    return true;
  }
}
