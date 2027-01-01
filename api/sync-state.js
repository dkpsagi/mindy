import crypto from 'node:crypto';
import { get, put } from '@vercel/blob';

function normalizeCode(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').trim();
  return clean.length >= 6 && clean.length <= 64 ? clean : null;
}

function roomPath(code) {
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  return `rooms/${hash}.json`;
}

function toTs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const TASK_TYPES = new Set(['oneoff', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly']);
const LIST_KEYS = new Set([
  'carry_office', 'carry_hike', 'carry_travel',
  'room_bedroom', 'room_living', 'room_bag',
  'imp_products', 'imp_devices', 'imp_notes', 'imp_people', 'imp_places', 'imp_locations'
]);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

function mergeTombstones(a, b) {
  const out = {};
  for (const src of [a, b]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > (out[id] || 0)) out[id] = t;
    }
  }
  return out;
}

function mergeRooms(remote, local) {
  const r = remote && typeof remote === 'object' ? remote : {};
  const l = local && typeof local === 'object' ? local : {};
  const now = Date.now();

  // Merge task deletion tombstones
  const deletedTaskIds = {};
  for (const src of [r.deletedTaskIds, l.deletedTaskIds]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > (deletedTaskIds[id] || 0)) deletedTaskIds[id] = t;
    }
  }

  // Merge tasks (union by id, newest updatedAt wins, respect tombstones)
  const taskMap = new Map();
  for (const list of [r.tasks, l.tasks]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!raw || !raw.id || !raw.name) continue;
      const id = String(raw.id);
      const item = {
        id,
        name: String(raw.name).slice(0, 80),
        emoji: String(raw.emoji || '📌').slice(0, 8),
        type: TASK_TYPES.has(raw.type) ? raw.type : 'oneoff',
        onlyDate: raw.onlyDate ? String(raw.onlyDate).slice(0, 10) : undefined,
        startDate: isDay(raw.startDate) ? String(raw.startDate) : undefined,
        time: /^\d{2}:\d{2}$/.test(String(raw.time || '')) ? String(raw.time) : '09:00',
        hasTimer: Boolean(raw.hasTimer),
        updatedAt: toTs(raw.updatedAt)
      };
      const prev = taskMap.get(id);
      if (!prev || item.updatedAt >= prev.updatedAt) {
        taskMap.set(id, item);
      }
    }
  }
  const tasks = [];
  for (const [id, task] of taskMap.entries()) {
    const delTs = deletedTaskIds[id] || 0;
    if (delTs > 0 && delTs >= task.updatedAt) continue;
    tasks.push(task);
  }

  // Merge completions using lastDoneTs vs unmarkedAt timestamps
  const lastDoneTs = {};
  const unmarkedAt = {};
  for (const src of [r.lastDoneTs, l.lastDoneTs]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > (lastDoneTs[id] || 0)) lastDoneTs[id] = t;
    }
  }
  for (const src of [r.unmarkedAt, l.unmarkedAt]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > (unmarkedAt[id] || 0)) unmarkedAt[id] = t;
    }
  }
  const completions = {};
  const allCompIds = new Set([
    ...Object.keys(r.completions || {}),
    ...Object.keys(l.completions || {})
  ]);
  for (const id of allCompIds) {
    const doneTs = lastDoneTs[id] || 0;
    const unTs = unmarkedAt[id] || 0;
    if (unTs > doneTs) continue;
    const rDay = r.completions && r.completions[id];
    const lDay = l.completions && l.completions[id];
    if (lDay && rDay) {
      completions[id] = lDay >= rDay ? String(lDay) : String(rDay);
    } else if (lDay || rDay) {
      completions[id] = String(lDay || rDay);
    }
  }

  // Merge active snoozes (keep latest)
  const snoozedUntil = {};
  for (const src of [r.snoozedUntil, l.snoozedUntil]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > now - 3600 * 1000 && t > (snoozedUntil[id] || 0)) {
        snoozedUntil[id] = t;
      }
    }
  }

  // Merge history log (dedup by date::taskId)
  const histMap = new Map();
  for (const list of [r.historyLog, l.historyLog]) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || !e.date || !e.taskId) continue;
      const key = `${e.date}::${e.taskId}`;
      const ts = toTs(e.ts);
      const prev = histMap.get(key);
      if (!prev || ts >= prev.ts) {
        histMap.set(key, {
          date: String(e.date).slice(0, 10),
          taskId: String(e.taskId),
          name: String(e.name || e.taskId).slice(0, 80),
          emoji: String(e.emoji || '✓').slice(0, 8),
          ts
        });
      }
    }
  }
  const historyLog = Array.from(histMap.values())
    .filter((e) => !((unmarkedAt[e.taskId] || 0) > e.ts))
    .sort((a, b) => a.ts - b.ts)
    .slice(-2000);

  // Merge groceries + tombstones
  const deletedGroceryIds = {};
  for (const src of [r.deletedGroceryIds, l.deletedGroceryIds]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const t = toTs(ts);
      if (t > (deletedGroceryIds[id] || 0)) deletedGroceryIds[id] = t;
    }
  }
  const grocMap = new Map();
  for (const list of [r.groceries, l.groceries]) {
    if (!Array.isArray(list)) continue;
    for (const g of list) {
      if (!g || !g.id || !g.name) continue;
      const id = String(g.id);
      const item = {
        id,
        name: String(g.name).slice(0, 80),
        done: Boolean(g.done),
        updatedAt: toTs(g.updatedAt)
      };
      const prev = grocMap.get(id);
      if (!prev || item.updatedAt >= prev.updatedAt) grocMap.set(id, item);
    }
  }
  const groceries = [];
  for (const [id, g] of grocMap.entries()) {
    const delTs = deletedGroceryIds[id] || 0;
    if (delTs > 0 && delTs >= g.updatedAt) continue;
    groceries.push(g);
  }

  // Merge skips ({ id: { day, ts } }): newest wins, dropped when reopened afterwards
  const skips = {};
  for (const src of [r.skips, l.skips]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, v] of Object.entries(src)) {
      if (!v || !isDay(v.day)) continue;
      const ts = toTs(v.ts);
      if ((unmarkedAt[id] || 0) > ts) continue;
      if (!skips[id] || ts >= skips[id].ts) skips[id] = { day: String(v.day), ts };
    }
  }

  // Merge lists (carry / kept-at / important): union by item id, newest wins, respect tombstones
  const deletedListItemIds = mergeTombstones(r.deletedListItemIds, l.deletedListItemIds);
  const lists = {};
  for (const key of LIST_KEYS) {
    const map = new Map();
    for (const src of [r.lists, l.lists]) {
      const arr = src && typeof src === 'object' ? src[key] : null;
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (!it || !it.id || !it.name) continue;
        const item = {
          id: String(it.id).slice(0, 64),
          name: String(it.name).slice(0, 80),
          note: String(it.note || '').slice(0, 160),
          done: Boolean(it.done),
          updatedAt: toTs(it.updatedAt)
        };
        const prev = map.get(item.id);
        if (!prev || item.updatedAt >= prev.updatedAt) map.set(item.id, item);
      }
    }
    const items = [...map.values()].filter((it) => !(deletedListItemIds[it.id] && deletedListItemIds[it.id] >= it.updatedAt));
    if (items.length) lists[key] = items.slice(0, 300);
  }

  return {
    tasks,
    skips,
    lists,
    deletedListItemIds,
    completions,
    lastDoneTs,
    unmarkedAt,
    snoozedUntil,
    historyLog,
    groceries,
    deletedTaskIds,
    deletedGroceryIds,
    serverTs: now
  };
}

