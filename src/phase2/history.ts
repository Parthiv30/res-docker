import { type Report, type ScanSource } from '../model';
import { reportMetrics } from './metrics';

export type Retention = { maxScans: number; maxDays: number; maxMiB: number };
export const defaultRetention: Retention = { maxScans: 25, maxDays: 30, maxMiB: 80 };
export type HistoryRow = Pick<Report, 'id' | 'pageUrl' | 'pageTitle' | 'hostname' | 'startedAt' | 'name' | 'status'> & {
  size: number; score?: number; issues: number; screenshots: number;
};
export type SavedScan = { report: Report; source?: ScanSource };
const DB = 'responsive-doctor-history';
const retentionKey = 'responsiveDoctorRetention';
let dbPromise: Promise<IDBDatabase> | undefined;

export function validRetention(value: Partial<Retention> | undefined): Retention {
  function limit(value: number | undefined, fallback: number, min: number, max: number) {
    return typeof value === 'number' && Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
  }
  return {
    maxScans: limit(value?.maxScans, defaultRetention.maxScans, 1, 100),
    maxDays: limit(value?.maxDays, defaultRetention.maxDays, 1, 365),
    maxMiB: limit(value?.maxMiB, defaultRetention.maxMiB, 5, 250),
  };
}

export function expiredRows(rows: HistoryRow[], retention: Retention, now = Date.now()) {
  const cutoff = now - retention.maxDays * 86_400_000;
  const budget = retention.maxMiB * 1_048_576;
  let bytes = 0;
  let kept = 0;
  return [...rows].sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id)).filter(row => {
    if (row.startedAt < cutoff || kept >= retention.maxScans || bytes + row.size > budget) return true;
    kept++;
    bytes += row.size;
    return false;
  }).map(row => row.id);
}

function database() {
  return dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('summaries', { keyPath: 'id' });
      request.result.createObjectStore('scans');
      request.result.createObjectStore('images');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); dbPromise = undefined; };
      db.onclose = () => { dbPromise = undefined; };
      resolve(db);
    };
    request.onerror = () => { dbPromise = undefined; reject(request.error); };
  });
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function write(effect: (transaction: IDBTransaction) => void) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['summaries', 'scans', 'images'], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('The history change could not be saved.'));
    try { effect(transaction); } catch (error) { transaction.abort(); reject(error); }
  });
}

function remove(transaction: IDBTransaction, id: string) {
  for (const name of ['summaries', 'scans']) transaction.objectStore(name).delete(id);
  transaction.objectStore('images').delete(IDBKeyRange.bound([id], [id, []], false, true));
}

function prune(transaction: IDBTransaction, retention: Retention) {
  const request = transaction.objectStore('summaries').getAll();
  request.onsuccess = () => {
    for (const id of expiredRows(request.result as HistoryRow[], retention)) remove(transaction, id);
  };
}

export async function getRetention() {
  return validRetention((await chrome.storage.local.get(retentionKey))[retentionKey] as Retention | undefined);
}

export async function setRetention(input: Retention) {
  const retention = validRetention(input);
  await chrome.storage.local.set({ [retentionKey]: retention });
  await write(transaction => prune(transaction, retention));
}

export async function listHistory() {
  const retention = await getRetention();
  await write(transaction => prune(transaction, retention));
  const db = await database();
  const values = await read(db.transaction('summaries').objectStore('summaries').getAll()) as HistoryRow[];
  return values.sort((a, b) => b.startedAt - a.startedAt);
}

export async function loadHistory(id: string) {
  const db = await database();
  return await read(db.transaction('scans').objectStore('scans').get(id)) as SavedScan | undefined;
}

export async function historyImage(id: string, key: string) {
  const db = await database();
  return await read(db.transaction('images').objectStore('images').get([id, key])) as Blob | undefined;
}

export async function saveHistory(report: Report, source?: ScanSource) {
  if (report.status === 'running' || !report.results.length) throw new Error('Wait for a completed viewport before saving.');
  const retention = await getRetention();
  const keys = report.results.flatMap(entry => entry.screenshot ? [entry.screenshot] : []);
  const existing = await Promise.all(keys.map(async key => {
    const data = (await chrome.storage.session.get(key))[key];
    if (typeof data === 'string' && data.startsWith('/9j/')) {
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      return [key, new Blob([bytes], { type: 'image/jpeg' })] as const;
    }
    const blob = await historyImage(report.id, key);
    return blob ? [key, blob] as const : undefined;
  }));
  const images = existing.filter(entry => entry !== undefined);
  const saved = { ...report, historyError: undefined,
    results: report.results.map(result => result.screenshot && !images.some(([key]) => key === result.screenshot)
      ? { ...result, screenshot: undefined, screenshotNote: 'The screenshot was unavailable when this scan was saved.' } : result) };
  const size = new TextEncoder().encode(JSON.stringify(saved)).length + images.reduce((total, [, blob]) => total + blob.size, 0);
  if (size > retention.maxMiB * 1_048_576) throw new Error('This report exceeds the local history size limit.');
  if (report.startedAt < Date.now() - retention.maxDays * 86_400_000) throw new Error('This report is older than the configured retention.');
  const { id, pageUrl, pageTitle, hostname, startedAt, name, status } = saved;
  const metrics = reportMetrics(saved);
  const row: HistoryRow = { id, pageUrl, pageTitle, hostname, startedAt, name, status, size,
    screenshots: images.length, score: metrics.score, issues: metrics.issues };
  await write(transaction => {
    const summaries = transaction.objectStore('summaries');
    const previous = summaries.get(id);
    previous.onsuccess = () => {
      const name = (previous.result as HistoryRow | undefined)?.name ?? row.name;
      remove(transaction, id);
      summaries.put({ ...row, name });
      transaction.objectStore('scans').put({ report: { ...saved, name }, source }, id);
      for (const [key, blob] of images) transaction.objectStore('images').put(blob, [id, key]);
      prune(transaction, retention);
    };
  });
}

export async function renameHistory(id: string, input: string) {
  const name = input.trim().slice(0, 100) || undefined;
  await write(transaction => {
    const records = transaction.objectStore('scans');
    const summaries = transaction.objectStore('summaries');
    const request = records.get(id);
    request.onsuccess = () => {
      const record = request.result as SavedScan | undefined;
      if (!record) return;
      record.report.name = name;
      records.put(record, id);
      const summary = summaries.get(id);
      summary.onsuccess = () => { if (summary.result) summaries.put({ ...summary.result, name }); };
    };
  });
}

export const deleteHistory = (id: string) => write(transaction => remove(transaction, id));
export const clearHistory = () => write(transaction => {
  for (const name of ['summaries', 'scans', 'images']) transaction.objectStore(name).clear();
});
