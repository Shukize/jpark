/* One-off: the swimming-pool maintenance notice the hotel asked for on
   2026-12-23, with its own wording in Thai, Japanese, English and Simplified
   Chinese (Traditional is a conversion of the Simplified text).

   ON CONFLICT DO NOTHING on a fixed id: staff may edit, hide or delete it
   (deletion is soft) and a restart never brings the original back. It stops
   showing by itself after 12 January 2027; this file can be deleted after
   that. */
'use strict';

const ID = 'ann_pool_maintenance_2027_01';

const texts = {
  th: {
    title: '⚠️ ซ่อมบำรุงสระว่ายน้ำวันที่ 2-12 มกราคม 2570',
    body: [
      'แจ้งข้อมูลการใช้บริการสระว่ายน้ำ (ตั้งแต่วันนี้ – 12 ม.ค. 2027)',
      'เนื่องจากบางพื้นที่รอบสระว่ายน้ำอยู่ระหว่างรอการซ่อมบำรุง ตั้งแต่วันนี้จนถึงระหว่างช่วงดำเนินการซ่อมแซม หากลูกค้ายังประสงค์จะลงเล่นน้ำ รบกวนใช้ความระมัดระวังเป็นพิเศษ ระวังพื้นลื่น/จุดชำรุด และดูแลความปลอดภัยของตัวเองเป็นหลักนะครับ/คะ ทั้งนี้ ทางโรงแรมขอสงวนสิทธิ์ในการรับผิดชอบหรือให้ความช่วยเหลือด้านการรักษาพยาบาลหากเกิดอุบัติเหตุจากการใช้งานในพื้นที่ดังกล่าว',
      'ขออภัยในความไม่สะดวกและขอบคุณที่เข้าใจครับ/ค่ะ🙏',
    ].join('\n'),
  },
  ja: {
    title: '🔺 プール改修・メンテナンス：2027年1月2日～12日🔻',
    body: [
      'プールご利用に関するご案内（本日から2027年1月12日まで）',
      '現在、プール周辺の一部エリアにて改修・メンテナンスを予定しております。本日から改修期間中にかけて、ご利用をご希望のお客様は、滑りやすい箇所や破損箇所に十分ご注意のうえ、ご自身の安全を最優先にご利用くださいますようお願い申し上げます。なお、万が一ご利用中に事故が発生した場合、当ホテルでは医療費や治療等のサポートおよび責任を負いかねますので、あらかじめご了承ください。',
      'ご不便をおかけいたしますが、何卒ご理解のほどよろしくお願いいたします。',
    ].join('\n'),
  },
  en: {
    title: '🏊 Swimming pool maintenance: 2–12 January 2027❌',
    body: [
      'Swimming Pool Notice (Effective Today – 12 Jan 2027)',
      'Some areas around the pool are currently awaiting maintenance. From today through the renovation period, if you still wish to use the pool, please exercise extra caution, watch out for slippery surfaces/damaged spots, and prioritize your own safety. Please note that the hotel reserves the right to decline responsibility or medical assistance for any accidents occurring during use.',
      'We apologize for any inconvenience and thank you for your understanding.',
    ].join('\n'),
  },
  'zh-Hans': {
    title: '❗️游泳池维修保养：2027年1月2日 – 12日',
    body: [
      '游泳池使用提示（即日起 – 2027年1月12日）',
      '游泳池周边部分区域目前正在等待维修保养。从即日起至维修期间，如您仍希望下水使用，请务必提高警惕，注意防滑及损坏区域，并将自身安全放在首位。请注意，如在使用期间发生任何意外，酒店保留不承担相关医疗救助及责任的权利。',
      '对于由此带来的不便，我们深表歉意，感谢您的理解与配合。',
    ].join('\n'),
  },
  'zh-Hant': {
    title: '❗️游泳池維修保養：2027年1月2日 – 12日',
    body: [
      '游泳池使用提示（即日起 – 2027年1月12日）',
      '游泳池周邊部分區域目前正在等待維修保養。從即日起至維修期間，如您仍希望下水使用，請務必提高警覺，注意防滑及損壞區域，並將自身安全放在首位。請注意，如在使用期間發生任何意外，飯店保留不承擔相關醫療救助及責任的權利。',
      '對於由此帶來的不便，我們深表歉意，感謝您的理解與配合。',
    ].join('\n'),
  },
};

module.exports = async function seedAnnouncements(db) {
  await db.query(
    `INSERT INTO site_announcements
       (id, content, starts_on, ends_on, created_by_name, updated_by_name)
     VALUES ($1, $2, '2026-12-23', '2027-01-12', 'J Park Hotel', 'J Park Hotel')
     ON CONFLICT (id) DO NOTHING`,
    [ID, JSON.stringify({ texts, source: 'th', same: false, auto: [] })]
  );
};
