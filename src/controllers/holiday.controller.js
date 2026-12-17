// ไฟล์: src/controllers/holiday.controller.js
// [ปฏิทิน HR] จัดการวันหยุด / วันทำงานพิเศษของหน่วยงาน (ตาราง org_holidays)
//   ดู: ทุกคนที่ login (ปฏิทินทุกหน้าใช้แสดงชื่อวันหยุด)
//   เพิ่ม/แก้/ลบ/คิดใหม่: HR + ผอ.
//   ทุกครั้งที่เปลี่ยน → คิด OT ของวันนั้นใหม่อัตโนมัติ (เฉพาะรายการที่ยัง 'รอยืนยัน')

import { query } from '../config/db.js';
import {
  ensureHolidaysLoaded, invalidateHolidays, getHolidaySource, isTableMissing,
} from '../services/holiday.service.js';
import { HOLIDAYS as CODE_HOLIDAYS } from '../config/holidays.js';
import { recalcOtForDates, recalcMessage } from '../services/ot-recalc.service.js';

const KINDS = ['holiday', 'workday'];
const NO_TABLE_MSG = 'ยังไม่ได้สร้างตารางวันหยุดในฐานข้อมูล — ให้รันไฟล์ migrations/2569-12-15_add_org_holidays.sql ก่อน (ตอนนี้ระบบใช้วันหยุดชุดเดิมในโค้ดไปก่อน)';

const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !isNaN(new Date(`${s}T00:00:00Z`).getTime())
  && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const isWeekendStr = (s) => { const wd = new Date(`${s}T00:00:00Z`).getUTCDay(); return wd === 0 || wd === 6; };

const validate = ({ date, name, kind }, { needDate = true } = {}) => {
  if (needDate && !isDateStr(date)) return 'รูปแบบวันที่ไม่ถูกต้อง';
  if (!name || !String(name).trim()) return 'กรุณาระบุชื่อวัน';
  if (String(name).trim().length > 150) return 'ชื่อวันยาวเกิน 150 ตัวอักษร';
  if (!KINDS.includes(kind)) return 'ประเภทวันไม่ถูกต้อง';
  return null;
};

// GET /api/holidays?year=2026 → { source, holidays: [{ id, date, name, kind }] }
export const listHolidays = async (req, res) => {
  try {
    const year = Number(req.query.year) || null;
    // ยังใช้รายการในโค้ดอยู่ → ลองโหลดจาก DB ใหม่ทุกครั้ง (เพิ่งรัน migration จะเห็นทันที)
    await ensureHolidaysLoaded({ force: getHolidaySource() !== 'db' });
    const source = getHolidaySource();
    let rows;
    if (source === 'db') {
      rows = await query(
        `SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date, name, kind
           FROM org_holidays
          ${year ? 'WHERE YEAR(holiday_date) = ?' : ''}
          ORDER BY holiday_date ASC`,
        year ? [year] : []
      );
    } else {
      rows = Object.entries(CODE_HOLIDAYS)
        .filter(([d]) => !year || d.startsWith(`${year}-`))
        .map(([date, name]) => ({ id: null, date, name, kind: 'holiday' }));
    }
    res.json({ source, holidays: rows });
  } catch (err) {
    console.error('Error listHolidays:', err);
    res.status(500).json({ message: err.message });
  }
};

