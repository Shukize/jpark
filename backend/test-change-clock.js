/* Tests for lib/changeClock.js and the in-memory session liveness in
   lib/sessionCache.js — the pieces that let the staff console's polls be
   answered without waking Neon (2026-11-22: an always-on console kept the
   database awake 24/7 and used the Free plan's month up in 17 days).

   Run: node test-change-clock.js   (part of npm test, which Render runs
   before every deploy). No database needed. */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const clock = require('./lib/changeClock');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (e) {
    console.error('  FAIL ' + name);
    console.error(e);
    process.exitCode = 1;
  }
}

(async () => {
  console.log('changeClock');

  await test('reads are reads', () => {
    for (const sql of [
      'SELECT 1',
      '  select * from x',
      '-- a comment that says update and delete\nSELECT a FROM b',
      '/* insert into nowhere */ SELECT 1',
      'SELECT COALESCE(MAX(updated_at)::text, \'\') AS m FROM guest_bookings',
      'WITH live AS (SELECT guest_id FROM chat_messages GROUP BY guest_id) SELECT * FROM live',
      'WITH x AS (SELECT 1) SELECT * FROM x -- not an update',
      '(SELECT 1) UNION (SELECT 2)',
    ]) assert.strictEqual(clock.isWriteSql(sql), false, sql);
  });

  await test('anything that is not a pure read is a write', () => {
    for (const sql of [
      'INSERT INTO x VALUES (1)',
      'UPDATE x SET a = 1',
      'DELETE FROM x',
      'BEGIN', 'COMMIT', 'ROLLBACK',
      'CREATE TABLE IF NOT EXISTS x (a int)',
      'ALTER TABLE x ADD COLUMN y int',
      'SELECT * FROM x WHERE id = 1 FOR UPDATE',
      'SELECT nextval(\'seq\')',
      'SELECT pg_advisory_xact_lock(1)',
      'WITH u AS (UPDATE x SET a = 1 RETURNING *) SELECT * FROM u',
      'WITH d AS (DELETE FROM x RETURNING *) SELECT count(*) FROM d',
      '',
      null,
    ]) assert.strictEqual(clock.isWriteSql(sql), true, String(sql));
  });

  // Guard: every query routed through readThrough() must classify as a READ,
  // or caching for that endpoint is silently disabled. Pulls the SQL text out
  // of the route sources so a future edit (a comment containing "update", a
  // FOR UPDATE, ...) is caught here instead of in the Neon bill.
  await test('every cached query in the routes is classified as a read', () => {
    const files = ['routes', 'lib'].flatMap((d) =>
      fs.readdirSync(path.join(__dirname, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(__dirname, d, f)));
    let found = 0;
    for (const file of files) {
      if (file.endsWith('changeClock.js')) continue;
      const src = fs.readFileSync(file, 'utf8');
      let at = 0;
      while ((at = src.indexOf('readThrough(', at)) !== -1) {
        const end = src.indexOf('.then((', at);
        assert.ok(end > at, 'readThrough without .then in ' + file);
        const chunk = src.slice(at, end);
        const sqls = (chunk.match(/`[\s\S]*?`|'(?:SELECT|WITH)[^']*'/g) || [])
          .map((s) => s.slice(1, -1).replace(/\$\{[^}]*\}/g, 'x'))
          .filter((s) => /\b(select|with)\b/i.test(s));
        assert.ok(sqls.length, 'no SQL found for readThrough in ' + path.basename(file) + ' near ' + src.slice(at, at + 80));
        for (const sql of sqls) {
          assert.strictEqual(clock.isWriteSql(sql), false,
            path.basename(file) + ': cached query classifies as a write:\n' + sql.slice(0, 200));
          found += 1;
        }
        at = end;
      }
    }
    assert.ok(found >= 14, 'expected at least 14 cached queries, found ' + found);
  });

  await test('a repeat read is served from memory until something is written', async () => {
    clock._reset({ warmup: false });
    let loads = 0;
    const loader = async () => { loads += 1; return [{ n: loads }]; };
    assert.deepStrictEqual(await clock.readThrough('k', loader), [{ n: 1 }]);
    assert.deepStrictEqual(await clock.readThrough('k', loader), [{ n: 1 }]);
    assert.strictEqual(loads, 1);
    clock.bump();
    assert.deepStrictEqual(await clock.readThrough('k', loader), [{ n: 2 }]);
    assert.strictEqual(loads, 2);
  });

  await test('a write that lands DURING a read invalidates that read', async () => {
    clock._reset({ warmup: false });
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 10));
      return loads;
    };
    const p = clock.readThrough('k', loader);
    clock.bump(); // a commit finishing while the read is in flight
    assert.strictEqual(await p, 1);
    assert.strictEqual(await clock.readThrough('k', loader), 2, 'stale answer was reused');
  });

  await test('concurrent readers share one query', async () => {
    clock._reset({ warmup: false });
    let loads = 0;
    const loader = async () => { loads += 1; await new Promise((r) => setTimeout(r, 5)); return 'v'; };
    const all = await Promise.all([1, 2, 3, 4].map(() => clock.readThrough('k', loader)));
    assert.deepStrictEqual(all, ['v', 'v', 'v', 'v']);
    assert.strictEqual(loads, 1);
  });

  await test('a failed read is not remembered', async () => {
    clock._reset({ warmup: false });
    let loads = 0;
    await assert.rejects(clock.readThrough('k', async () => { loads += 1; throw new Error('db down'); }));
    assert.strictEqual(await clock.readThrough('k', async () => { loads += 1; return 'ok'; }), 'ok');
    assert.strictEqual(loads, 2);
  });

  await test('nothing is remembered during the post-boot warm-up', async () => {
    clock._reset({ warmup: true });
    let loads = 0;
    const loader = async () => ++loads;
    await clock.readThrough('k', loader);
    await clock.readThrough('k', loader);
    assert.strictEqual(loads, 2);
  });

  await test('instrumented client: callback-form write moves the clock at start AND finish', async () => {
    clock._reset({ warmup: false });
    let pending;
    const client = { query(text, values, cb) { pending = cb; } };
    clock.instrument(client);
    const c0 = clock.snapshot().clock;
    client.query('UPDATE x SET a = 1', [], () => {});
    const c1 = clock.snapshot().clock;
    assert.ok(c1 > c0, 'no bump at start');
    pending(null, { rows: [] });
    assert.ok(clock.snapshot().clock > c1, 'no bump at finish');
  });

  await test('instrumented client: promise-form write bumps on settle; reads never bump', async () => {
    clock._reset({ warmup: false });
    let resolve;
    const client = { query() { return new Promise((r) => { resolve = r; }); } };
    clock.instrument(client);
    const c0 = clock.snapshot().clock;
    const q = client.query('COMMIT');
    const c1 = clock.snapshot().clock;
    assert.ok(c1 > c0);
    resolve({ rows: [] });
    await q;
    await new Promise((r) => setImmediate(r));
    const c2 = clock.snapshot().clock;
    assert.ok(c2 > c1, 'no bump on settle');
    client.query('SELECT 1');
    assert.strictEqual(clock.snapshot().clock, c2, 'a read moved the clock');
    assert.ok(clock.isWarm(), 'a query should mark the database warm');
  });

  console.log('sessionCache liveness');
  const sessionCache = require('./lib/sessionCache');

  await test('unknown session goes to the database; a known one is slid in memory', () => {
    assert.strictEqual(sessionCache.slideIdle('never-seen'), 'unknown');
    sessionCache.notePersisted('s1');
    assert.strictEqual(sessionCache.slideIdle('s1'), 'ok');
  });

  await test('a known session past its idle deadline is refused, not re-admitted', () => {
    sessionCache.notePersisted('s2');
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + (sessionCache.IDLE_MIN * 60 + 1) * 1000;
      assert.strictEqual(sessionCache.slideIdle('s2'), 'expired');
      // ...and forgotten, so a later call can't quietly fall back to the
      // database's slack window — the route revokes it on 'expired'.
    } finally {
      Date.now = realNow;
    }
  });

  await test('revoking forgets the in-memory session', () => {
    sessionCache.notePersisted('s3');
    sessionCache.touch('s3');
    sessionCache.markRevoked('s3');
    assert.strictEqual(sessionCache.slideIdle('s3'), 'unknown');
    assert.strictEqual(sessionCache.lastActivityAt('s3'), 0);
    assert.ok(sessionCache.isRevoked('s3'));
  });

  await test('the database slack covers a full persist interval', () => {
    assert.ok(sessionCache.DB_IDLE_HORIZON_MIN >= sessionCache.IDLE_MIN + 15);
  });

  await test('flush does nothing while the database is cold and nothing is overdue', async () => {
    clock._reset({ warmup: false }); // lastQueryAt = 0 → cold
    sessionCache.notePersisted('s4');
    sessionCache.slideIdle('s4');     // dirty, but persisted just now
    assert.strictEqual(await sessionCache.maybeFlush(), 0);
  });

  console.log(passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ''));
})();
