/* ============================================================
   J Park Hotel — website announcements
   GET    /api/announcements            public: the notices showing today
   GET    /api/announcements/all        staff:  every notice, with status
   GET    /api/announcements/image/:id  public: one photo
   POST   /api/announcements            staff:  publish a notice
   PUT    /api/announcements/:id        staff:  change one
   DELETE /api/announcements/:id        staff:  remove one

   Any signed-in staff member may post: the people who know the pool is being
   repaired are not necessarily the admin.

   Egress / compute: the public list is read on every page view, so it goes
   through lib/changeClock.js (answered from memory until something is
   written), and photos are served with an immutable cache header plus a small
   in-memory cache — a photo id never gets new bytes.
   ============================================================ */
'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const changeClock = require('../lib/changeClock');
const { requireAuth } = require('../middleware/auth');
const A = require('../lib/announcements');

const router = express.Router();

function listRows() {
  return changeClock.readThrough('announcements:list', () => db.query(
    `SELECT id, content, image_ids, starts_on::text AS starts_on, ends_on::text AS ends_on,
            active, popup, created_by_name, updated_by_name, created_at, updated_at
       FROM site_announcements
      WHERE deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT 100`
  ).then((r) => r.rows));
}

/* ---- public ---- */
router.get('/', async (_req, res) => {
  try {
    const rows = await listRows();
    // The date test runs per request, on the hotel's calendar: the cached rows
    // don't change at midnight, but what is showing does.
    const today = A.hotelToday();
    res.set('Cache-Control', 'no-cache');
    res.json(rows.filter((r) => A.statusOf(r, today) === 'live').map(A.toPublic));
  } catch (e) {
    console.error('[announcements] public list', e);
    res.status(500).json({ error: 'Database error' });
  }
});

router.get('/all', requireAuth, async (_req, res) => {
  try {
    const rows = await listRows();
    const today = A.hotelToday();
    res.json(rows.map((r) => Object.assign(A.toPublic(r), {
      active: r.active,
      status: A.statusOf(r, today),
      createdByName: r.created_by_name,
      updatedByName: r.updated_by_name,
    })));
  } catch (e) {
    console.error('[announcements] staff list', e);
    res.status(500).json({ error: 'Database error' });
  }
});

/* ---- photos ---- */
const IMG_CACHE_BYTES = 15 * 1024 * 1024;
const imgCache = new Map(); // id -> { mime, data }
let imgCacheSize = 0;
function remember(id, img) {
  if (imgCache.has(id)) return;
  imgCache.set(id, img);
  imgCacheSize += img.data.length;
  for (const [k, v] of imgCache) {
    if (imgCacheSize <= IMG_CACHE_BYTES) break;
    imgCache.delete(k);
    imgCacheSize -= v.data.length;
  }
}
function forget(ids) {
  for (const id of ids) {
    const v = imgCache.get(id);
    if (v) { imgCacheSize -= v.data.length; imgCache.delete(id); }
  }
}

router.get('/image/:id', async (req, res) => {
  const id = String(req.params.id);
  if (!/^img_[a-f0-9]{32}$/.test(id)) return res.status(404).end();
  try {
    let img = imgCache.get(id);
    if (!img) {
      const { rows } = await db.query('SELECT mime, data FROM announcement_images WHERE id = $1', [id]);
      if (!rows.length) return res.status(404).end();
      img = rows[0];
      remember(id, img);
    }
    res.set({
      'Content-Type': img.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(img.data);
  } catch (e) {
    console.error('[announcements] image', e);
    res.status(500).end();
  }
});

/* ---- staff writes ---- */

/* Stores the new photos and returns the ordered id list. `images` items are
   { id } for one already on this notice, or { data: 'data:image/…' }. */
async function saveImages(client, plan) {
  const ids = [];
  for (const item of plan) {
    if (item.id) { ids.push(item.id); continue; }
    const id = 'img_' + crypto.randomBytes(16).toString('hex');
    await client.query('INSERT INTO announcement_images (id, mime, data) VALUES ($1, $2, $3)',
      [id, item.mime, item.data]);
    ids.push(id);
  }
  return ids;
}

async function write(req, res, existingId) {
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    let prior = null;
    if (existingId) {
      const { rows } = await client.query(
        'SELECT image_ids FROM site_announcements WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [existingId]);
      if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Not found' }); }
      prior = rows[0];
    }

    const parsed = A.parse(req.body || {}, prior ? prior.image_ids : []);
    if (parsed.error) { await client.query('ROLLBACK'); return res.status(400).json({ error: parsed.error, code: parsed.code }); }
    const v = parsed.value;
    const imageIds = await saveImages(client, v.images);
    const who = req.user.name || req.user.id;
    const id = existingId || 'ann_' + crypto.randomBytes(8).toString('hex');

    if (existingId) {
      await client.query(
        `UPDATE site_announcements
            SET content = $2, image_ids = $3, starts_on = $4, ends_on = $5,
                active = $6, popup = $7, updated_by_name = $8, updated_at = NOW()
          WHERE id = $1`,
        [id, JSON.stringify(v.content), imageIds, v.startsOn, v.endsOn, v.active, v.popup, who]);
      const dropped = prior.image_ids.filter((x) => !imageIds.includes(x));
      if (dropped.length) {
        await client.query('DELETE FROM announcement_images WHERE id = ANY($1::text[])', [dropped]);
        forget(dropped);
      }
    } else {
      await client.query(
        `INSERT INTO site_announcements
           (id, content, image_ids, starts_on, ends_on, active, popup, created_by_name, updated_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [id, JSON.stringify(v.content), imageIds, v.startsOn, v.endsOn, v.active, v.popup, who]);
    }
    await client.query('COMMIT');
    res.status(existingId ? 200 : 201).json({ ok: true, id });
  } catch (e) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    console.error('[announcements] save', e);
    res.status(500).json({ error: 'Database error' });
  } finally {
    if (client) client.release();
  }
}

router.post('/', requireAuth, (req, res) => write(req, res, null));
router.put('/:id', requireAuth, (req, res) => write(req, res, String(req.params.id)));

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      `UPDATE site_announcements SET deleted_at = NOW(), updated_by_name = $2, updated_at = NOW()
        WHERE id = $1 AND deleted_at IS NULL RETURNING image_ids`,
      [String(req.params.id), req.user.name || req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const ids = rows[0].image_ids || [];
    if (ids.length) {
      await db.query('DELETE FROM announcement_images WHERE id = ANY($1::text[])', [ids]);
      forget(ids);
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('[announcements] delete', e);
    res.status(500).json({ error: 'Database error' });
  }
});

module.exports = router;
