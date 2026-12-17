// ไฟล์: src/services/holiday.service.js
// [ปฏิทิน HR] วันหยุด/วันทำงานพิเศษของหน่วยงาน — อ่านจากตาราง org_holidays (HR แก้ในหน้า "ปฏิทิน HR")
//   แทน config/holidays.js ที่เคยฝังในโค้ด (15 ธ.ค. 69)
//
//   kind = 'holiday' → วันหยุด (คิด OT แบบวันหยุด: นับจากเวลาเข้า, เหมา 300 / ชม.ละ 60)
//   kind = 'workday' → วันทำงานพิเศษ (เสาร์/อาทิตย์ที่ต้องมาทำงานปกติ → คิด OT แบบวันธรรมดา นับจาก 17:00)
//
//   เก็บไว้ในหน่วยความจำ (cache) ให้ฟังก์ชันเช็กวันหยุดเรียกได้ทันทีแบบไม่ต้องรอ DB
//   → ทุกจุดที่ใช้ ต้องเรียก ensureHolidaysLoaded() ก่อน (upload, PDF ใบลงเวลา, holiday controller)
//
//   ⚠️ ถ้ายังไม่ได้สร้างตาราง org_holidays (ยังไม่รัน migrations/2569-12-15_add_org_holidays.sql)
//      → ใช้รายการเดิมจาก config/holidays.js ไปก่อน ระบบเดิมทำงานได้ตามปกติ (แค่ HR ยังแก้ปฏิทินไม่ได้)

import { query } from '../config/db.js';
import { HOLIDAYS as CODE_HOLIDAYS } from '../config/holidays.js';

const CACHE_MS = 5 * 60 * 1000;   // โหลดใหม่ทุก 5 นาที (เผื่อมีคนแก้ตารางตรง ๆ ผ่าน SQL)

let cache = new Map();            // 'YYYY-MM-DD' → { id, name, kind }
let loadedAt = 0;
let source = 'none';              // 'db' | 'code' (ยังไม่มีตาราง)
let loading = null;

const fromCode = () => {
  const m = new Map();
  for (const [date, name] of Object.entries(CODE_HOLIDAYS)) m.set(date, { id: null, name, kind: 'holiday' });
  return m;
};

// 'YYYY-MM-DD' จาก Date/string (อิงเวลาท้องถิ่น — แบบเดียวกับ config/holidays.js เดิม)
export const toDateKey = (dateInput) => {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return dateInput;
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const isTableMissing = (err) => err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146);

// โหลดวันหยุดจากฐานข้อมูล (force = โหลดใหม่เดี๋ยวนี้)
export const ensureHolidaysLoaded = async ({ force = false } = {}) => {
  if (!force && loadedAt && Date.now() - loadedAt < CACHE_MS) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const rows = await query(
        `SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d, name, kind FROM org_holidays`
      );
      const m = new Map();
      for (const r of rows) m.set(r.d, { id: r.id, name: r.name, kind: r.kind === 'workday' ? 'workday' : 'holiday' });
      cache = m;
      source = 'db';
    } catch (err) {
      if (!isTableMissing(err)) console.error('[ปฏิทิน HR] โหลดวันหยุดไม่สำเร็จ ใช้รายการในโค้ดแทน:', err.message);
      cache = fromCode();
      source = 'code';
    }
    loadedAt = Date.now();
  })();
  try { await loading; } finally { loading = null; }
};

export const invalidateHolidays = () => { loadedAt = 0; };
export const getHolidaySource = () => source;

// ข้อมูลวันพิเศษของวันนั้น { id, name, kind } หรือ null
export const getSpecialDay = (dateInput) => {
  const key = toDateKey(dateInput);
  if (!key) return null;
  if (!loadedAt) cache = cache.size ? cache : fromCode();   // ยังไม่เคยโหลด → ใช้รายการในโค้ดกันพลาด
  return cache.get(key) || null;
};

// ชื่อวันหยุด (เฉพาะ kind = holiday) ไม่ใช่ → null
export const getHolidayName = (dateInput) => {
  const s = getSpecialDay(dateInput);
  return s && s.kind === 'holiday' ? s.name : null;
};

export const isPublicHoliday = (dateInput) => getHolidayName(dateInput) !== null;

// "วันหยุด" สำหรับคิด OT = เสาร์/อาทิตย์ หรือ วันหยุดของหน่วยงาน — ยกเว้นวันทำงานพิเศษ
export const isAnyHoliday = (dateInput) => {
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return false;
  const s = getSpecialDay(d);
  if (s?.kind === 'workday') return false;
  if (s?.kind === 'holiday') return true;
  const wd = d.getDay();
  return wd === 0 || wd === 6;
};

// ป้ายประเภทวัน (ใบลงเวลา): ชื่อวันหยุด / 'วันเสาร์' / 'วันอาทิตย์' / null (วันทำงาน)
export const getDayOffLabel = (dateInput) => {
  const name = getHolidayName(dateInput);
  if (name) return name;
  if (!isAnyHoliday(dateInput)) return null;
  const d = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
  return d.getDay() === 0 ? 'วันอาทิตย์' : 'วันเสาร์';
};
