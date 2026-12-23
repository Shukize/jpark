/* ============================================================
   J Park Hotel — website announcements (what guests see)
   A popup with the notice and its photos the first time in a visit, and a
   small "📢" button that reopens it. Posted from the staff console's
   Website Announcements page (assets/js/announce-admin.js), which also uses
   show() here for its preview, so the preview is exactly what guests get.

   Self-contained on purpose (own styles, own fetch): booking.html does not
   load the rest of the app bundle. Everything a person typed is put on the
   page with textContent, never as HTML.
   ============================================================ */
(function () {
  "use strict";
  const J = (window.JPark = window.JPark || {});

  const UI = {
    th: { heading: "ประกาศ", close: "ปิด", photo: "ดูรูปขนาดเต็ม" },
    en: { heading: "Announcement", close: "Close", photo: "View full photo" },
    ja: { heading: "お知らせ", close: "閉じる", photo: "写真を拡大" },
    "zh-Hans": { heading: "公告", close: "关闭", photo: "查看大图" },
    "zh-Hant": { heading: "公告", close: "關閉", photo: "查看大圖" },
  };
  const SEEN_KEY = "jpark.annSeen";
  // A guest returning from the card company's 3-D Secure page is waiting to
  // read whether they paid: don't cover that with a notice. Read now, because
  // booking-payment.js removes the parameter once it has handled it.
  const returningFromPayment = /[?&]jpPay=/.test(window.location.search || "");

  function lang() {
    const I = J.i18n;
    const l = (I && I.getLang && I.getLang()) || document.documentElement.lang || "th";
    return UI[l] ? l : "en";
  }

  function apiBase() { return (J.config && J.config.apiBase) || ""; }

  function imageSrc(ref) {
    return /^data:/.test(ref) ? ref : apiBase() + "/api/announcements/image/" + encodeURIComponent(ref);
  }

  /* The words to show in `l`: that language, else English, else the language
     it was written in, else whatever exists. */
  function textFor(n, l) {
    const texts = n.texts || {};
    if (n.same) return texts[n.source] || {};
    const order = [l, "en", n.source].concat(Object.keys(texts));
    for (let i = 0; i < order.length; i++) {
      const t = texts[order[i]];
      if (t && (t.title || t.body)) return t;
    }
    return {};
  }

  const CSS = `
  .jpa-chip{position:fixed;left:16px;bottom:16px;z-index:900;display:flex;align-items:center;gap:8px;
    max-width:min(360px,calc(100vw - 110px));padding:11px 16px;border:0;border-radius:999px;cursor:pointer;
    background:#b5533c;color:#fff;font:600 14px/1.3 inherit;font-family:inherit;box-shadow:0 8px 24px rgba(0,0,0,.28)}
  /* the homepage has its booking bar (and view toggle) in that corner */
  body:has(.hero-bar) .jpa-chip{bottom:102px}
  @media (max-width:760px){body:has(.hero-bar) .jpa-chip{bottom:134px}}
  .jpa-chip span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .jpa-back{position:fixed;inset:0;z-index:5000;background:rgba(10,30,32,.62);display:flex;
    align-items:center;justify-content:center;padding:16px}
  .jpa-box{position:relative;background:#fff;color:#223;border-radius:16px;width:min(560px,100%);
    max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);display:flex;flex-direction:column;
    overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.4);text-align:left}
  .jpa-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;
    background:#b5533c;color:#fff;font-weight:700}
  .jpa-x{border:0;background:rgba(255,255,255,.22);color:#fff;width:34px;height:34px;border-radius:50%;
    font-size:20px;line-height:1;cursor:pointer;flex:none}
  .jpa-scroll{overflow-y:auto;padding:4px 20px 8px}
  .jpa-item{padding:14px 0;border-bottom:1px solid #eee}
  .jpa-item:last-child{border-bottom:0}
  .jpa-item h3{margin:0 0 8px;font-size:1.12rem;line-height:1.4;color:#14393c}
  .jpa-item p{margin:0;white-space:pre-line;font-size:.95rem;line-height:1.65;overflow-wrap:anywhere}
  .jpa-item a{display:block;margin-top:12px}
  .jpa-item img{display:block;width:100%;height:auto;border-radius:10px}
  .jpa-foot{padding:12px 20px 16px}
  .jpa-ok{width:100%;border:0;border-radius:10px;padding:12px;background:#14393c;color:#fff;
    font:600 15px/1 inherit;font-family:inherit;cursor:pointer}
  @media print{.jpa-chip,.jpa-back{display:none!important}}
  `;

  function styles() {
    if (document.getElementById("jpaStyles")) return;
    const s = document.createElement("style");
    s.id = "jpaStyles";
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  let open = null; // { root, notices, lang, onKey, returnTo }

  function close() {
    if (!open) return;
    document.removeEventListener("keydown", open.onKey);
    open.root.remove();
    const back = open.returnTo;
    open = null;
    if (back && back.isConnected && back.focus) back.focus();
  }

  /* Closed by the visitor. Only now does it count as seen: the homepage can
     reload itself once on a first visit, and a notice marked on opening would
     vanish with that reload and never come back. */
  function dismiss() {
    if (open && !open.forced) markSeen(open.notices);
    close();
  }

  /* Opens the popup for `notices`. `forceLang` is the preview's language tab. */
  function show(notices, forceLang) {
    close();
    styles();
    const l = forceLang && UI[forceLang] ? forceLang : lang();
    const u = UI[l];
    const root = el("div", "jpa-back");
    const box = el("div", "jpa-box");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", u.heading);
    const head = el("div", "jpa-head");
    const x = el("button", "jpa-x", "×");
    x.type = "button";
    x.setAttribute("aria-label", u.close);
    head.append(el("span", null, "📢 " + u.heading), x);
    const scroll = el("div", "jpa-scroll");
    notices.forEach((n) => {
      const t = textFor(n, l);
      const item = el("article", "jpa-item");
      item.lang = n.same ? n.source : l;
      if (t.title) item.appendChild(el("h3", null, t.title));
      if (t.body) item.appendChild(el("p", null, t.body));
      (n.images || []).forEach((ref) => {
        const src = imageSrc(ref);
        const img = el("img");
        img.alt = t.title || u.heading;
        img.src = src;
        if (/^data:/.test(src)) { item.appendChild(img); return; }
        const a = el("a");
        a.href = src; a.target = "_blank"; a.rel = "noopener"; a.title = u.photo;
        img.loading = "lazy";
        a.appendChild(img);
        item.appendChild(a);
      });
      scroll.appendChild(item);
    });
    const foot = el("div", "jpa-foot");
    const ok = el("button", "jpa-ok", u.close);
    ok.type = "button";
    foot.appendChild(ok);
    box.append(head, scroll, foot);
    root.appendChild(box);
    const onKey = (e) => { if (e.key === "Escape") dismiss(); };
    open = { root, notices, forced: !!forceLang, onKey, returnTo: document.activeElement };
    x.addEventListener("click", dismiss);
    ok.addEventListener("click", dismiss);
    root.addEventListener("click", (e) => { if (e.target === root) dismiss(); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(root);
    ok.focus({ preventScroll: true });
  }

  /* ---------------- the live website ---------------- */

  let live = [];
  let chip = null;

  function paintChip() {
    if (!live.length) { if (chip) chip.remove(); chip = null; return; }
    styles();
    if (!chip) {
      chip = el("button", "jpa-chip");
      chip.type = "button";
      chip.addEventListener("click", () => show(live));
      document.body.appendChild(chip);
    }
    chip.textContent = "";
    const title = textFor(live[0], lang()).title || UI[lang()].heading;
    chip.append(el("span", null, "📢"), el("span", null, title + (live.length > 1 ? " (+" + (live.length - 1) + ")" : "")));
  }

  // Once per visit per version: an edited notice pops up again.
  function stamp(n) { return n.id + ":" + n.updatedAt; }
  function seen() {
    try { return JSON.parse(sessionStorage.getItem(SEEN_KEY) || "[]"); } catch (_) { return []; }
  }
  function markSeen(notices) {
    const all = Array.from(new Set(seen().concat(notices.map(stamp))));
    try { sessionStorage.setItem(SEEN_KEY, JSON.stringify(all)); } catch (_) {}
  }
  function autoOpen() {
    if (returningFromPayment) return;
    const before = seen();
    const fresh = live.filter((n) => n.popup && !before.includes(stamp(n)));
    if (fresh.length) show(fresh);
  }

  function load() {
    if (!apiBase()) return;
    fetch(apiBase() + "/api/announcements")
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        live = Array.isArray(rows) ? rows : [];
        paintChip();
        autoOpen();
      })
      .catch(() => {}); // a notice is never worth an error on the page
  }

  document.addEventListener("jpark:langchange", () => {
    paintChip();
    if (open && !open.forced) show(open.notices);
  });

  J.announcements = { show, close, textFor };

  // The staff console only borrows show() for its preview.
  function start() { if (!document.getElementById("dashView")) load(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
