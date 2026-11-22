/* ============================================================
   J Park Hotel — "has anything changed?" without asking the database
   ------------------------------------------------------------
   WHY THIS EXISTS
   Neon bills the time the database is AWAKE, not the work it does. It falls
   asleep after 5 quiet minutes, and any query at all wakes it for at least
   another 5. The staff console asks four to eight questions every 10 seconds
   for as long as it is on screen — and a front-desk PC shows it all day and
   all night. So the database never slept: in November 2026 the Neon graph was
   a flat line through 3 AM with CPU at zero, and the Free plan's 100 CU-hour
   month ran out on the 17th. Nothing was being done; it was only being ASKED.

   THE IDEA
   Every change to the data goes through this one server process (Render
   Starter, a single instance). So the process can keep a counter — the
   "clock" — that moves on every write, and remember the answer to each read
   together with the clock value it was read at. A poll that arrives while the
   clock hasn't moved gets the remembered answer, and Postgres is never
   contacted. The console still sees a change within one poll (the write moves
   the clock, so the next read goes to the database), but an idle night costs
   nothing and Neon goes back to sleep.

   CORRECTNESS RULES (read before changing anything here)
   1. Every statement that is not a plain read moves the clock — when it
      STARTS and again when it FINISHES. Bumping at the finish is what makes
      this safe: a read that began before a commit landed holds the older
      clock value, so its answer is thrown away the next time it is asked
      for. Bumping at the start covers a read that begins mid-write.
      BEGIN / COMMIT / ROLLBACK count as writes, so a transaction's commit
      always invalidates whatever was read while it was open.
   2. When in doubt a statement is a WRITE. A false "write" only costs one
      real query; a false "read" would serve stale data. isWriteSql() leans
      that way on purpose (SELECT ... FOR UPDATE, nextval(), etc.).
   3. Nothing is cached during the first WARMUP_MS after the process starts.
      During a Render deploy the old instance keeps serving for a short while
      and its writes never reach THIS process's clock; waiting it out means
      no answer is remembered from that blind window.
   4. Every remembered answer expires after MAX_AGE_MS no matter what, so a
      change made outside this process (someone editing rows in the Neon
      console) shows up within a few hours even if nothing else is written.
   5. Remembered values are SHARED between callers. Route code must treat
      what readThrough() returns as read-only (map it into new objects; never
      mutate rows in place).
   ============================================================ */
'use strict';

const WARMUP_MS = Number(process.env.CHANGE_CLOCK_WARMUP_MS) || 5 * 60 * 1000;
const MAX_AGE_MS = Number(process.env.CHANGE_CLOCK_MAX_AGE_MS) || 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;
// Neon suspends after 5 idle minutes; anything inside 4 is safely still awake.
const WARM_WINDOW_MS = 4 * 60 * 1000;

const startedAt = Date.now();
let clock = 0;
let lastQueryAt = 0;
const cache = new Map(); // key -> { at, version, promise }
const stats = { hits: 0, misses: 0, writes: 0 };

// Tests (and only tests) may switch the warm-up off.
let warmupOverride = null;

/* Is this SQL anything other than a pure read? Leading comments and
   whitespace are skipped; then:
     SELECT / SHOW / EXPLAIN / VALUES / TABLE  → read, unless it locks rows or
                                                 draws from a sequence
     WITH                                      → read, unless any data-
                                                 modifying keyword appears
     anything else                             → write                       */
