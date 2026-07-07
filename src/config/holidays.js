// ไฟล์: src/config/holidays.js
// [Phase 3.1] วันหยุดราชการไทย — ฝังในโค้ด (ไม่ต้องมีเมนูจัดการ)
//   ใช้ 2 ที่: (1) calculateOT คิดวันหยุดนักขัตฤกษ์เป็นเหมา 300
//            (2) ใบลงเวลา + ปฏิทิน MyOT แสดงชื่อวันหยุด
//   ⚠️ วันหยุดเลื่อนตามปฏิทินจันทรคติทุกปี — ปีใหม่ต้องเพิ่ม key ปีนั้นในไฟล์นี้
//   ที่มา: ปฏิทินวันหยุดราชการ 2569

// key = 'YYYY-MM-DD' (ค.ศ.) → ชื่อวันหยุด
const HOLIDAYS = {
  // ───────── ปี 2569 (2026) ─────────
  '2026-01-01': 'วันขึ้นปีใหม่',
  '2026-01-02': 'วันหยุดพิเศษ',
  '2026-03-03': 'วันมาฆบูชา',
  '2026-04-06': 'วันจักรี',
  '2026-04-13': 'วันสงกรานต์',
  '2026-04-14': 'วันสงกรานต์',
  '2026-04-15': 'วันสงกรานต์',
  '2026-05-01': 'วันแรงงานแห่งชาติ',
  '2026-05-04': 'วันฉัตรมงคล',
  '2026-05-13': 'วันพืชมงคล',
  '2026-05-31': 'วันวิสาขบูชา',
  '2026-06-01': 'วันหยุดชดเชยวันวิสาขบูชา',
  '2026-06-03': 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี',
  '2026-07-28': 'วันเฉลิมพระชนมพรรษา ร.10',
  '2026-07-29': 'วันอาสาฬหบูชา',
  '2026-07-30': 'วันเข้าพรรษา',
  '2026-08-12': 'วันแม่แห่งชาติ',
  '2026-10-13': 'วันคล้ายวันสวรรคต ร.9',
  '2026-10-23': 'วันปิยมหาราช',
  '2026-12-05': 'วันพ่อแห่งชาติ',
  '2026-12-07': 'วันหยุดชดเชยวันพ่อแห่งชาติ',
  '2026-12-10': 'วันรัฐธรรมนูญ',
  '2026-12-31': 'วันสิ้นปี',
};

// แปลง Date / string → 'YYYY-MM-DD' (อิงเวลาท้องถิ่น ไม่ใช่ UTC กัน timezone shift)
const toKey = (dateInput) => {
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

// คืนชื่อวันหยุดนักขัตฤกษ์ ถ้าวันนั้นเป็นวันหยุด (ไม่นับเสาร์/อาทิตย์), ไม่ใช่ → null
export const getHolidayName = (dateInput) => {
  const key = toKey(dateInput);
  if (!key) return null;
  return HOLIDAYS[key] || null;
};

// เช็คว่าเป็นวันหยุด "ราชการ" (นักขัตฤกษ์) ไหม — ไม่รวมเสาร์/อาทิตย์
export const isPublicHoliday = (dateInput) => getHolidayName(dateInput) !== null;

// เช็คว่าเป็น "วันหยุด" รวม เสาร์/อาทิตย์ + นักขัตฤกษ์
export const isAnyHoliday = (dateInput) => {
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return false;
  const wd = d.getDay();
  if (wd === 0 || wd === 6) return true;        // เสาร์/อาทิตย์
  return isPublicHoliday(d);                      // นักขัตฤกษ์
};

// คืน "ป้ายเหตุผล" สำหรับช่องประเภทวันลา (ใช้ในใบลงเวลา)
//   - นักขัตฤกษ์ → ชื่อวันหยุด
//   - เสาร์/อาทิตย์ → 'วันเสาร์'/'วันอาทิตย์'
//   - วันธรรมดา → null (ไม่ใช่วันหยุด)
export const getDayOffLabel = (dateInput) => {
  const name = getHolidayName(dateInput);
  if (name) return name;
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  const wd = d.getDay();
  if (wd === 0) return 'วันอาทิตย์';
  if (wd === 6) return 'วันเสาร์';
  return null;
};

export { HOLIDAYS };