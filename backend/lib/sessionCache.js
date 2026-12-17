/* ============================================================
   J Park Hotel — in-memory session revocation / IP-ban cache
   ------------------------------------------------------------
   Backs middleware/auth.js's per-request session checks with two
   Sets instead of a per-request DB query — same philosophy as
   lib/rateLimit.js's in-memory Map, and correctness-exact rather
   than eventually-consistent: every route that revokes a session
   or bans an IP updates these Sets in the same request that writes
   the DB row, so there is no propagation-delay window. Matches
   rateLimit.js's documented "single-instance Render deployment"
   assumption — would need a shared store (Redis, or a DB check)
   only if this app ever ran across multiple instances.

   hydrate() must run once at boot (after migrate() resolves) so a
   process restart never "un-revokes" a session or "un-bans" an IP
   that was only tracked in memory.
   ============================================================ */
'use strict';

const db = require('../db');
const changeClock = require('./changeClock');
const { normalizeIp } = require('./ip');

const revokedJti = new Set();
const bannedIps = new Set();

function isRevoked(jti) {
  return !!jti && revokedJti.has(jti);
}
function markRevoked(jti) {
  if (!jti) return;
  revokedJti.add(jti);
  live.delete(jti);
  lastActivity.delete(jti);
}

/* ── Session liveness, kept in memory (added 2026-11-22) ─────────────────
   Every token refresh used to UPDATE staff_sessions — every 15 minutes, for
   every open console, all night. Each one woke the database (Neon bills awake
   time, and sleeps only after 5 quiet minutes), so a front-desk screen left
   on kept it awake around the clock and used up the Free plan's month in 17
   days.

   Now this process tracks each session it has seen:
     lastSeenAt   last refresh, for Account Logs and least-recently-used
                  eviction at login;
     persistedAt  when staff_sessions last heard about it.
   The row is written back in one batched UPDATE (flush) only when the
   database is already awake for some other reason, or at the latest every
   PERSIST_EVERY_MIN — so an idle night costs one wake an hour, not four per
   console.

   There is no idle timeout (removed 2026-12-18 at the hotel's request — see
   routes/auth.js): a session lasts until it is signed out, revoked, banned,
   or its device goes SESSION_DAYS without opening the console. What this
   process remembers is therefore only an optimisation; a session it has
   never seen (first refresh after a deploy) is looked up in the database. */
const SESSION_DAYS = Number(process.env.STAFF_SESSION_DAYS) || 30;
const PERSIST_EVERY_MIN = 60;
// Piggyback on an already-awake database, but not on every single refresh.
const WARM_FLUSH_MIN_GAP_MS = 2 * 60 * 1000;

const live = new Map();          // jti -> { lastSeenAt, persistedAt, dirty }
const lastActivity = new Map();  // jti -> ms of its last authenticated API request

// Called on every authenticated request (middleware/auth.js). Memory only.
function touch(jti) {
  if (jti) lastActivity.set(jti, Date.now());
}
function lastActivityAt(jti) {
  return lastActivity.get(jti) || 0;
}

// The row was just written (login, or a refresh that went to the database).
function notePersisted(jti) {
  if (!jti) return;
  const now = Date.now();
  live.set(jti, { lastSeenAt: now, persistedAt: now, dirty: false });
}

/* 'unknown' → this process has never seen the session; ask the database.
   'ok'      → seen and not revoked; stamped in memory, nothing written. */
function noteRefresh(jti) {
  const s = live.get(jti);
  if (!s) return 'unknown';
  s.lastSeenAt = Date.now();
  s.dirty = true;
  return 'ok';
}

function liveLastSeen(jti) {
  const s = live.get(jti);
  return Math.max(s ? s.lastSeenAt : 0, lastActivityAt(jti));
}

let flushing = null;
/* Write deferred last-seen stamps back, in ONE statement. `force` is for
   shutdown; otherwise only when the database is already awake or a row has
   gone PERSIST_EVERY_MIN without being written. Never throws. */
function maybeFlush({ force = false } = {}) {
  if (flushing) return flushing;
  const now = Date.now();
  const warm = changeClock.isWarm();
  const dirty = [];
  let due = force;
  for (const [jti, s] of live) {
    if (!s.dirty) continue;
    dirty.push([jti, s]);
    if (now - s.persistedAt >= PERSIST_EVERY_MIN * 60000) due = true;
    else if (warm && now - s.persistedAt >= WARM_FLUSH_MIN_GAP_MS) due = true;
  }
  if (!due || !dirty.length) return Promise.resolve(0);

  const jtis = dirty.map(([jti]) => jti);
  const seen = dirty.map(([, s]) => new Date(s.lastSeenAt).toISOString());
  flushing = db.query(
    `UPDATE staff_sessions s
        SET last_seen_at = v.seen,
            expires_at   = v.seen + interval '${SESSION_DAYS} days'
       FROM (SELECT unnest($1::varchar[]) AS jti, unnest($2::timestamptz[]) AS seen) v
      WHERE s.jti = v.jti AND s.revoked_at IS NULL`,
    [jtis, seen]
  ).then(() => {
    const at = Date.now();
    for (const [, s] of dirty) { s.persistedAt = at; s.dirty = false; }
    return dirty.length;
  }).catch((e) => {
    console.error('[sessionCache] flush failed (will retry on the next refresh):', e.message || e);
    return 0;
  }).finally(() => { flushing = null; });
  return flushing;
}

// Forget sessions nobody has used for a day, so the maps can't grow forever.
function prune() {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  for (const [jti, s] of live) if (!s.dirty && s.lastSeenAt < cutoff) live.delete(jti);
  for (const [jti, at] of lastActivity) if (at < cutoff) lastActivity.delete(jti);
}
const pruneTimer = setInterval(prune, 60 * 60 * 1000);
if (typeof pruneTimer.unref === 'function') pruneTimer.unref();

function isBanned(ip) {
  return bannedIps.has(normalizeIp(ip));
}
function banIp(ip) {
  const n = normalizeIp(ip);
  if (n) bannedIps.add(n);
}
function unbanIp(ip) {
  bannedIps.delete(normalizeIp(ip));
}

async function hydrate() {
  try {
    const { rows: revoked } = await db.query(
      'SELECT jti FROM staff_sessions WHERE revoked_at IS NOT NULL'
    );
    revoked.forEach((r) => revokedJti.add(r.jti));

    const { rows: banned } = await db.query('SELECT ip FROM banned_ips');
    banned.forEach((r) => bannedIps.add(normalizeIp(r.ip)));

    console.log(
      `[sessionCache] hydrated ${revokedJti.size} revoked session(s), ${bannedIps.size} banned IP(s)`
    );
  } catch (e) {
    console.error('[sessionCache] hydrate failed:', e);
  }
}

// Mounted only on /api/auth and /api/sessions (see server.js) — a banned IP
// is blocked from the staff console entirely, but never from guest-facing
// routes (booking, chat, OTA webhooks), so a shared/NAT'd IP banned for a
// bad staff-login attempt can never also block a real guest.
function blockBannedIp(req, res, next) {
  if (req.method === 'OPTIONS') return next(); // never block CORS preflight
  if (isBanned(req.ip)) return res.status(403).json({ error: 'Forbidden' });
  next();
}

module.exports = {
  isRevoked,
  markRevoked,
  touch,
  lastActivityAt,
  notePersisted,
  noteRefresh,
  liveLastSeen,
  maybeFlush,
  SESSION_DAYS,
  isBanned,
  banIp,
  unbanIp,
  hydrate,
  blockBannedIp,
};
