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
   The 20-minute idle timeout used to be enforced by an UPDATE on every token
   refresh — every 15 minutes, for every open console, all night. Each one
   woke the database (Neon bills awake time, and sleeps only after 5 quiet
   minutes), so a front-desk screen left on kept it awake around the clock
   and used up the Free plan's month in 17 days.

   Now this process tracks each session it has seen:
     idleExpiresAt  exact 20-minute idle deadline, slid on every refresh —
                    enforced HERE, to the second, exactly as before;
     lastSeenAt     last refresh, for Account Logs;
     persistedAt    when staff_sessions last heard about it.
   The row is written back in one batched UPDATE (flush) only when the
   database is already awake for some other reason, or at the latest every
   PERSIST_EVERY_MIN — so an idle night costs one wake an hour instead of
   four per console.

   Because the row can lag by up to PERSIST_EVERY_MIN, the row's expires_at is
   written with that much slack (DB_IDLE_HORIZON_MIN). It is only consulted
   for a session this process has never seen — i.e. the first refresh after a
   restart/deploy — so that an active console isn't logged out by a deploy.
   A session this process HAS seen go idle is refused outright (see
   slideIdle), never re-admitted through the slack. */
const IDLE_MIN = 20;
const PERSIST_EVERY_MIN = 60;
const DB_IDLE_HORIZON_MIN = IDLE_MIN + PERSIST_EVERY_MIN;
// Piggyback on an already-awake database, but not on every single refresh.
const WARM_FLUSH_MIN_GAP_MS = 2 * 60 * 1000;

const live = new Map();          // jti -> { idleExpiresAt, lastSeenAt, persistedAt, dirty }
const lastActivity = new Map();  // jti -> ms of its last authenticated API request

// Called on every authenticated request (middleware/auth.js). Memory only.
function touch(jti) {
  if (jti) lastActivity.set(jti, Date.now());
}
function lastActivityAt(jti) {
  return lastActivity.get(jti) || 0;
}

// The row was just written with a fresh deadline (login, or a refresh that
// went to the database).
function notePersisted(jti) {
  if (!jti) return;
  const now = Date.now();
  live.set(jti, { idleExpiresAt: now + IDLE_MIN * 60000, lastSeenAt: now, persistedAt: now, dirty: false });
}

/* 'unknown' → this process has never seen the session; ask the database.
   'expired' → seen, and idle past the deadline; refuse.
   'ok'      → seen and live; the deadline has been slid, nothing written. */
function slideIdle(jti) {
  const s = live.get(jti);
  if (!s) return 'unknown';
  const now = Date.now();
  if (s.idleExpiresAt <= now) { live.delete(jti); return 'expired'; }
  s.idleExpiresAt = now + IDLE_MIN * 60000;
  s.lastSeenAt = now;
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
            expires_at   = v.seen + interval '${DB_IDLE_HORIZON_MIN} minutes'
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
  slideIdle,
  liveLastSeen,
  maybeFlush,
  IDLE_MIN,
  DB_IDLE_HORIZON_MIN,
  isBanned,
  banIp,
  unbanIp,
  hydrate,
  blockBannedIp,
};