async function readRoom(pathname) {
  try {
    const res = await get(pathname, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await new Response(res.stream).text();
    if (!text) return null;
    return JSON.parse(text);
  } catch (err) {
    if (err && (err.name === 'BlobNotFoundError' || /not found|404/i.test(String(err.message || '')))) {
      return null;
    }
    throw err;
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const code = normalizeCode(req.query?.code);
    if (!code) {
      return res.status(400).json({ error: 'Invalid or missing sync code (min 6 characters).' });
    }
    try {
      const data = await readRoom(roomPath(code));
      if (!data) {
        return res.status(200).json({ exists: false, state: null, serverTs: Date.now() });
      }
      return res.status(200).json({ exists: true, state: data, serverTs: Date.now() });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Failed to read sync state.' });
    }
  }

  if (req.method === 'POST') {
    const body = req.body || {};
    const code = normalizeCode(body.code);
    if (!code) {
      return res.status(400).json({ error: 'Invalid or missing sync code (min 6 characters).' });
    }
    if (!body.state || typeof body.state !== 'object') {
      return res.status(400).json({ error: 'Missing state object.' });
    }
    try {
      const path = roomPath(code);
      const remote = await readRoom(path);
      const merged = mergeRooms(remote, body.state);
      await put(path, JSON.stringify(merged), {
        access: 'private',
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: 'application/json'
      });
      return res.status(200).json({ ok: true, state: merged, serverTs: merged.serverTs });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Failed to save sync state.' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
