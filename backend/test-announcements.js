/* Rules for website announcements (lib/announcements.js). No database.
   Part of npm test, which Render runs before every deploy. */
'use strict';
const assert = require('assert');
const A = require('./lib/announcements');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok   ' + name); }
  catch (e) { console.error('  FAIL ' + name); console.error(e); process.exitCode = 1; }
}

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const text = { th: { title: 'สวัสดี', body: 'ข้อความ' } };
const row = (o) => Object.assign({ active: true, starts_on: null, ends_on: null }, o);

console.log('announcements');

test('the hotel day turns over at midnight Bangkok time, not UTC', () => {
  assert.strictEqual(A.hotelToday(Date.parse('2027-01-12T16:59:00Z')), '2027-01-12');
  assert.strictEqual(A.hotelToday(Date.parse('2027-01-12T17:00:00Z')), '2027-01-13');
});

test('a notice shows from its first day to its last day inclusive', () => {
  const r = row({ starts_on: '2026-12-23', ends_on: '2027-01-12' });
  assert.strictEqual(A.statusOf(r, '2026-12-22'), 'scheduled');
  assert.strictEqual(A.statusOf(r, '2026-12-23'), 'live');
  assert.strictEqual(A.statusOf(r, '2027-01-12'), 'live');
  assert.strictEqual(A.statusOf(r, '2027-01-13'), 'ended');
  assert.strictEqual(A.statusOf(row({ active: false }), '2027-01-01'), 'hidden');
  assert.strictEqual(A.statusOf(row({}), '2030-01-01'), 'live');
});

test('a photo alone is enough; nothing at all is refused', () => {
  assert.ok(A.parse({ images: [{ data: PNG }] }, []).value);
  assert.strictEqual(A.parse({}, []).code, 'EMPTY');
  assert.strictEqual(A.parse({ texts: { th: { title: '   ', body: '' } } }, []).code, 'EMPTY');
});

test('only real photo types, within size and count limits', () => {
  assert.strictEqual(A.parse({ images: [{ data: 'data:image/svg+xml;base64,PHN2Zz4=' }] }, []).code, 'BAD_PHOTO');
  assert.strictEqual(A.parse({ images: [{ data: 'data:text/html;base64,PGI+' }] }, []).code, 'BAD_PHOTO');
  const big = 'data:image/jpeg;base64,' + Buffer.alloc(A.MAX_IMAGE_BYTES + 1).toString('base64');
  assert.strictEqual(A.parse({ images: [{ data: big }] }, []).code, 'PHOTO_TOO_LARGE');
  assert.strictEqual(A.parse({ images: Array(A.MAX_IMAGES + 1).fill({ data: PNG }) }, []).code, 'TOO_MANY_PHOTOS');
});

test('a notice cannot claim another notice\'s photo', () => {
  assert.strictEqual(A.parse({ images: [{ id: 'img_other' }] }, ['img_mine']).code, 'BAD_PHOTO');
  assert.ok(A.parse({ images: [{ id: 'img_mine' }] }, ['img_mine']).value);
});

test('dates must be real and in order', () => {
  assert.strictEqual(A.parse({ texts: text, startsOn: '2027-02-30' }, []).code, 'BAD_DATE');
  assert.strictEqual(A.parse({ texts: text, startsOn: '2027-01-12', endsOn: '2027-01-02' }, []).code, 'BAD_DATE');
  const v = A.parse({ texts: text, startsOn: '2027-01-02', endsOn: '2027-01-02' }, []).value;
  assert.strictEqual(v.endsOn, '2027-01-02');
});

test('unknown languages are dropped; popup and active default on', () => {
  const v = A.parse({ texts: Object.assign({ xx: { title: 'x' } }, text), source: 'xx' }, []).value;
  assert.deepStrictEqual(Object.keys(v.content.texts), ['th']);
  assert.strictEqual(v.content.source, 'th');
  assert.strictEqual(v.popup, true);
  assert.strictEqual(v.active, true);
});

(async () => {
  const seeded = [];
  const seed = require('./lib/seedAnnouncements');
  await seed({ query: async (sql, params) => { seeded.push({ sql, params }); return { rows: [] }; } });
  test('the seeded pool notice carries all five languages and is never re-created', () => {
    assert.ok(/ON CONFLICT \(id\) DO NOTHING/.test(seeded[0].sql));
    const c = JSON.parse(seeded[0].params[1]);
    for (const l of A.LANGS) assert.ok(c.texts[l] && c.texts[l].title && c.texts[l].body, l);
  });
  test('the first wording of the pool notice is corrected once, staff edits are not', () => {
    const before = JSON.parse(seeded[0].params[1]);
    for (const l of A.LANGS) {
      const lines = before.texts[l].body.split('\n');
      lines[1] = seed.REPLACED[l];
      before.texts[l].body = lines.join('\n');
    }
    before.texts.en.title = 'Title a staff member changed';
    before.texts.ja.body = 'Rewritten by staff';
    const after = seed.correct(before);
    assert.strictEqual(after.texts.th.body, seed.texts.th.body);
    assert.strictEqual(after.texts['zh-Hant'].body, seed.texts['zh-Hant'].body);
    assert.ok(after.texts.en.body.includes('basic first aid only'));
    assert.strictEqual(after.texts.en.title, 'Title a staff member changed');
    assert.strictEqual(after.texts.ja.body, 'Rewritten by staff');
    assert.strictEqual(seed.correct(after), null);
    assert.strictEqual(seed.correct(JSON.parse(seeded[0].params[1])), null);
  });
  console.log(passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ''));
})();