const LOCKING_OR_SIDE_EFFECT = /\bfor\s+(no\s+key\s+)?(update|share|key\s+share)\b|\bnextval\s*\(|\bsetval\s*\(|\bpg_advisory|\bset_config\s*\(|\bpg_notify\s*\(/i;
const MODIFYING = /\b(insert|update|delete|merge|truncate)\b/i;

function stripLeading(sql) {
  let s = String(sql || '');
  for (;;) {
    const t = s.replace(/^\s+/, '');
    if (t.startsWith('--')) { const nl = t.indexOf('\n'); s = nl < 0 ? '' : t.slice(nl + 1); continue; }
    if (t.startsWith('/*')) { const end = t.indexOf('*/'); s = end < 0 ? '' : t.slice(end + 2); continue; }
    return t;
  }
}

// Comments are dropped before looking for keywords: several of this app's
// queries carry long explanatory comments, and a word like "update" inside
// one must not turn a read into a write (which would silently disable caching
// for that endpoint).
function stripComments(sql) {
  return String(sql || '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

function isWriteSql(sql) {
  const s = stripComments(stripLeading(sql));
  const m = /^\(*\s*([a-z]+)/i.exec(s);
  if (!m) return true;
  const kw = m[1].toLowerCase();
  if (kw === 'select' || kw === 'show' || kw === 'explain' || kw === 'values' || kw === 'table') {
    return LOCKING_OR_SIDE_EFFECT.test(s);
  }
  if (kw === 'with') return MODIFYING.test(s) || LOCKING_OR_SIDE_EFFECT.test(s);
  return true;
}

function bump() {
  clock += 1;
  stats.writes += 1;
}

function noteQuery() {
  lastQueryAt = Date.now();
}

/* Has THIS process talked to the database recently enough that it is
   certainly still awake? Used to piggyback deferrable writes (session
   last-seen stamps) on a wake someone else already paid for. */
function isWarm() {
  return lastQueryAt > 0 && Date.now() - lastQueryAt < WARM_WINDOW_MS;
}

function warmingUp() {
  if (warmupOverride !== null) return warmupOverride;
  return Date.now() - startedAt < WARMUP_MS;
}

/* Wraps a pg Client so every statement it runs is classified and timed.
   Installed once per physical connection from db.js (pool 'connect' event),
   which covers pool.query() and pool.connect() transactions alike — pool.query
   runs on a pooled client internally, in callback form, so all three shapes
   (callback, promise, submittable) are handled. */
function instrument(client) {
  if (!client || client.__changeClock) return client;
  const orig = client.query;
  client.__changeClock = true;
  client.query = function instrumentedQuery(...args) {
    const cfg = args[0];
    const text = typeof cfg === 'string' ? cfg : (cfg && typeof cfg.text === 'string' ? cfg.text : '');
    noteQuery();
    if (!isWriteSql(text)) return orig.apply(this, args);

    bump();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      noteQuery();
      bump();
    };

    const last = args.length - 1;
    if (last >= 0 && typeof args[last] === 'function') {
      const cb = args[last];
      args[last] = function (...r) { finish(); return cb.apply(this, r); };
      return orig.apply(this, args);
    }
    if (cfg && typeof cfg === 'object' && typeof cfg.callback === 'function') {
      const cb = cfg.callback;
      cfg.callback = function (...r) { finish(); return cb.apply(this, r); };
      return orig.apply(this, args);
    }
    const ret = orig.apply(this, args);
    if (ret && typeof ret.then === 'function') ret.then(finish, finish);
    else if (ret && typeof ret.once === 'function') { ret.once('end', finish); ret.once('error', finish); }
    else finish();
    return ret;
  };
  return client;
}

/* The one way routes read through the clock.

   readThrough('chat:all', () => db.query(...).then(r => r.rows))

   Returns the remembered value if nothing has been written since it was read
   (and it is younger than MAX_AGE_MS); otherwise runs the loader. Concurrent
   callers for the same key share one in-flight query. A failed load is never
   remembered. */
async function readThrough(key, loader) {
  if (warmingUp()) return loader();

  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.version === clock && now - hit.at < MAX_AGE_MS) {
    stats.hits += 1;
    // Refresh recency so the size bound evicts the least-recently-used.
    cache.delete(key);
    cache.set(key, hit);
    return hit.promise;
  }

  stats.misses += 1;
  const entry = { at: now, version: clock, promise: null };
  entry.promise = Promise.resolve().then(loader);
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);

  try {
    return await entry.promise;
  } catch (e) {
    if (cache.get(key) === entry) cache.delete(key);
    throw e;
  }
}

function snapshot() {
  return {
    clock,
    entries: cache.size,
    hits: stats.hits,
    misses: stats.misses,
    warm: isWarm(),
    warmingUp: warmingUp(),
  };
}

/* Test hooks — not for application code. */
function _reset({ warmup = null } = {}) {
  clock = 0;
  lastQueryAt = 0;
  cache.clear();
  stats.hits = 0; stats.misses = 0; stats.writes = 0;
  warmupOverride = warmup;
}

module.exports = {
  isWriteSql, instrument, readThrough, bump, noteQuery, isWarm, snapshot,
  _reset,
  WARMUP_MS, MAX_AGE_MS,
};