// POST /api/holidays  body: { date, name, kind }
export const createHoliday = async (req, res) => {
  try {
    const { date, name, kind = 'holiday' } = req.body || {};
    const bad = validate({ date, name, kind });
    if (bad) return res.status(400).json({ message: bad });
    if (kind === 'workday' && !isWeekendStr(date)) {
      return res.status(400).json({ message: 'วันทำงานพิเศษใช้ได้เฉพาะวันเสาร์/อาทิตย์ (วันธรรมดาเป็นวันทำงานอยู่แล้ว)' });
    }
    let ins;
    try {
      ins = await query(
        'INSERT INTO org_holidays (holiday_date, name, kind, created_by) VALUES (?, ?, ?, ?)',
        [date, String(name).trim(), kind, req.user.id]
      );
    } catch (err) {
      if (isTableMissing(err)) return res.status(503).json({ message: NO_TABLE_MSG });
      if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'วันนี้มีอยู่ในปฏิทินแล้ว — กดแก้ไขแทน' });
      throw err;
    }
    invalidateHolidays();
    const rc = await recalcOtForDates([date]);
    res.status(201).json({
      message: `บันทึก${kind === 'workday' ? 'วันทำงานพิเศษ' : 'วันหยุด'}แล้ว${recalcMessage(rc) ? ' · ' + recalcMessage(rc) : ''}`,
      holiday: { id: ins.insertId, date, name: String(name).trim(), kind },
      recalc: rc,
    });
  } catch (err) {
    console.error('Error createHoliday:', err);
    res.status(500).json({ message: err.message });
  }
};

// PUT /api/holidays/:id  body: { name, kind }  (เปลี่ยนวันที่ไม่ได้ — ลบแล้วเพิ่มใหม่แทน)
export const updateHoliday = async (req, res) => {
  try {
    const { name, kind = 'holiday' } = req.body || {};
    const bad = validate({ name, kind }, { needDate: false });
    if (bad) return res.status(400).json({ message: bad });
    let rows;
    try {
      rows = await query(`SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date FROM org_holidays WHERE id = ?`, [req.params.id]);
    } catch (err) {
      if (isTableMissing(err)) return res.status(503).json({ message: NO_TABLE_MSG });
      throw err;
    }
    if (rows.length === 0) return res.status(404).json({ message: 'ไม่พบวันนี้ในปฏิทิน' });
    const { date } = rows[0];
    if (kind === 'workday' && !isWeekendStr(date)) {
      return res.status(400).json({ message: 'วันทำงานพิเศษใช้ได้เฉพาะวันเสาร์/อาทิตย์' });
    }
    await query('UPDATE org_holidays SET name = ?, kind = ? WHERE id = ?', [String(name).trim(), kind, req.params.id]);
    invalidateHolidays();
    const rc = await recalcOtForDates([date]);
    res.json({
      message: `แก้ไขแล้ว${recalcMessage(rc) ? ' · ' + recalcMessage(rc) : ''}`,
      holiday: { id: Number(req.params.id), date, name: String(name).trim(), kind },
      recalc: rc,
    });
  } catch (err) {
    console.error('Error updateHoliday:', err);
    res.status(500).json({ message: err.message });
  }
};

// DELETE /api/holidays/:id
export const deleteHoliday = async (req, res) => {
  try {
    let rows;
    try {
      rows = await query(`SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS date FROM org_holidays WHERE id = ?`, [req.params.id]);
    } catch (err) {
      if (isTableMissing(err)) return res.status(503).json({ message: NO_TABLE_MSG });
      throw err;
    }
    if (rows.length === 0) return res.status(404).json({ message: 'ไม่พบวันนี้ในปฏิทิน' });
    await query('DELETE FROM org_holidays WHERE id = ?', [req.params.id]);
    invalidateHolidays();
    const rc = await recalcOtForDates([rows[0].date]);
    res.json({ message: `ลบออกจากปฏิทินแล้ว${recalcMessage(rc) ? ' · ' + recalcMessage(rc) : ''}`, recalc: rc });
  } catch (err) {
    console.error('Error deleteHoliday:', err);
    res.status(500).json({ message: err.message });
  }
};

// POST /api/holidays/recalc  body: { date } — ปุ่ม "คิด OT วันนี้ใหม่" (หลังตีกลับรายการที่ล็อกไว้)
export const recalcDate = async (req, res) => {
  try {
    const { date } = req.body || {};
    if (!isDateStr(date)) return res.status(400).json({ message: 'รูปแบบวันที่ไม่ถูกต้อง' });
    const rc = await recalcOtForDates([date]);
    res.json({ message: recalcMessage(rc) || 'วันนี้ไม่มีรายการ OT ที่ต้องคิดใหม่', recalc: rc });
  } catch (err) {
    console.error('Error recalcDate:', err);
    res.status(500).json({ message: err.message });
  }
};
