// ไฟล์: src/services/ot-recalc.service.js
// [ปฏิทิน HR] คิด OT ใหม่ของ "วันที่กำหนด" หลัง HR เพิ่ม/แก้/ลบวันหยุดในปฏิทิน (ผู้ใช้เลือก 15 ธ.ค. 69)
//   - คิดใหม่เฉพาะรายการที่ยังไม่ส่งอนุมัติ ('รอยืนยัน' + ชื่อเก่า) และรายการที่ HR ยกเลิกไว้
//     (ยกเลิกไว้ก็คิดใหม่ด้วย ถ้าวันหลังกด "คืนค่า" ยอดจะได้ถูกต้อง — ยอดของรายการที่ยกเลิกไม่ถูกนับอยู่แล้ว)
//   - รายการที่ส่งอนุมัติแล้ว → ไม่แตะ แต่ส่งรายชื่อกลับไปเตือน (ต้องตีกลับก่อน)
//   - ใช้สูตรเดียวกับตอน import (services/ot-calc.service.js) + เวลาเข้า/ออกที่บันทึกไว้

import { query } from '../config/db.js';
import { calculateOT } from './ot-calc.service.js';
import { ensureHolidaysLoaded } from './holiday.service.js';
import { HR_CANCEL_STATUS, PRE_CONFIRM_STATUSES, LOCKED_STATUSES } from '../config/ot-status.js';

const sameNum = (a, b) => Math.abs(Number(a || 0) - Number(b || 0)) < 0.001;

// dates = ['YYYY-MM-DD', ...] → { changed, checked, locked: [{ empId, fullname, status, date }] }
export const recalcOtForDates = async (dates) => {
  const list = [...new Set(dates)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const result = { changed: 0, checked: 0, locked: [] };
  if (list.length === 0) return result;

  await ensureHolidaysLoaded({ force: true });
  const ph = list.map(() => '?').join(',');
  const rows = await query(
    `SELECT id, empId, fullname, DATE_FORMAT(date_work, '%Y-%m-%d') AS d,
            time_start, time_end, type, hours, rate, total, status
       FROM ot_records
      WHERE date_work IN (${ph})`,
    list
  );

  const editable = [...PRE_CONFIRM_STATUSES, HR_CANCEL_STATUS];
  for (const r of rows) {
    if (!r.time_start || !r.time_end) continue;
    const ot = calculateOT(r.d, String(r.time_start).substring(0, 5), String(r.time_end).substring(0, 5));
    if (!ot) continue;
    result.checked++;
    const differs = ot.type !== r.type || !sameNum(ot.hours, r.hours) || !sameNum(ot.rate, r.rate) || !sameNum(ot.total, r.total);
    if (!differs) continue;

    if (editable.includes(r.status)) {
      // เงื่อนไขสถานะใน UPDATE กันกรณีพนักงานกดยืนยันพร้อมกันพอดี
      const upd = await query(
        `UPDATE ot_records SET type = ?, hours = ?, rate = ?, total = ?
          WHERE id = ? AND status = ?`,
        [ot.type, ot.hours, ot.rate, ot.total, r.id, r.status]
      );
      if (upd.affectedRows > 0) result.changed++;
    } else if (LOCKED_STATUSES.includes(r.status)) {
      result.locked.push({ empId: r.empId, fullname: r.fullname, status: r.status, date: r.d });
    }
  }
  return result;
};

// ข้อความสรุปผลสำหรับแสดงในหน้าเว็บ
export const recalcMessage = (rc) => {
  const parts = [];
  if (rc.changed > 0) parts.push(`คิด OT ใหม่ ${rc.changed} รายการ`);
  else if (rc.checked > 0) parts.push('ยอด OT ที่นำเข้าไว้ไม่ต้องเปลี่ยน');
  if (rc.locked.length > 0) {
    const names = [...new Set(rc.locked.map((l) => `${l.empId} ${l.fullname || ''}`.trim()))].slice(0, 5).join(', ');
    parts.push(`⚠️ ${rc.locked.length} รายการส่งอนุมัติแล้ว จึงไม่ได้คิดใหม่ (${names}) — ` +
      'ให้ผู้อนุมัติตีกลับจนเป็น "รอยืนยัน" แล้วกด "คิด OT วันนี้ใหม่" ในปฏิทิน HR');
  }
  return parts.join(' · ');
};
