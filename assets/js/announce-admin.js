/* ============================================================
   J Park Hotel — staff console: Website Announcements
   One screen for any staff member: write the message, add photos, pick the
   dates, preview, publish. The other languages are translated for them.
   Saved through /api/announcements; shown to guests by announcements.js.
   ============================================================ */
(function () {
  "use strict";
  const J = (window.JPark = window.JPark || {});

  const LANGS = ["th", "en", "ja", "zh-Hans", "zh-Hant"];
  const GOOGLE = { "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" };
  const MAX_PHOTOS = 6;
  const PHOTO_TARGET = 450 * 1024; // data-URL length; six of these fit one request

  const STR = {
    en: {
      title: "Website Announcements",
      lede: "Post a notice on the hotel website: maintenance, holidays, promotions. Guests see it as a pop-up with your photos.",
      newTitle: "New announcement", editTitle: "Edit announcement",
      s1: "1. Write your message", fTitle: "Title", phTitle: "e.g. Swimming pool maintenance, 2–12 January",
      fBody: "Message", phBody: "Type or paste your message here…",
      same: "My message already contains all the languages. Show it exactly as typed (do not translate).",
      others: "Check or correct the other languages (optional)",
      othersHint: "Leave a box empty and it is translated for you when you publish.",
      s2: "2. Add photos (optional)", addPhotos: "📷 Add photos", photoHint: "Up to 6 photos. You can also drag photos here. A poster picture on its own is fine.",
      remove: "Remove photo",
      s3: "3. When should it show?", from: "From", until: "Until (last day)", untilHint: "Leave “Until” empty to keep it up until you hide it.",
      popup: "Open as a pop-up when a visitor arrives (recommended)",
      preview: "👁 Preview", publish: "Publish to website", save: "Save changes", publishing: "Publishing…", cancel: "Cancel",
      listTitle: "Your announcements", empty: "No announcements yet.",
      retrans: "Also update the other languages to match my changes (machine translation). Untick to keep their current wording.",
      trKeep: "Could not translate just now, so nothing was changed. Try again, or untick “update the other languages”.",
      live: "Showing now", scheduled: "Not started yet", ended: "Ended", hidden: "Hidden",
      edit: "Edit", hide: "Hide", unhide: "Show again", del: "Delete",
      delConfirm: "Delete this announcement and its photos? This cannot be undone.",
      published: "Done. It is now on the website.", saved: "Saved.", savedLater: "Saved. It will appear on its start date.", deleted: "Deleted.",
      needSomething: "Write a message or add a photo first.", badDate: "The “Until” date is before the “From” date, or has already passed.",
      badPhoto: "That file is not a photo this site can show. Use JPG or PNG.", tooMany: "You can add up to 6 photos.",
      trFailed: "Saved, but some languages could not be translated. Those visitors will see the English or original text.",
      failed: "Could not save: {error}", offline: "Cannot reach the server. Check your internet and try again.",
      loadFailed: "Could not load the announcements.", retry: "Try again", noTitle: "(photo announcement)", by: "by {name}", always: "until hidden",
    },
    th: {
      title: "ประกาศหน้าเว็บ",
      lede: "ลงประกาศบนเว็บไซต์โรงแรม เช่น ซ่อมบำรุง วันหยุด โปรโมชั่น ลูกค้าจะเห็นเป็นหน้าต่างเด้งขึ้นมาพร้อมรูปภาพ",
      newTitle: "ประกาศใหม่", editTitle: "แก้ไขประกาศ",
      s1: "1. เขียนข้อความ", fTitle: "หัวข้อ", phTitle: "เช่น ซ่อมบำรุงสระว่ายน้ำ 2–12 มกราคม",
      fBody: "ข้อความ", phBody: "พิมพ์หรือวางข้อความที่นี่…",
      same: "ข้อความมีครบทุกภาษาแล้ว ให้แสดงตามที่พิมพ์ (ไม่ต้องแปล)",
      others: "ตรวจหรือแก้ภาษาอื่น (ไม่ทำก็ได้)",
      othersHint: "ช่องที่เว้นว่างไว้ ระบบจะแปลให้อัตโนมัติเมื่อกดเผยแพร่",
      s2: "2. ใส่รูปภาพ (ไม่บังคับ)", addPhotos: "📷 เพิ่มรูป", photoHint: "ได้สูงสุด 6 รูป ลากรูปมาวางตรงนี้ก็ได้ จะลงรูปประกาศอย่างเดียวก็ได้",
      remove: "เอารูปออก",
      s3: "3. ให้แสดงช่วงไหน", from: "ตั้งแต่", until: "ถึง (วันสุดท้าย)", untilHint: "ถ้าเว้นช่อง “ถึง” ว่างไว้ ประกาศจะอยู่จนกว่าจะกดซ่อน",
      popup: "ให้เด้งขึ้นมาเมื่อลูกค้าเข้าเว็บ (แนะนำ)",
      preview: "👁 ดูตัวอย่าง", publish: "เผยแพร่ขึ้นเว็บไซต์", save: "บันทึกการแก้ไข", publishing: "กำลังเผยแพร่…", cancel: "ยกเลิก",
      listTitle: "ประกาศทั้งหมด", empty: "ยังไม่มีประกาศ",
      retrans: "อัปเดตภาษาอื่นให้ตรงกับที่แก้ (แปลอัตโนมัติ) เอาติ๊กออกถ้าต้องการเก็บข้อความภาษาอื่นไว้ตามเดิม",
      trKeep: "ตอนนี้แปลภาษาไม่ได้ จึงยังไม่มีอะไรเปลี่ยน ลองใหม่อีกครั้ง หรือเอาติ๊ก “อัปเดตภาษาอื่น” ออก",
      live: "กำลังแสดง", scheduled: "ยังไม่ถึงวันแสดง", ended: "หมดเวลาแล้ว", hidden: "ซ่อนอยู่",
      edit: "แก้ไข", hide: "ซ่อน", unhide: "แสดงอีกครั้ง", del: "ลบ",
      delConfirm: "ลบประกาศนี้พร้อมรูปภาพหรือไม่ ลบแล้วกู้คืนไม่ได้",
      published: "เรียบร้อย ประกาศขึ้นเว็บไซต์แล้ว", saved: "บันทึกแล้ว", savedLater: "บันทึกแล้ว จะแสดงเมื่อถึงวันเริ่ม", deleted: "ลบแล้ว",
      needSomething: "กรุณาเขียนข้อความหรือใส่รูปก่อน", badDate: "วันที่ “ถึง” อยู่ก่อนวันที่ “ตั้งแต่” หรือผ่านมาแล้ว",
      badPhoto: "ไฟล์นี้ไม่ใช่รูปที่เว็บแสดงได้ กรุณาใช้ JPG หรือ PNG", tooMany: "ใส่รูปได้ไม่เกิน 6 รูป",
      trFailed: "บันทึกแล้ว แต่บางภาษาแปลไม่สำเร็จ ลูกค้าภาษานั้นจะเห็นข้อความภาษาอังกฤษหรือต้นฉบับ",
      failed: "บันทึกไม่สำเร็จ: {error}", offline: "ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่",
      loadFailed: "โหลดประกาศไม่สำเร็จ", retry: "ลองใหม่", noTitle: "(ประกาศรูปภาพ)", by: "โดย {name}", always: "จนกว่าจะซ่อน",
    },
    ja: {
      title: "ウェブサイトのお知らせ",
      lede: "工事・休業・キャンペーンなどをホテルのサイトに掲載します。お客様には写真付きのポップアップで表示されます。",
      newTitle: "新しいお知らせ", editTitle: "お知らせを編集",
      s1: "1. 本文を書く", fTitle: "タイトル", phTitle: "例：プールのメンテナンス（1月2日～12日）",
      fBody: "本文", phBody: "ここに入力または貼り付け…",
      same: "本文にすべての言語が入っています。入力どおり表示する（翻訳しない）",
      others: "他の言語を確認・修正する（任意）",
      othersHint: "空欄の言語は、公開時に自動翻訳されます。",
      s2: "2. 写真を追加（任意）", addPhotos: "📷 写真を追加", photoHint: "最大6枚。ここにドラッグもできます。ポスター画像だけでもかまいません。",
      remove: "写真を削除",
      s3: "3. 表示する期間", from: "開始日", until: "終了日（この日まで）", untilHint: "終了日を空欄にすると、非表示にするまで掲載されます。",
      popup: "お客様がサイトを開いたときにポップアップ表示する（推奨）",
      preview: "👁 プレビュー", publish: "サイトに公開", save: "変更を保存", publishing: "公開中…", cancel: "キャンセル",
      listTitle: "お知らせ一覧", empty: "お知らせはまだありません。",
      retrans: "他の言語も変更に合わせて更新する（自動翻訳）。今の文面を残す場合はチェックを外してください。",
      trKeep: "今は翻訳できないため、何も変更していません。もう一度試すか、「他の言語も更新」のチェックを外してください。",
      live: "表示中", scheduled: "開始前", ended: "終了", hidden: "非表示",
      edit: "編集", hide: "非表示", unhide: "再表示", del: "削除",
      delConfirm: "このお知らせと写真を削除しますか？元に戻せません。",
      published: "完了しました。サイトに表示されています。", saved: "保存しました。", savedLater: "保存しました。開始日から表示されます。", deleted: "削除しました。",
      needSomething: "本文を書くか写真を追加してください。", badDate: "終了日が開始日より前か、すでに過ぎています。",
      badPhoto: "このファイルは表示できる写真ではありません。JPGかPNGを使ってください。", tooMany: "写真は6枚までです。",
      trFailed: "保存しましたが、一部の言語は翻訳できませんでした。その言語の方には英語か原文が表示されます。",
      failed: "保存できませんでした：{error}", offline: "サーバーに接続できません。通信を確認してもう一度お試しください。",
      loadFailed: "お知らせを読み込めませんでした。", retry: "再試行", noTitle: "（写真のお知らせ）", by: "作成：{name}", always: "非表示にするまで",
    },
    "zh-Hans": {
      title: "网站公告",
      lede: "在酒店网站发布通知：维修、休假、优惠等。客人会看到带照片的弹窗。",
      newTitle: "新公告", editTitle: "编辑公告",
      s1: "1. 填写内容", fTitle: "标题", phTitle: "例如：游泳池维修，1月2日至12日",
      fBody: "内容", phBody: "在此输入或粘贴内容…",
      same: "内容已包含所有语言，按原样显示（不翻译）",
      others: "检查或修改其他语言（可选）",
      othersHint: "留空的语言会在发布时自动翻译。",
      s2: "2. 添加照片（可选）", addPhotos: "📷 添加照片", photoHint: "最多6张，也可以把照片拖到这里。只放一张海报图片也可以。",
      remove: "移除照片",
      s3: "3. 显示时间", from: "开始日期", until: "结束日期（含当天）", untilHint: "结束日期留空，则一直显示到您隐藏为止。",
      popup: "客人打开网站时弹出显示（推荐）",
      preview: "👁 预览", publish: "发布到网站", save: "保存修改", publishing: "正在发布…", cancel: "取消",
      listTitle: "全部公告", empty: "还没有公告。",
      retrans: "其他语言也按修改内容更新（机器翻译）。如需保留现有文字，请取消勾选。",
      trKeep: "暂时无法翻译，因此未做任何更改。请重试，或取消勾选“更新其他语言”。",
      live: "显示中", scheduled: "未开始", ended: "已结束", hidden: "已隐藏",
      edit: "编辑", hide: "隐藏", unhide: "重新显示", del: "删除",
      delConfirm: "确定删除此公告及照片吗？删除后无法恢复。",
      published: "完成，公告已显示在网站上。", saved: "已保存。", savedLater: "已保存，到开始日期会显示。", deleted: "已删除。",
      needSomething: "请先填写内容或添加照片。", badDate: "结束日期早于开始日期，或已经过去。",
      badPhoto: "此文件不是网站可显示的照片，请使用 JPG 或 PNG。", tooMany: "最多添加6张照片。",
      trFailed: "已保存，但部分语言翻译失败，这些访客会看到英文或原文。",
      failed: "保存失败：{error}", offline: "无法连接服务器，请检查网络后重试。",
      loadFailed: "无法载入公告。", retry: "重试", noTitle: "（图片公告）", by: "发布人：{name}", always: "直到隐藏",
    },
    "zh-Hant": {
      title: "網站公告",
      lede: "在飯店網站發布通知：維修、休假、優惠等。客人會看到附照片的彈出視窗。",
      newTitle: "新公告", editTitle: "編輯公告",
      s1: "1. 填寫內容", fTitle: "標題", phTitle: "例如：游泳池維修，1月2日至12日",
      fBody: "內容", phBody: "在此輸入或貼上內容…",
      same: "內容已包含所有語言，照原樣顯示（不翻譯）",
      others: "檢查或修改其他語言（可略過）",
      othersHint: "留空的語言會在發布時自動翻譯。",
      s2: "2. 新增照片（可略過）", addPhotos: "📷 新增照片", photoHint: "最多6張，也可以把照片拖到這裡。只放一張海報圖片也可以。",
      remove: "移除照片",
      s3: "3. 顯示期間", from: "開始日期", until: "結束日期（含當天）", untilHint: "結束日期留空，則一直顯示到您隱藏為止。",
      popup: "客人開啟網站時彈出顯示（建議）",
      preview: "👁 預覽", publish: "發布到網站", save: "儲存修改", publishing: "發布中…", cancel: "取消",
      listTitle: "全部公告", empty: "還沒有公告。",
      retrans: "其他語言也依修改內容更新（機器翻譯）。如需保留現有文字，請取消勾選。",
      trKeep: "暫時無法翻譯，因此未做任何變更。請重試，或取消勾選「更新其他語言」。",
      live: "顯示中", scheduled: "尚未開始", ended: "已結束", hidden: "已隱藏",
      edit: "編輯", hide: "隱藏", unhide: "重新顯示", del: "刪除",
      delConfirm: "確定刪除此公告及照片嗎？刪除後無法復原。",
      published: "完成，公告已顯示在網站上。", saved: "已儲存。", savedLater: "已儲存，到開始日期會顯示。", deleted: "已刪除。",
      needSomething: "請先填寫內容或新增照片。", badDate: "結束日期早於開始日期，或已經過去。",
      badPhoto: "此檔案不是網站可顯示的照片，請使用 JPG 或 PNG。", tooMany: "最多新增6張照片。",
      trFailed: "已儲存，但部分語言翻譯失敗，這些訪客會看到英文或原文。",
      failed: "儲存失敗：{error}", offline: "無法連線到伺服器，請檢查網路後重試。",
      loadFailed: "無法載入公告。", retry: "重試", noTitle: "（圖片公告）", by: "發布者：{name}", always: "直到隱藏",
    },
  };

  const CSS = `
  #panel-announce .ann-step{margin:18px 0 8px;font-weight:700;color:var(--teal-deep)}
  #panel-announce .field textarea{min-height:170px;resize:vertical;line-height:1.6}
  #panel-announce .ann-check{display:flex;gap:10px;align-items:flex-start;margin:6px 0 10px;cursor:pointer;line-height:1.45}
  #panel-announce .ann-check input{margin-top:3px;width:18px;height:18px;flex:none}
  #panel-announce details{border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:6px 0}
  #panel-announce summary{cursor:pointer;font-weight:600}
  #panel-announce .ann-drop{border:2px dashed var(--line);border-radius:12px;padding:14px}
  #panel-announce .ann-drop.over{border-color:var(--teal);background:var(--paper)}
  #panel-announce .ann-thumbs{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px}
  #panel-announce .ann-thumb{position:relative;width:110px;height:110px}
  #panel-announce .ann-thumb img{width:100%;height:100%;object-fit:cover;border-radius:10px;display:block}
  #panel-announce .ann-thumb button{position:absolute;top:-8px;right:-8px;width:28px;height:28px;border-radius:50%;border:0;background:var(--terracotta);color:#fff;font-size:16px;cursor:pointer}
  #panel-announce .ann-dates{display:flex;gap:14px;flex-wrap:wrap}
  #panel-announce .ann-dates .field{flex:1;min-width:170px}
  #panel-announce .ann-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
  #panel-announce .ann-card{display:flex;gap:14px;background:var(--paper);border-radius:12px;padding:14px;margin-bottom:10px}
  #panel-announce .ann-card img{width:76px;height:76px;object-fit:cover;border-radius:8px;flex:none}
  #panel-announce .ann-card-main{flex:1;min-width:0}
  #panel-announce .ann-card-title{font-weight:700;overflow-wrap:anywhere}
  #panel-announce .ann-badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:.75rem;font-weight:700;background:#ddd;color:#333;margin-right:8px}
  #panel-announce .ann-badge.live{background:#2e7d52;color:#fff}
  #panel-announce .ann-badge.scheduled{background:var(--gold);color:var(--teal-deep)}
  #panel-announce .ann-meta{font-size:.82rem;color:var(--ink-soft);margin:6px 0 10px}
  #panel-announce .ann-card-actions{display:flex;gap:8px;flex-wrap:wrap}
  #panel-announce .ann-card-actions button{border:1px solid var(--teal);background:#fff;color:var(--teal);border-radius:8px;padding:6px 14px;cursor:pointer;font:600 .8rem var(--sans)}
  #panel-announce .ann-card-actions button.danger{border-color:var(--terracotta);color:var(--terracotta)}
  `;

  let root = null;
  let form = null;      // the draft being edited
  let items = null;     // last list from the server
  let loadError = false;
  let busy = false;
  let previewLang = null;

  function uiLang() {
    const l = (J.i18n && J.i18n.getLang && J.i18n.getLang()) || "en";
    return STR[l] ? l : "en";
  }
  function s(k) { return STR[uiLang()][k] || STR.en[k] || k; }
  function toast(msg, type) { if (J.util && J.util.toast) J.util.toast(msg, type); }

  function today() { return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); }

  function blank() {
    return {
      id: null, title: "", body: "", source: null, same: false, sameTouched: false,
      others: {},          // lang -> {title, body}
      touched: [],         // languages corrected by hand in this sitting
      retranslate: true,   // after a text change, rewrite the others to match
      auto: [],            // languages whose text is a machine translation
      original: null,      // source text as loaded, to know if translations are stale
      images: [],          // [{id}] or [{data}]
      startsOn: today(), endsOn: "", popup: true, active: true,
    };
  }

  /* Which language did they type in? Staff write Thai, English, Japanese or
     Chinese; the scripts tell them apart without asking. */
  function detect(text) {
    if (/[\u3040-\u30ff]/.test(text)) return "ja";
    if (/[\u0e00-\u0e7f]/.test(text)) return "th";
    if (/[\u4e00-\u9fff]/.test(text)) return uiLang() === "zh-Hant" ? "zh-Hant" : "zh-Hans";
    return "en";
  }
  // A pasted Facebook post usually already carries Thai + Chinese/Japanese.
  function looksMultilingual(text) {
    return /[\u0e00-\u0e7f]{8}/.test(text) && /[\u3040-\u30ff\u4e00-\u9fff]{4}/.test(text);
  }
  // The stored language, unless the text has been rewritten in another one
  // (nothing left of its script).
  function sourceOf(f) {
    const text = f.title + "\n" + f.body;
    const script = { th: /[\u0e00-\u0e7f]/, ja: /[\u3040-\u30ff\u4e00-\u9fff]/, en: /[A-Za-z]/,
      "zh-Hans": /[\u4e00-\u9fff]/, "zh-Hant": /[\u4e00-\u9fff]/ }[f.source];
    return script && (script.test(text) || !text.trim()) ? f.source : detect(text);
  }
  function textChanged(f) {
    return !f.original || f.original.title !== f.title.trim() || f.original.body !== f.body.trim();
  }

  /* ---------------- photos ---------------- */

  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        let out = "";
        const steps = [[1600, 0.82], [1600, 0.7], [1280, 0.7], [1024, 0.68], [800, 0.62]];
        for (let i = 0; i < steps.length; i++) {
          const scale = Math.min(1, steps[i][0] / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          const g = c.getContext("2d");
          g.fillStyle = "#fff"; // a transparent poster would otherwise turn black
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          out = c.toDataURL("image/jpeg", steps[i][1]);
          if (out.length <= PHOTO_TARGET) break;
        }
        URL.revokeObjectURL(url);
        resolve(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("not an image")); };
      img.src = url;
    });
  }

  async function addFiles(list) {
    const draft = form;
    for (const file of Array.from(list || [])) {
      if (draft.images.length >= MAX_PHOTOS) { toast(s("tooMany"), "error"); break; }
      try { draft.images.push({ data: await shrink(file) }); }
      catch (_) { toast(s("badPhoto"), "error"); }
    }
    if (draft === form) paintThumbs();
  }

  /* ---------------- translation ---------------- */

  function chunks(line) {
    const out = [];
    let rest = line;
    while (rest.length > 350) {
      let cut = rest.lastIndexOf(" ", 350);
      if (cut < 150) cut = 350;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    out.push(rest);
    return out;
  }

  // Line by line, so the layout survives and each request stays short.
  // Resolves to null when the translation service could not be reached.
  async function translate(text, target) {
    if (!text) return "";
    const TR = J.translate;
    if (!TR) return null;
    const lines = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) { lines.push(""); continue; }
      let joined = "";
      for (const part of chunks(line)) {
        const res = await TR.text(part, GOOGLE[target] || target);
        if (!res || res.src == null) return null;
        joined += res.text;
      }
      lines.push(joined);
    }
    return lines.join("\n");
  }

  /* The request body for the current draft. `translateMissing` fills the other
     languages; the preview skips it until asked for another language. */
  async function build(translateMissing) {
    const f = form;
    const source = sourceOf(f);
    const title = f.title.trim();
    const body = f.body.trim();
    const texts = {};
    const auto = [];
    let failed = false;
    let lost = false;     // wording that would be replaced, but could not be
    if (title || body) texts[source] = { title, body };
    if (!f.same && (title || body)) {
      const changed = textChanged(f);
      for (const lang of LANGS) {
        if (lang === source) continue;
        const have = f.others[lang] || {};
        const typed = (have.title || "").trim() || (have.body || "").trim();
        // A machine translation of the old text is always redone. Other
        // wording is redone too unless they unticked the box or just fixed it.
        const stale = changed && !f.touched.includes(lang) && (f.auto.includes(lang) || (!!f.id && f.retranslate));
        if (typed && !stale) {
          texts[lang] = { title: (have.title || "").trim(), body: (have.body || "").trim() };
          if (f.auto.includes(lang)) auto.push(lang);
          continue;
        }
        if (!translateMissing) continue;
        const t = await translate(title, lang);
        const b = await translate(body, lang);
        if (t == null || b == null) { failed = true; if (typed) lost = true; continue; }
        texts[lang] = { title: t, body: b };
        auto.push(lang);
      }
    }
    return {
      failed,
      lost,
      payload: {
        texts, auto, source, same: f.same,
        images: f.images,
        startsOn: f.startsOn || null, endsOn: f.endsOn || null,
        popup: f.popup, active: f.active,
      },
    };
  }

  /* ---------------- server ---------------- */

  function errorText(res) {
    if (res.offline) return s("offline");
    if (res.code === "EMPTY") return s("needSomething");
    if (res.code === "BAD_DATE") return s("badDate");
    if (res.code === "BAD_PHOTO" || res.code === "PHOTO_TOO_LARGE") return s("badPhoto");
    if (res.code === "TOO_MANY_PHOTOS") return s("tooMany");
    return s("failed").replace("{error}", res.error || "");
  }

  async function load() {
    const res = await J.api.get("/api/announcements/all");
    loadError = !Array.isArray(res);
    if (!loadError) items = res;
    paintList();
  }

  async function publish() {
    if (busy) return;
    const f = form;
    if (!f.title.trim() && !f.body.trim() && !f.images.length) { toast(s("needSomething"), "error"); return; }
    if (f.endsOn && (f.endsOn < (f.startsOn || f.endsOn) || (!f.id && f.endsOn < today()))) {
      toast(s("badDate"), "error"); return;
    }
    busy = true; paintButtons();
    const { payload, failed, lost } = await build(true);
    if (lost) { busy = false; paintButtons(); toast(s("trKeep"), "error"); return; }
    const res = f.id
      ? await J.api.put("/api/announcements/" + encodeURIComponent(f.id), payload)
      : await J.api.post("/api/announcements", payload);
    busy = false;
    if (!res || res.error) { paintButtons(); toast(errorText(res || {}), "error"); return; }
    const later = payload.startsOn && payload.startsOn > today();
    toast(failed ? s("trFailed") : later ? s("savedLater") : f.id && !f.active ? s("saved") : s("published"),
      failed ? "error" : "success");
    if (form === f) form = blank(); // they may have opened another one meanwhile
    paintForm();
    load();
  }

  async function preview(lang) {
    if (busy) return;
    const f = form;
    if (!f.title.trim() && !f.body.trim() && !f.images.length) { toast(s("needSomething"), "error"); return; }
    const source = sourceOf(f);
    previewLang = lang || uiLang();
    busy = true; paintButtons();
    const { payload } = await build(previewLang !== source && !f.same);
    busy = false; paintButtons();
    J.announcements.show([{
      id: "preview", texts: payload.texts, same: payload.same, source: payload.source,
      images: f.images.map((i) => i.data || i.id),
    }], previewLang);
  }

  function asPayload(a, changes) {
    return Object.assign({
      texts: a.texts, same: a.same, source: a.source, auto: a.auto,
      images: a.images.map((id) => ({ id })),
      startsOn: a.startsOn, endsOn: a.endsOn, popup: a.popup, active: a.active,
    }, changes);
  }

  async function setActive(a, active) {
    const res = await J.api.put("/api/announcements/" + encodeURIComponent(a.id), asPayload(a, { active }));
    if (!res || res.error) { toast(errorText(res || {}), "error"); return; }
    toast(s("saved"), "success");
    if (form.id === a.id) form.active = active;
    load();
  }

  async function remove(a) {
    if (!window.confirm(s("delConfirm"))) return;
    const res = await J.api.del("/api/announcements/" + encodeURIComponent(a.id));
    if (!res || res.error) { toast(errorText(res || {}), "error"); return; }
    toast(s("deleted"), "success");
    if (form.id === a.id) { form = blank(); paintForm(); }
    load();
  }

  function edit(a) {
    const src = a.texts[a.source] || {};
    const others = {};
    LANGS.forEach((l) => { if (l !== a.source && a.texts[l]) others[l] = Object.assign({}, a.texts[l]); });
    form = Object.assign(blank(), {
      id: a.id, title: src.title || "", body: src.body || "", source: a.source,
      same: a.same, sameTouched: true, others, auto: (a.auto || []).slice(),
      original: { title: src.title || "", body: src.body || "" },
      images: a.images.map((id) => ({ id })),
      startsOn: a.startsOn || "", endsOn: a.endsOn || "", popup: a.popup, active: a.active,
    });
    paintForm();
    root.querySelector(".ann-form").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---------------- drawing ---------------- */

  function el(tag, props, kids) {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    (kids || []).forEach((k) => { if (k) e.append(k); });
    return e;
  }
  function field(label, control) {
    return el("div", { className: "field" }, [el("label", { textContent: label }), control]);
  }
  function check(label, checked, onchange) {
    const box = el("input", { type: "checkbox", checked });
    box.addEventListener("change", () => onchange(box.checked));
    return el("label", { className: "ann-check" }, [box, el("span", { textContent: label })]);
  }
  function input(type, value, oninput, extra) {
    const e = el("input", Object.assign({ type }, extra));
    e.value = value;
    e.addEventListener("input", () => oninput(e.value));
    return e;
  }
  function area(value, oninput, extra) {
    const e = el("textarea", extra);
    e.value = value;
    e.addEventListener("input", () => oninput(e.value));
    return e;
  }
  function button(label, cls, onclick) {
    const b = el("button", { type: "button", className: cls, textContent: label });
    b.addEventListener("click", onclick);
    return b;
  }

  function paintThumbs() {
    const wrap = root.querySelector(".ann-thumbs");
    if (!wrap) return;
    wrap.textContent = "";
    form.images.forEach((im, i) => {
      const img = el("img", { alt: "", src: im.data || J.config.apiBase + "/api/announcements/image/" + im.id });
      const x = button("×", "", () => { form.images.splice(i, 1); paintThumbs(); });
      x.title = s("remove"); x.setAttribute("aria-label", s("remove"));
      wrap.append(el("div", { className: "ann-thumb" }, [img, x]));
    });
  }

  function paintButtons() {
    const go = root.querySelector(".ann-go");
    if (!go) return;
    go.disabled = busy;
    go.textContent = busy ? s("publishing") : s(form.id ? "save" : "publish");
    root.querySelector(".ann-preview").disabled = busy;
  }

  function paintOthers(holder) {
    holder.textContent = "";
    if (form.same) return;
    const source = sourceOf(form);
    const det = el("details", { className: "ann-others" }, [el("summary", { textContent: s("others") })]);
    const fill = () => {
      det.querySelectorAll(".ann-lang").forEach((n) => n.remove());
      const src = sourceOf(form);
      det.append(el("div", { className: "ann-lang" }, [el("p", { className: "ed-hint", textContent: s("othersHint") })]));
      LANGS.filter((l) => l !== src).forEach((l) => {
        const v = form.others[l] || { title: "", body: "" };
        const set = (k, val) => {
          form.others[l] = Object.assign({ title: "", body: "" }, form.others[l], { [k]: val });
          form.auto = form.auto.filter((x) => x !== l); // hand-corrected: keep it
          if (!form.touched.includes(l)) form.touched.push(l);
        };
        const name = (J.i18n.LANG_NAMES && J.i18n.LANG_NAMES[l]) || l;
        const see = button(s("preview"), "btn btn-ghost dark", () => preview(l));
        det.append(el("div", { className: "ann-lang" }, [
          field(name + " · " + s("fTitle"), input("text", v.title, (x) => set("title", x))),
          field(name + " · " + s("fBody"), area(v.body, (x) => set("body", x), { rows: 4 })),
          see,
        ]));
      });
    };
    det.addEventListener("toggle", () => { if (det.open) fill(); });
    if (source) holder.append(det);
  }

  function paintForm() {
    const card = root.querySelector(".ann-form");
    card.textContent = "";
    const othersHolder = el("div");
    const sameRow = check(s("same"), form.same, (v) => { form.same = v; form.sameTouched = true; paintOthers(othersHolder); showRetrans(); });
    const retransRow = check(s("retrans"), form.retranslate, (v) => { form.retranslate = v; });
    const showRetrans = () => {
      const kept = Object.keys(form.others).some((l) => l !== sourceOf(form) && !form.auto.includes(l));
      retransRow.style.display = form.id && !form.same && kept && textChanged(form) ? "" : "none";
    };
    const typed = () => {
      showRetrans();
      if (form.sameTouched) return;
      const multi = looksMultilingual(form.title + "\n" + form.body);
      if (multi !== form.same) {
        form.same = multi;
        sameRow.querySelector("input").checked = multi;
        paintOthers(othersHolder);
      }
    };

    const file = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
    file.addEventListener("change", () => { addFiles(file.files).then(() => { file.value = ""; }); });
    const drop = el("div", { className: "ann-drop" }, [
      button(s("addPhotos"), "btn btn-solid", () => file.click()), file,
      el("p", { className: "ed-hint", textContent: s("photoHint") }),
      el("div", { className: "ann-thumbs" }),
    ]);
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });

    card.append(
      el("h3", { textContent: s(form.id ? "editTitle" : "newTitle") }),
      el("p", { className: "ann-step", textContent: s("s1") }),
      field(s("fTitle"), input("text", form.title, (v) => { form.title = v; typed(); }, { placeholder: s("phTitle"), maxLength: 200 })),
      field(s("fBody"), area(form.body, (v) => { form.body = v; typed(); }, { placeholder: s("phBody"), maxLength: 6000 })),
      sameRow, retransRow, othersHolder,
      el("p", { className: "ann-step", textContent: s("s2") }), drop,
      el("p", { className: "ann-step", textContent: s("s3") }),
      el("div", { className: "ann-dates" }, [
        field(s("from"), input("date", form.startsOn, (v) => { form.startsOn = v; })),
        field(s("until"), input("date", form.endsOn, (v) => { form.endsOn = v; })),
      ]),
      el("p", { className: "ed-hint", textContent: s("untilHint") }),
      check(s("popup"), form.popup, (v) => { form.popup = v; }),
      el("div", { className: "ann-actions" }, [
        button(s("preview"), "btn btn-ghost dark ann-preview", () => preview()),
        button("", "btn btn-solid gold ann-go", publish),
        form.id ? button(s("cancel"), "btn btn-ghost dark", () => { form = blank(); paintForm(); }) : null,
      ])
    );
    paintOthers(othersHolder);
    showRetrans();
    paintThumbs();
    paintButtons();
  }

  function dayText(d) {
    const locale = { th: "th-TH", en: "en-GB", ja: "ja-JP", "zh-Hans": "zh-CN", "zh-Hant": "zh-TW" }[uiLang()];
    return new Date(d + "T00:00:00Z").toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }

  function paintList() {
    const list = root.querySelector(".ann-list");
    list.textContent = "";
    list.append(el("h3", { textContent: s("listTitle") }));
    if (loadError) {
      list.append(el("p", { className: "muted", textContent: s("loadFailed") }), button(s("retry"), "btn btn-ghost dark", load));
      return;
    }
    if (!items) return;
    if (!items.length) { list.append(el("p", { className: "muted", textContent: s("empty") })); return; }
    items.forEach((a) => {
      const t = J.announcements.textFor(a, uiLang());
      const when = (a.startsOn ? dayText(a.startsOn) : "") + " – " + (a.endsOn ? dayText(a.endsOn) : s("always"));
      const who = a.updatedByName || a.createdByName;
      list.append(el("div", { className: "ann-card" }, [
        a.images[0] ? el("img", { alt: "", src: J.config.apiBase + "/api/announcements/image/" + a.images[0] }) : null,
        el("div", { className: "ann-card-main" }, [
          el("div", { className: "ann-card-title", textContent: t.title || (t.body || "").slice(0, 60) || s("noTitle") }),
          el("div", { className: "ann-meta" }, [
            el("span", { className: "ann-badge " + a.status, textContent: s(a.status) }),
            document.createTextNode(when + (who ? " · " + s("by").replace("{name}", who) : "")),
          ]),
          el("div", { className: "ann-card-actions" }, [
            button(s("edit"), "", () => edit(a)),
            button(s("preview"), "", () => J.announcements.show([a], uiLang())),
            button(s(a.active ? "hide" : "unhide"), "", () => setActive(a, !a.active)),
            button(s("del"), "danger", () => remove(a)),
          ]),
        ]),
      ]));
    });
  }

  // The heading is in staff.html so the guide's "?" has a title to sit beside.
  function paintHeading() {
    const h2 = root.querySelector("h2");
    const help = h2.querySelector("button");
    h2.textContent = s("title");
    if (help) h2.appendChild(help);
    root.querySelector(".panel-lede").textContent = s("lede");
  }

  function mount() {
    root = document.getElementById("panel-announce");
    if (!root) return false;
    if (!root.dataset.mounted) {
      root.dataset.mounted = "1";
      document.head.appendChild(el("style", { textContent: CSS }));
      form = blank();
      paintHeading();
      root.append(
        el("div", { className: "editor-card ann-form" }),
        el("div", { className: "editor-card ann-list" })
      );
      paintForm();
    }
    return true;
  }

  /* Called by staff.js whenever the panel is (re)rendered. The form is only
     drawn once, so a half-written notice survives switching panels. */
  function render() {
    if (mount()) load();
  }

  document.addEventListener("jpark:langchange", () => {
    if (!root || !root.dataset.mounted) return;
    paintHeading();
    paintForm();
    paintList();
  });

  J.announceAdmin = { render };
})();
