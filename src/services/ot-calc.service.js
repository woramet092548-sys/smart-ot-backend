// ไฟล์: src/services/ot-calc.service.js
// [ปฏิทิน HR] สูตรคิด OT รายวัน — ใช้ร่วมกัน 2 ที่
//   1) routes/upload.routes.js           ตอนนำเข้าไฟล์สแกนนิ้ว
//   2) controllers/holiday.controller.js ตอน HR เพิ่ม/แก้/ลบวันหยุด → คิด OT ของวันนั้นใหม่
//   กฎ (เวลาเลิกงาน, เรท, เพดาน) แก้ที่ config/ot-rules.js ที่เดียว

import { OT_CONFIG } from '../config/ot-rules.js';
import { isAnyHoliday } from './holiday.service.js';

// ─────────────────────────────────────────────────────────────
// คำนวณ OT (ย้ายมาจาก routes/upload.routes.js — 15 ธ.ค. 69 ไม่ได้เปลี่ยนสูตร)
// [Phase 2.5] วันธรรมดา: นับจาก WORK_END_TIME (17:00) ตามจริง, ปัดลงชั่วโมงเต็ม (Math.floor), สูงสุด 3 ชม.
// [Phase 2.5] วันหยุด: โหมด FLAT = ถ้ามีชั่วโมงทำงาน > 0 ได้ 300 เหมา (ไม่สนชั่วโมง)
//             โหมด HOURLY = คิด hours × WEEKEND_RATE สูงสุด 5 ชม. (logic เดิม เผื่ออาจารย์เปลี่ยน)
//   คืนค่า reason = เหตุผลถ้าไม่ได้ OT (เผื่อใช้แสดงใน "กดดูรายละเอียด" กลุ่ม C2)
// ─────────────────────────────────────────────────────────────
export const calculateOT = (dateWork, timeStart, timeEnd) => {
  const [y, mo, d] = dateWork.split('-').map(Number);
  const dateObj = new Date(y, mo - 1, d);
  if (isNaN(dateObj.getTime())) return null;

  const dayOfWeek = dateObj.getDay();
  // [Phase 3.1] วันหยุด = เสาร์/อาทิตย์ "หรือ" วันหยุดนักขัตฤกษ์
  // [ปฏิทิน HR] ดูจากตาราง org_holidays ผ่าน holiday.service.js
  //   (วันทำงานพิเศษ = เสาร์/อาทิตย์ที่ให้คิดแบบวันธรรมดา) — ต้องเรียก ensureHolidaysLoaded() ก่อน
  const isWeekend = isAnyHoliday(dateObj);
  const type = isWeekend ? 'วันหยุด' : 'วันธรรมดา';

  // เวลาเริ่มนับ OT: วันหยุดนับจากเวลาเข้า, วันธรรมดานับจาก WORK_END_TIME (17:00)
  const otStartTime = isWeekend ? timeStart : OT_CONFIG.WORK_END_TIME;
  const [sH, sM] = otStartTime.split(':').map(Number);
  const [eH, eM] = timeEnd.split(':').map(Number);
  const start = new Date(0, 0, 0, sH, sM, 0);
  const end = new Date(0, 0, 0, eH, eM, 0);

  // ถ้าเวลาออก <= เวลาเริ่มนับ → ไม่มี OT
  if (end <= start) {
    return {
      type,
      hours: 0,
      rate: isWeekend
        ? (OT_CONFIG.WEEKEND_MODE === 'FLAT' ? OT_CONFIG.WEEKEND_FLAT_RATE : OT_CONFIG.WEEKEND_RATE)
        : OT_CONFIG.WEEKDAY_RATE,
      total: 0,
      reason: isWeekend
        ? 'เวลาออกไม่เกินเวลาเข้า'
        : `เลิกงานไม่เกินเวลาเลิกปกติ (${OT_CONFIG.WORK_END_TIME})`,
    };
  }

  // ชั่วโมงดิบ (ปัดลงเป็นชั่วโมงเต็ม ตามเดิม)
  const diffMs = end.getTime() - start.getTime();
  let hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours < 0) hours = 0;

  if (isWeekend) {
    // ── วันหยุด ──
    // [Phase 3.2] cap ชั่วโมงไม่เกินเพดาน (5 ชม.)
    if (hours > OT_CONFIG.WEEKEND_MAX_HOURS) hours = OT_CONFIG.WEEKEND_MAX_HOURS;

    if (OT_CONFIG.WEEKEND_MODE === 'HYBRID') {
      // [Phase 3.2] ลูกผสม: ครบ 5 ชม. = เหมา 300 / ไม่ครบ = ชม.×60 / ไม่ถึง 1 ชม. = 0
      if (hours >= OT_CONFIG.WEEKEND_FULL_HOURS) {
        return {
          type, hours,
          rate: OT_CONFIG.WEEKEND_FLAT_RATE,
          total: OT_CONFIG.WEEKEND_FLAT_RATE,   // เหมา 300
          reason: null,
        };
      } else {
        return {
          type, hours,
          rate: OT_CONFIG.WEEKEND_RATE,
          total: hours * OT_CONFIG.WEEKEND_RATE, // ชม.×60 (hours=0 → 0 บาท)
          reason: hours > 0 ? null : 'ไม่มีชั่วโมงทำงานในวันหยุด (ไม่ถึง 1 ชม.)',
        };
      }
    } else if (OT_CONFIG.WEEKEND_MODE === 'FLAT') {
      // (สำรอง) เหมาจ่ายทุกกรณีที่มีชั่วโมง > 0
      return {
        type, hours,
        rate: OT_CONFIG.WEEKEND_FLAT_RATE,
        total: hours > 0 ? OT_CONFIG.WEEKEND_FLAT_RATE : 0,
        reason: hours > 0 ? null : 'ไม่มีชั่วโมงทำงานในวันหยุด',
      };
    } else {
      // (สำรอง) HOURLY: คิด ชม.×60 ทุกกรณี
      return {
        type, hours,
        rate: OT_CONFIG.WEEKEND_RATE,
        total: hours * OT_CONFIG.WEEKEND_RATE,
        reason: hours > 0 ? null : 'ไม่มีชั่วโมงทำงานในวันหยุด',
      };
    }
  } else {
    // ── วันธรรมดา ──
    // cap สูงสุด 3 ชม. แล้วคิด hours × 50
    if (hours > OT_CONFIG.WEEKDAY_MAX_HOURS) hours = OT_CONFIG.WEEKDAY_MAX_HOURS;
    return {
      type,
      hours,
      rate: OT_CONFIG.WEEKDAY_RATE,
      total: hours * OT_CONFIG.WEEKDAY_RATE,
      reason: hours > 0 ? null : `เลิกงานไม่เกินเวลาเลิกปกติ (${OT_CONFIG.WORK_END_TIME})`,
    };
  }
};
