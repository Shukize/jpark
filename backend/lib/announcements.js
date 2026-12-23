/* Pure rules for website announcements (validation, dates, public shape), kept
   apart from the routes so test-announcements.js can check them without a
   database. */
'use strict';

const LANGS = ['th', 'en', 'ja', 'zh-Hans', 'zh-Hant'];
const MAX_IMAGES = 6;
// The staff console shrinks photos to ~500KB before upload; this is the refusal
// line, not the target.
const MAX_IMAGE_BYTES = 800 * 1024;
const MAX_TITLE = 200;
const MAX_BODY = 6000;

/* Today on the hotel's calendar (UTC+7, no daylight saving), as YYYY-MM-DD. */
function hotelToday(now = Date.now()) {
  return new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/* 'hidden' | 'scheduled' | 'ended' | 'live'. Both dates are inclusive. */
function statusOf(row, today) {
  if (!row.active) return 'hidden';
  if (row.ends_on && row.ends_on < today) return 'ended';
  if (row.starts_on && row.starts_on > today) return 'scheduled';
  return 'live';
}

function toPublic(r) {
  const c = r.content || {};
  return {
    id: r.id,
    texts: c.texts || {},
    same: !!c.same,
    source: c.source || 'th',
    auto: c.auto || [],
    images: r.image_ids || [],
    startsOn: r.starts_on || null,
    endsOn: r.ends_on || null,
    popup: r.popup !== false,
    updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : 0,
  };
}

function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const str = (v, max) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '');

function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  return { mime: m[1], data: Buffer.from(m[2], 'base64') };
}

/* Validates a POST/PUT body. `ownImageIds` are the photos this notice already
   has — a notice may only keep its OWN photos, never claim another's (which a
   later edit would then delete). Returns { value } or { error, code }. */
function parse(body, ownImageIds) {
  const texts = {};
  const source = LANGS.includes(body.source) ? body.source : 'th';
  for (const lang of LANGS) {
    const t = (body.texts && body.texts[lang]) || {};
    const title = str(t.title, MAX_TITLE);
    const text = str(t.body, MAX_BODY);
    if (title || text) texts[lang] = { title, body: text };
  }

  const images = [];
  const list = Array.isArray(body.images) ? body.images : [];
  if (list.length > MAX_IMAGES) return { error: `At most ${MAX_IMAGES} photos`, code: 'TOO_MANY_PHOTOS' };
  for (const item of list) {
    if (item && item.id) {
      if (!ownImageIds.includes(item.id)) return { error: 'Unknown photo', code: 'BAD_PHOTO' };
      images.push({ id: item.id });
      continue;
    }
    const img = item && decodeImage(item.data);
    if (!img) return { error: 'Photos must be JPG, PNG, WEBP or GIF', code: 'BAD_PHOTO' };
    if (img.data.length > MAX_IMAGE_BYTES) return { error: 'Photo too large', code: 'PHOTO_TOO_LARGE' };
    images.push(img);
  }

  if (!Object.keys(texts).length && !images.length) {
    return { error: 'Write a message or add a photo', code: 'EMPTY' };
  }

  const startsOn = body.startsOn ? String(body.startsOn) : null;
  const endsOn = body.endsOn ? String(body.endsOn) : null;
  if ((startsOn && !isDate(startsOn)) || (endsOn && !isDate(endsOn))) return { error: 'Invalid date', code: 'BAD_DATE' };
  if (startsOn && endsOn && endsOn < startsOn) return { error: 'The end date is before the start date', code: 'BAD_DATE' };

  const auto = (Array.isArray(body.auto) ? body.auto : []).filter((l) => LANGS.includes(l) && texts[l]);
  return {
    value: {
      content: { texts, source, same: !!body.same, auto },
      images,
      startsOn,
      endsOn,
      active: body.active !== false,
      popup: body.popup !== false,
    },
  };
}

module.exports = { LANGS, MAX_IMAGES, MAX_IMAGE_BYTES, hotelToday, statusOf, toPublic, parse };
