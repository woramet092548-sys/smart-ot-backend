// ไฟล์: src/routes/upload.routes.js
import express from 'express';
import multer from 'multer';
// [npm audit] โหลด xlsx (SheetJS) แบบ CommonJS ผ่าน createRequire
//   - SheetJS แนะนำให้ Node ใช้แบบ CommonJS (มี fs + ชุดภาษาในตัว readFile ใช้ได้เลย)
//   - ใช้ได้ทั้งตัวเก่าจาก npm (0.18.5) และตัวใหม่จาก CDN ของ SheetJS (0.20.x ที่แก้ช่องโหว่แล้ว)
//     ถ้าใช้ `import xlsx from 'xlsx'` แบบเดิมกับ 0.20.x → server จะเปิดไม่ขึ้น (ไม่มี default export + readFile ต้อง set_fs)
import { createRequire } from 'module';
const xlsx = createRequire(import.meta.url)('xlsx');
import fs from 'fs';
import { pool } from '../config/db.js';
import { auth } from '../middleware/auth.js';
import { allowRoles } from '../middleware/role.js';
// [ปฏิทิน HR] คิด OT ย้ายไป services/ot-calc.service.js (กฎ OT ยังอยู่ที่ config/ot-rules.js)
//   วันหยุดมาจากตาราง org_holidays ในฐานข้อมูล (HR แก้ในหน้า "ปฏิทิน HR") ผ่าน holiday.service.js
import { calculateOT } from '../services/ot-calc.service.js';
import { ensureHolidaysLoaded } from '../services/holiday.service.js';

const router = express.Router();
const upload = multer({ dest: 'tmp/' });

// [Phase 2.1.5] status ที่ HR ยกเลิก — skip ตอน import ซ้ำ
const HR_CANCEL_STATUS = 'ยกเลิกโดย HR';

// [กันเขียนทับ] สถานะที่ "ล็อกแล้ว" — พนักงานยืนยันไปแล้ว / อยู่ระหว่างอนุมัติ / อนุมัติแล้ว
//   import ซ้ำจะไม่แตะรายการเหล่านี้ (เดิมเขียนทับชั่วโมง/ยอดเงินได้ แม้ ผอ. อนุมัติไปแล้ว)
//   ถ้าข้อมูลผิดจริงและต้องแก้ → ให้ผู้อนุมัติ "ตีกลับ" จนกลับไปเป็น 'รอยืนยัน' ก่อน แล้วค่อย import ใหม่
const LOCKED_STATUSES = ['รอหัวหน้า', 'รอการเงิน', 'รอผอ.', 'อนุมัติ'];

// ─────────────────────────────────────────────────────────────
// การตั้งค่า OT → [17:00] ย้ายไปอยู่ที่ src/config/ot-rules.js แล้ว
//   (เวลาเลิกงานปกติตอนนี้ = 17:00 ตามที่อาจารย์ยืนยัน)
// ─────────────────────────────────────────────────────────────

const parseExcelTime = (rawTime) => {
  if (rawTime === null || rawTime === undefined || rawTime === '') return null;
  const num = Number(rawTime);
  if (!isNaN(num) && num >= 0 && num < 1) {
    const totalSeconds = Math.round(num * 86400);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
  }
  const strTime = String(rawTime).replace(/[^0-9:]/g, '');
  const parts = strTime.split(':');
  if (parts.length >= 2) {
    let h = parts[0].padStart(2, '0');
    let m = parts[1].padStart(2, '0');
    if (h.length > 2) h = h.slice(-2);
    if (m.length > 2) m = m.slice(0, 2);
    return `${h}:${m}`;
  }
  return null;
};

// ─────────────────────────────────────────────────────────────
// แปลงวันที่
// [Phase 2.6] แก้บั๊ก: เดิมมี logic "เดาสลับวัน/เดือน" เมื่ออ่าน serial number
//   ทำให้วันที่เพี้ยน (เช่น 1/2/2026 กลายเป็น พ.ค.) — ลบทิ้งแล้ว
//
// [วันที่ทน] อ่านวันที่ให้ทนขึ้น (ข้อติอาจารย์ "ข้อมูลแปลก" — 15 ธ.ค. 69)
//   1) เซลล์วันที่ของ Excel → ยังอ่าน "ตามที่แสดงในเซลล์" (สิ่งที่ HR เห็น = สิ่งที่ตั้งใจ)
//      ⚠️ ห้ามเปลี่ยนไปอ่านค่าจริงของเซลล์แทน — ลองแล้ว 15 ธ.ค. 69 ไฟล์อาจารย์พังทันที:
//         ไฟล์ถูกพิมพ์ในเครื่องที่ตั้งวันที่แบบอเมริกัน พิมพ์ "4/2/2026" (ตั้งใจ 4 ก.พ.) Excel เก็บค่าเป็น 2 เม.ย.
//         แต่แสดง "4/2/26" → ตัวหนังสือที่แสดงถูก ค่าจริงผิด (วันที่ 13–28 Excel แปลงไม่ได้เลยเก็บเป็นข้อความ
//         = ที่มาของ "เซลล์วันที่ 60 แถว + ข้อความ 80 แถว")
//      ค่าจริงใช้แค่เทียบ แล้วแจ้งในหน้าผลว่า Excel เก็บค่าไม่ตรงกับที่แสดงกี่เซลล์ (ดู readRowsFromFile + analyzeDates)
//   2) วันที่ที่พิมพ์เป็นข้อความ รองรับเพิ่ม:
//      - ตัวคั่น / - .   เช่น 1/2/2569, 01-02-2026, 1.2.69
//      - ปีขึ้นก่อน      เช่น 2026-02-01, 2569/02/01 (ปี พ.ศ. แปลงให้)
//      - ชื่อเดือน        เช่น 1 ก.พ. 2569, 1 กุมภาพันธ์ 69, 1-Feb-26, Feb 1, 2026
//      - มีเวลาต่อท้าย    เช่น 1/2/2569 08:30 (ตัดเวลาทิ้ง)
//      - ปี 2 หลัก: เดาให้เป็นปีที่ใกล้ปัจจุบัน (26 = 2026, 69 = พ.ศ. 2569)
//   3) ตรวจว่าเป็นวันที่มีจริง (เช่น 30/2 = ผิด) และบอกเหตุผลชัด ๆ แทน "รูปแบบไม่ถูกต้อง"
//   4) ตรวจทั้งไฟล์ (analyzeDates): ไฟล์เป็นแบบ เดือน/วัน/ปี ไหม, ปน 2 แบบไหม,
//      มีแถวที่น่าจะพิมพ์สลับวัน/เดือนไหม → ส่งคำเตือนกลับไปแสดงในหน้าผลนำเข้า
// ─────────────────────────────────────────────────────────────
const MONTH_TH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const MONTH_TH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTH_EN = ['january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'];

// ชื่อเดือน (ตัดจุด/ช่องว่าง ตัวเล็ก) → เลขเดือน
const MONTH_BY_NAME = new Map();
MONTH_TH_SHORT.forEach((m, i) => MONTH_BY_NAME.set(m.replace(/[.\s]/g, ''), i + 1));   // มค, กพ, มีค ...
MONTH_TH_FULL.forEach((m, i) => MONTH_BY_NAME.set(m, i + 1));
MONTH_EN.forEach((m, i) => { MONTH_BY_NAME.set(m, i + 1); MONTH_BY_NAME.set(m.slice(0, 3), i + 1); });
MONTH_BY_NAME.set('sept', 9);
const monthFromName = (name) => MONTH_BY_NAME.get(String(name).toLowerCase().replace(/[.\s]/g, '')) || null;

const pad2 = (n) => String(n).padStart(2, '0');

// 'YYYY-MM-DD' → '2 ก.พ. 2569' (ใช้ในข้อความแจ้งเตือน)
const fmtDateTh = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return y && m && d ? `${d} ${MONTH_TH_SHORT[m - 1]} ${y + 543}` : String(iso);
};

// ปี → ค.ศ. 4 หลัก
//   - ปี 2 หลัก: ถ้า 20xx ไม่เกินปีหน้า ถือเป็น ค.ศ. (26 → 2026) ไม่งั้นถือเป็น พ.ศ. 25xx (69 → 2569 → 2026)
//   - ปี > 2400 = พ.ศ. → ลบ 543
const normYear = (y, digits) => {
  if (digits <= 2) {
    const nextYear = new Date().getFullYear() + 1;
    return 2000 + y <= nextYear ? 2000 + y : 2500 + y - 543;
  }
  return y > 2400 ? y - 543 : y;
};

// ปี/เดือน/วัน → 'YYYY-MM-DD' (null ถ้าไม่ใช่วันที่มีจริง เช่น 30 ก.พ. หรือปีเพี้ยน)
const toIsoDate = (y, m, d) => {
  if (!(y >= 2000 && y <= 2100) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;   // เช่น 30/2 → เลื่อนไป มี.ค. = ไม่มีวันนั้นจริง
  return `${y}-${pad2(m)}-${pad2(d)}`;
};

// เลขวันที่ของ Excel (serial) → 'YYYY-MM-DD' (คิดแบบ UTC ไม่เพี้ยนตามโซนเวลา)
//   date1904 = ไฟล์จาก Excel บน Mac รุ่นเก่าที่นับวันเริ่มปี 1904
const serialToIso = (value, date1904 = false) => {
  let n = Math.floor(Number(value));
  if (date1904) n += 1462;
  if (!(n > 36000 && n < 73000)) return null;   // ~ปี 1998–2099 นอกช่วงนี้ไม่ใช่วันที่ทำงานแน่
  const d = new Date(Math.round((n - 25569) * 86400 * 1000));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};

// แยกข้อความวันที่เป็นส่วน ๆ (ยังไม่ตัดสินว่าอะไรคือวัน/เดือน)
//   { kind:'ymd', y, yDigits, m, d }        ปีขึ้นก่อน
//   { kind:'numeric', a, b, y, yDigits }    เลข 3 ส่วน (a/b = วัน/เดือน หรือ เดือน/วัน)
//   { kind:'named', d, m, y, yDigits }      มีชื่อเดือน
const splitDateText = (raw) => {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  // ตัดเวลาที่ต่อท้าย เช่น "1/2/2569 08:30", "2026-02-01 00:00:00", "1/2/2569 8.30 น."
  s = s.replace(/[T\s]+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\.\d+)?\s*(?:น\.?|[ap]\.?\s*m\.?)?\s*$/i, '').trim();

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return { kind: 'ymd', y: +m[1], yDigits: 4, m: +m[2], d: +m[3] };

  m = s.match(/^(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})$/);
  if (m) return { kind: 'numeric', a: +m[1], b: +m[2], y: +m[3], yDigits: m[3].length };

  // "1 ก.พ. 2569" / "1-Feb-26" / "1 กุมภาพันธ์ 69"
  m = s.match(/^(\d{1,2})[\s\-/]*([A-Za-z฀-๿.]+)[\s\-/,]*(\d{4}|\d{2})$/);
  if (m && monthFromName(m[2])) return { kind: 'named', d: +m[1], m: monthFromName(m[2]), y: +m[3], yDigits: m[3].length };

  // "Feb 1, 2026"
  m = s.match(/^([A-Za-z฀-๿.]+)\s*(\d{1,2}),?\s*(\d{4}|\d{2})$/);
  if (m && monthFromName(m[1])) return { kind: 'named', d: +m[2], m: monthFromName(m[1]), y: +m[3], yDigits: m[3].length };

  return null;
};

// แปลงวันที่ 1 ช่อง → { date: 'YYYY-MM-DD' | null, reason? }
//   order = 'DMY' (วัน/เดือน/ปี — มาตรฐานไทย, ค่าเริ่มต้น) หรือ 'MDY' (เดือน/วัน/ปี — แบบอเมริกัน)
const parseDateCell = (rawDate, order = 'DMY') => {
  const str = String(rawDate ?? '').trim();
  if (!str) return { date: null, reason: 'ไม่มีวันที่ (ช่องวันที่ว่าง)' };

  const p = splitDateText(str);
  if (p) {
    let y, m, d;
    if (p.kind === 'numeric') {
      [d, m] = order === 'MDY' ? [p.b, p.a] : [p.a, p.b];
    } else {
      d = p.d; m = p.m;
    }
    y = normYear(p.y, p.yDigits);
    const iso = toIsoDate(y, m, d);
    if (iso) return { date: iso };

    // บอกเหตุผลให้ชัด
    if (p.kind === 'numeric' && order === 'DMY' && m > 12 && d <= 12) {
      return { date: null, reason: `วันที่ "${str}" ไม่มีเดือน ${m} — น่าจะเป็นแบบ เดือน/วัน/ปี (สลับวัน/เดือน)` };
    }
    if (!(y >= 2000 && y <= 2100)) return { date: null, reason: `วันที่ "${str}" ปีไม่ถูกต้อง` };
    if (m < 1 || m > 12) return { date: null, reason: `วันที่ "${str}" ไม่มีเดือน ${m}` };
    return { date: null, reason: `วันที่ "${str}" ไม่มีจริงในปฏิทิน (เดือน ${MONTH_TH_SHORT[m - 1]} ไม่มีวันที่ ${d})` };
  }

  // Fallback: เลข serial ของ Excel ที่หลุดมาเป็นตัวเลข (เช่น CSV ที่ export จากโปรแกรมอื่น)
  // [Phase 2.6] อ่าน serial ตรง ๆ ตามจริง — ไม่สลับวัน/เดือน
  if (/^\d+(\.\d+)?$/.test(str)) {
    const iso = serialToIso(str);
    if (iso) return { date: iso };
  }

  return { date: null, reason: `อ่านวันที่ไม่ได้: "${str}" (ใช้รูปแบบ วัน/เดือน/ปี เช่น 1/2/2569)` };
};

// ตรวจวันที่ "ทั้งไฟล์" ก่อนบันทึก → { order, parsed[], notes[] }
//   parsed[i] = ผลของแถว i (เพิ่ม suspect = { readAs, maybe } ถ้าน่าจะพิมพ์สลับวัน/เดือน)
//   notes     = ข้อความแจ้งเตือนสำหรับหน้าผลนำเข้า [{ level: 'info'|'warn', text }]
const analyzeDates = (rows, dateMeta = {}) => {
  const rawDates = rows.map((row) => {
    const k = Object.keys(row).find((h) => h.trim() === 'วันที่');
    return k ? row[k] : '';
  });
  const notes = [];

  // 1) ไฟล์ใช้ วัน/เดือน หรือ เดือน/วัน
  //    - หลักฐาน: แถวที่ตัดสินได้แน่ (ตัวเลขช่องใดช่องหนึ่งเกิน 12)
  //    - ลองอ่านทั้ง 2 แบบ แล้วดูว่าแบบไหน "วันที่อยู่เดือนเดียวกันมากกว่า" (ไฟล์สแกนนิ้วปกติเป็นเดือนเดียว)
  //    → เปลี่ยนเป็น เดือน/วัน เฉพาะเมื่อไม่มีหลักฐานแบบ วัน/เดือน เลย และอ่านแบบ เดือน/วัน แล้วสมเหตุสมผลกว่า
  //      (กันกรณีไฟล์ไทยวันที่ 1–12 แล้วพิมพ์ผิดแถวเดียวเป็น 2/13 → จะไม่พลิกทั้งไฟล์)
  const dmyRows = [];
  const mdyRows = [];
  rawDates.forEach((raw, i) => {
    const p = splitDateText(raw);
    if (p?.kind !== 'numeric') return;
    if (p.a > 12 && p.b <= 12) dmyRows.push(i + 2);
    else if (p.b > 12 && p.a <= 12) mdyRows.push(i + 2);
  });
  const stats = (list) => {
    const byMonth = new Map();
    let valid = 0;
    for (const p of list) {
      if (!p.date) continue;
      valid++;
      const ym = p.date.slice(0, 7);
      byMonth.set(ym, (byMonth.get(ym) || 0) + 1);
    }
    const [mainYm, mainCount] = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    return { valid, months: byMonth.size, mainYm, conc: valid ? mainCount / valid : 0 };
  };
  const parsedDMY = rawDates.map((raw) => parseDateCell(raw, 'DMY'));
  const parsedMDY = rawDates.map((raw) => parseDateCell(raw, 'MDY'));
  const sD = stats(parsedDMY);
  const sM = stats(parsedMDY);
  const order = dmyRows.length === 0 && sM.valid >= sD.valid && (
    (mdyRows.length > 0 && sM.conc >= sD.conc) ||        // มีหลักฐาน เดือน/วัน และอ่านแล้วไม่แย่กว่า
    (mdyRows.length === 0 && sM.conc >= 0.6 && sD.conc < 0.6)   // ไม่มีหลักฐาน แต่ วัน/เดือน ทำให้วันที่กระจายหลายเดือน
  ) ? 'MDY' : 'DMY';

  if (order === 'MDY') {
    const ex = mdyRows[0] ?? (rawDates.findIndex((r) => splitDateText(r)?.kind === 'numeric') + 2);
    notes.push({
      level: 'warn',
      text: `วันที่ในไฟล์เป็นแบบ เดือน/วัน/ปี (เช่น "${rawDates[ex - 2]}" แถว ${ex}) ` +
        'ระบบอ่านเป็น เดือน/วัน ให้อัตโนมัติแล้ว — กรุณากดดูรายวันเพื่อตรวจว่าวันที่ถูกต้อง',
    });
  } else if (mdyRows.length > 0) {
    notes.push({
      level: 'warn',
      text: (dmyRows.length > 0
        ? `คอลัมน์วันที่ปน 2 แบบ: วัน/เดือน/ปี (เช่น แถว ${dmyRows[0]}) และ เดือน/วัน/ปี `
        : 'พบวันที่แบบ เดือน/วัน/ปี ') +
        `(แถว ${mdyRows.slice(0, 5).join(', ')}${mdyRows.length > 5 ? ' ...' : ''}) — ระบบอ่านเป็น วัน/เดือน/ปี ` +
        'แถวที่เป็น เดือน/วัน จึงยังไม่บันทึก กรุณาแก้ไฟล์ให้เป็นแบบเดียวกันแล้วนำเข้าใหม่',
    });
  }

  // 2) ผลการแปลงทุกแถวตามแบบที่เลือก
  const parsed = order === 'MDY' ? parsedMDY : parsedDMY;

  // 3) แถวที่วันที่หลุดจาก "เดือนหลัก" ของไฟล์ แต่ถ้าสลับวัน/เดือนแล้วจะอยู่ในเดือนหลักพอดี
  //    → น่าจะพิมพ์สลับ (เช่น ไฟล์ ก.พ. ทั้งไฟล์ มีแถวเดียวเป็น 2/3/2569 = 2 มี.ค.)
  const st = order === 'MDY' ? sM : sD;
  const mainYm = st.mainYm;
  let suspectCount = 0;
  if (mainYm && st.valid >= 5 && st.conc >= 0.6) {
    for (const p of parsed) {
      if (!p.date || p.date.slice(0, 7) === mainYm) continue;
      const [y, m, d] = p.date.split('-').map(Number);
      if (d > 12 || d === m) continue;
      const swapped = toIsoDate(y, d, m);
      if (swapped && swapped.slice(0, 7) === mainYm) {
        p.suspect = { readAs: p.date, maybe: swapped };
        suspectCount++;
      }
    }
  }
  if (suspectCount > 0) {
    const [my, mm] = mainYm.split('-').map(Number);
    notes.push({
      level: 'warn',
      text: `${suspectCount} แถวมีวันที่หลุดจากเดือน ${MONTH_TH_FULL[mm - 1]} ${my + 543} ทั้งที่แถวอื่นเกือบทั้งหมดอยู่เดือนนี้ ` +
        '— น่าจะพิมพ์สลับวัน/เดือน แถวเหล่านี้ยังไม่บันทึก (ดูในกล่อง "ต้องตรวจ") แก้ไฟล์แล้วนำเข้าใหม่ได้เลย',
    });
  }

  // 3.1) วันที่กระจายหลายเดือน (ปกติไฟล์สแกนนิ้วเป็นเดือนเดียว) — แค่เตือนให้ตรวจ
  if (st.valid >= 5 && st.months >= 3 && st.conc < 0.6) {
    notes.push({
      level: 'warn',
      text: `วันที่ในไฟล์กระจายอยู่ ${st.months} เดือน (ปกติไฟล์สแกนนิ้วเป็นเดือนเดียว) ` +
        '— กรุณากดดูรายวันว่าวันที่ถูกต้อง ถ้าวันกับเดือนสลับกัน ให้แก้ไฟล์เป็นแบบ วัน/เดือน/ปี แล้วนำเข้าใหม่',
    });
  }

  // 4) เซลล์วันที่ของ Excel ปนกับวันที่ที่พิมพ์เป็นข้อความ (แค่แจ้งให้รู้ — ระบบอ่านตามที่แสดงในเซลล์ทั้งคู่)
  if (dateMeta.excelDateCells > 0 && dateMeta.textDateCells > 0) {
    notes.push({
      level: 'info',
      text: `คอลัมน์วันที่มีทั้งเซลล์วันที่ของ Excel (${dateMeta.excelDateCells} แถว) และวันที่ที่พิมพ์เป็นข้อความ ` +
        `(${dateMeta.textDateCells} แถว) — ระบบอ่านวันที่ตามที่แสดงในเซลล์ทั้งสองแบบ`,
    });
  }

  // 5) เซลล์วันที่ของ Excel ที่ "ค่าจริง" ไม่ตรงกับที่แสดง (เช่น แสดง 4/2/26 แต่ Excel เก็บเป็น 2 เม.ย.)
  //    = ไฟล์ถูกพิมพ์ในเครื่องที่ตั้งวันที่แบบอเมริกัน → แจ้งให้รู้ ระบบใช้วันที่ตามที่แสดง
  const realByRow = dateMeta.realByRow || new Map();
  let mismatch = 0;
  let example = null;
  rows.forEach((row, i) => {
    const real = realByRow.get(row.__rowNum__);
    const shown = parsed[i].date;
    if (real && shown && real !== shown) {
      mismatch++;
      if (!example) example = { raw: rawDates[i], shown, real };
    }
  });
  if (mismatch > 0) {
    notes.push({
      level: 'info',
      text: `Excel เก็บค่าวันที่ของ ${mismatch} เซลล์ไม่ตรงกับที่แสดง (เช่น แสดง "${example.raw}" แต่ค่าที่ Excel เก็บคือ ` +
        `${fmtDateTh(example.real)}) — มักเกิดจากพิมพ์ในเครื่องที่ตั้งวันที่แบบอเมริกัน ระบบใช้วันที่ตามที่แสดงในเซลล์ ` +
        `(${fmtDateTh(example.shown)}) ถ้าไม่ถูกต้องให้แก้ไฟล์`,
    });
  }

  return { order, parsed, notes };
};

// ─────────────────────────────────────────────────────────────
// คำนวณ OT → ย้ายไป services/ot-calc.service.js แล้ว (15 ธ.ค. 69)
//   [ปฏิทิน HR] ใช้ร่วมกับการ "คิด OT ใหม่" ตอน HR เพิ่ม/ลบวันหยุดในปฏิทิน (holiday.controller.js)
// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
// [Phase 2.6] อ่านไฟล์ → rows (รองรับทั้ง .xlsx/.xls/.csv)
//   - บังคับอ่านทุกเซลล์เป็นข้อความ (cellText:true, raw:false) กันบั๊ก serial number
//
// [CSV fix] แก้บั๊ก CSV 2 จุด (เทสแล้วว่าของเดิมพังจริง):
//   1) CSV ที่ Excel ไทย save แบบ "CSV (Comma delimited)" เป็นภาษาไทยแบบ Windows-874 (ANSI)
//      เดิมอ่านด้วย latin1 → หัวคอลัมน์ภาษาไทยเพี้ยน → ทุกแถวถูกข้าม "ไม่มีรหัสพนักงาน"
//      → ตอนนี้ถอดด้วย TextDecoder('windows-874') ได้ภาษาไทยถูกต้อง
//   2) เดิม xlsx "เดาชนิดข้อมูล" ใน CSV เอง → วันที่ปี พ.ศ. เช่น 1/5/2569 กลายเป็น 1/5/69 → ปี 2069
//      → ตอนนี้ใส่ raw:true ให้อ่านทุกช่องเป็นข้อความตรงตามไฟล์ แล้วให้ parseDateCell แปลงเอง
// ─────────────────────────────────────────────────────────────

// [CSV fix] แปลงไบต์ของไฟล์ CSV → ข้อความ (รองรับ UTF-8 และภาษาไทย Windows-874)
const decodeCsvBuffer = (buf) => {
  // ลอง UTF-8 ก่อน (Excel "CSV UTF-8", Google Sheets, LibreOffice)
  const utf8Text = new TextDecoder('utf-8').decode(buf);
  if (!utf8Text.includes('\uFFFD')) return utf8Text;

  // เจออักขระ � แปลว่าไม่ใช่ UTF-8 → น่าจะเป็นภาษาไทยแบบ Windows-874 (ANSI)
  try {
    return new TextDecoder('windows-874').decode(buf);
  } catch (e) {
    // Node บางรุ่นไม่มีชุดภาษาเต็ม → ใช้ผล UTF-8 เดิมไปก่อน
    console.warn('อ่าน CSV แบบ windows-874 ไม่ได้:', e.message);
    return utf8Text;
  }
};

const readRowsFromFile = (filePath, originalName) => {
  const ext = (originalName.split('.').pop() || '').toLowerCase();

  let workbook;
  if (ext === 'csv') {
    // [CSV fix] อ่านเป็นไบต์ก่อน แล้วถอดภาษาไทยให้ถูก encoding
    let content = decodeCsvBuffer(fs.readFileSync(filePath));
    // ตัด BOM ถ้ามี (Excel มักใส่ BOM ตอน save CSV UTF-8)
    if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);
    // [CSV fix] raw:true = ไม่ให้ xlsx เดาวันที่/ตัวเลขเอง (กันปี พ.ศ. เพี้ยน + กันเลข 0 นำหน้าหาย)
    workbook = xlsx.read(content, { type: 'string', raw: true });
  } else {
    // .xlsx / .xls — บังคับอ่านเป็นข้อความ ไม่เอา serial number
    workbook = xlsx.readFile(filePath, { cellText: true, cellDates: false, raw: false });
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];

  // [วันที่ทน] นับเซลล์ "วันที่" ว่าเป็นวันที่ของ Excel (ชนิดตัวเลข) หรือข้อความ + จำค่าจริงของเซลล์ไว้เทียบ
  //   ⚠️ ระบบยังอ่านวันที่ "ตามที่แสดงในเซลล์" (ไม่ใช้ค่าจริง) — เหตุผลอยู่ที่หัวข้อ "แปลงวันที่" ด้านบน
  //   realByRow: เลขแถวใน sheet (= __rowNum__ ของ sheet_to_json) → 'YYYY-MM-DD' ตามค่าจริง
  const dateMeta = { excelDateCells: 0, textDateCells: 0, realByRow: new Map() };
  if (ext !== 'csv' && sheet && sheet['!ref']) {
    const range = xlsx.utils.decode_range(sheet['!ref']);
    const headerRow = range.s.r;
    let dateCol = -1;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const h = sheet[xlsx.utils.encode_cell({ r: headerRow, c })];
      if (h && String(h.w ?? h.v ?? '').trim() === 'วันที่') { dateCol = c; break; }
    }
    if (dateCol >= 0) {
      const date1904 = !!workbook.Workbook?.WBProps?.date1904;
      for (let r = headerRow + 1; r <= range.e.r; r++) {
        const cell = sheet[xlsx.utils.encode_cell({ r, c: dateCol })];
        if (!cell || cell.v === undefined || cell.v === null || String(cell.v).trim() === '') continue;
        const iso = cell.t === 'n' ? serialToIso(cell.v, date1904) : null;
        if (iso) {
          dateMeta.realByRow.set(r, iso);
          dateMeta.excelDateCells++;
        } else {
          dateMeta.textDateCells++;
        }
      }
    }
  }

  // raw:false → ได้ค่าที่ฟอร์แมตเป็นข้อความ (วันที่เป็น string ตามที่เห็นในเซลล์)
  const rows = xlsx.utils.sheet_to_json(sheet, {
    raw: false,
    defval: '',
  });
  return { rows, dateMeta };
};

// ─────────────────────────────────────────────────────────────
// [บันทึกการนำเข้า] ตาราง import_logs — 1 แถว = กดนำเข้า 1 ครั้ง (migrations/2569-12-17_add_import_logs.sql)
//   ถ้ายังไม่ได้รัน SQL: นำเข้าได้ตามปกติ แค่ไม่บันทึกประวัติ และหน้าประวัติใช้วิธีเดิม (จัดกลุ่มจาก ot_records)
// ─────────────────────────────────────────────────────────────

// วัน-เวลาแสดงเป็นเวลาไทย (+07:00) เสมอ — ฐานข้อมูลบนคลาวด์มักตั้งเวลาเป็น UTC (ช้ากว่าไทย 7 ชม.)
//   ถ้าแปลงไม่ได้ (ได้ NULL) ใช้เวลาเดิมของฐานข้อมูล
const CREATED_TH = "COALESCE(CONVERT_TZ(created_at, @@session.time_zone, '+07:00'), created_at)";

// multer อ่านชื่อไฟล์เป็น latin1 → ชื่อไฟล์ภาษาไทยเพี้ยน — แปลงกลับเป็น UTF-8 ถ้าแปลงแล้วอ่านได้
const decodeFileName = (name) => {
  const str = String(name || '');
  if (!/[\u0080-\u00ff]/.test(str) || /[^\u0000-\u00ff]/.test(str)) return str;
  const utf8 = Buffer.from(str, 'latin1').toString('utf8');
  return utf8.includes('\uFFFD') ? str : utf8;
};

// สรุปตัวเลขของการนำเข้า 1 ครั้ง — นับแบบเดียวกับหน้าผลนำเข้า (components/ImportResult.jsx)
//   คน = รหัสในแถวที่บันทึก + แถวที่ข้าม / แถวซ้ำในไฟล์ (คนเดิม วันเดิม เวลาเข้าเดิม) นับครั้งเดียว แถวหลังทับแถวแรก
const buildImportStats = (uploadedData, skippedRows) => {
  const byKey = new Map();
  const people = new Set();
  const months = new Set();
  for (const r of uploadedData) {
    const emp = r['รหัสพนักงาน'];
    people.add(emp);
    byKey.set(`${emp}|${r['วันที่']}|${r['เวลาเข้า']}`, r);
    if (r['วันที่']) months.add(String(r['วันที่']).substring(0, 7));
  }
  for (const sk of skippedRows) if (sk.empId) people.add(sk.empId);
  let otDays = 0;
  let hours = 0;
  let amount = 0;
  for (const r of byKey.values()) {
    const h = Number(r['ชั่วโมง'] || 0);
    if (h > 0) otDays++;
    hours += h;
    amount += Number(r['ยอดเงิน'] || 0);
  }
  return {
    people: people.size,
    otDays,
    hours: Math.round(hours * 100) / 100,
    amount: Math.round(amount * 100) / 100,
    workMonths: [...months].sort().join(','),
  };
};

// บันทึก 1 แถวลง import_logs — พลาดก็ไม่ทำให้การนำเข้าล้ม (ข้อมูล OT บันทึกไปแล้ว)
const writeImportLog = async (log) => {
  try {
    await pool.query(
      `INSERT INTO import_logs
        (file_name, imported_by, imported_by_name, total_rows, saved, inserted, updated, unchanged,
         needs_check, skipped_rule, no_scan, missing_codes, people, ot_days, total_hours, total_amount, work_months)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        log.fileName, log.importedBy, log.importedByName, log.totalRows, log.saved, log.inserted, log.updated,
        log.unchanged, log.needsCheck, log.skippedRule, log.noScan, log.missingCodes, log.people, log.otDays,
        log.hours, log.amount, log.workMonths || null,
      ]
    );
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') {
      console.warn('[บันทึกการนำเข้า] ยังไม่มีตาราง import_logs — รัน migrations/2569-12-17_add_import_logs.sql');
    } else {
      console.error('[บันทึกการนำเข้า] บันทึกไม่สำเร็จ:', err.message);
    }
  }
};

// ─────────────────────────────────────────────────────────────
// GET /api/upload/history — 20 ครั้งล่าสุด
// [บันทึกการนำเข้า] อ่านจาก import_logs (source: 'log') — ยังไม่มีตาราง → วิธีเดิม (source: 'records')
//   ทั้งสองแบบมี import_date, import_time, total_records, people, work_months, ot_count, total_hours, total_amount
// ─────────────────────────────────────────────────────────────
router.get('/history', auth, allowRoles('hr', 'finance', 'admin'), async (req, res) => {
  try {
    const [logs] = await pool.query(`
      SELECT
        id, is_legacy,
        DATE_FORMAT(${CREATED_TH}, '%Y-%m-%d') AS import_date,
        DATE_FORMAT(${CREATED_TH}, '%H:%i') AS import_time,
        file_name, imported_by, imported_by_name,
        total_rows, saved, saved AS total_records, inserted, updated, unchanged,
        needs_check, skipped_rule, no_scan, missing_codes,
        people, ot_days, ot_days AS ot_count, total_hours, total_amount, work_months
      FROM import_logs
      ORDER BY created_at DESC, id DESC
      LIMIT 20
    `);
    return res.json(logs.map((r) => ({ ...r, source: 'log', batch_key: `log-${r.id}` })));
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') {
      console.error('History Error:', err);
      return res.status(500).json({ message: 'เกิดข้อผิดพลาดในการดึงประวัติ' });
    }
  }

  // ยังไม่ได้รัน SQL → วิธีเดิม: จัดกลุ่มรายการใน ot_records ตามนาทีที่สร้าง
  try {
    const [rows] = await pool.query(`
      SELECT
        DATE_FORMAT(MIN(${CREATED_TH}), '%Y-%m-%d') AS import_date,
        DATE_FORMAT(MIN(${CREATED_TH}), '%H:%i') AS import_time,
        DATE_FORMAT(MIN(${CREATED_TH}), '%Y-%m-%d %H:%i') AS batch_key,
        COUNT(*) AS total_records,
        COUNT(DISTINCT empId) AS people,
        GROUP_CONCAT(DISTINCT DATE_FORMAT(date_work, '%Y-%m') ORDER BY DATE_FORMAT(date_work, '%Y-%m') SEPARATOR ',') AS work_months,
        SUM(CASE WHEN hours > 0 THEN 1 ELSE 0 END) AS ot_count,
        ROUND(SUM(hours), 2) AS total_hours,
        ROUND(SUM(total), 2) AS total_amount
      FROM ot_records
      GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d %H:%i')
      ORDER BY MIN(created_at) DESC
      LIMIT 20
    `);
    res.json(rows.map((r) => ({ ...r, source: 'records' })));
  } catch (error) {
    console.error('History Error:', error);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในการดึงประวัติ' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/upload — Import Excel/CSV
// [Phase 2.1] skip user ที่ปิดสิทธิ์
// [Phase 2.1.5] skip record ที่ HR ยกเลิก
// [Phase 2.4] skip วันที่พนักงานติดกิจกรรมพิเศษ
// [Phase 2.6] รองรับ .csv + อ่านวันที่เป็นข้อความเสมอ (กันบั๊ก serial)
// ⚠️ FIX: ใช้ DATE_FORMAT ใน SQL กัน timezone shift (toISOString ทำให้เพี้ยน 1 วัน)
// ─────────────────────────────────────────────────────────────
router.post('/', auth, allowRoles('hr', 'finance', 'admin'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'กรุณาเลือกไฟล์' });

    // [Phase 2.6] ตรวจนามสกุลไฟล์ รองรับ xlsx/xls/csv
    const originalName = req.file.originalname || '';
    const ext = (originalName.split('.').pop() || '').toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ message: 'รองรับเฉพาะไฟล์ .xlsx, .xls หรือ .csv เท่านั้น' });
    }

    // [Phase 2.6] อ่านไฟล์ผ่าน helper (จัดการ csv + บังคับข้อความ)
    const { rows: rawData, dateMeta } = readRowsFromFile(req.file.path, originalName);
    fs.unlinkSync(req.file.path);

    if (rawData.length === 0) {
      return res.status(400).json({ message: 'ไฟล์ว่างเปล่าหรืออ่านไม่ได้' });
    }

    // [CSV fix] เช็กหัวคอลัมน์ก่อน — ถ้าไม่เจอ "รหัสพนักงาน" แจ้งชัด ๆ แทนการข้ามทุกแถวเงียบ ๆ
    //   (เช่น หัวตารางพิมพ์ไม่ตรง, หรือ CSV ใช้ ; คั่นแทน ,)
    const headers = Object.keys(rawData[0]).map((h) => h.trim());
    if (!headers.includes('รหัสพนักงาน')) {
      return res.status(400).json({
        message: `ไม่พบคอลัมน์ "รหัสพนักงาน" ในไฟล์ — หัวตารางที่อ่านได้: ${headers.join(', ')} ` +
                 '(ต้องมีคอลัมน์: รหัสพนักงาน, ชื่อ-นามสกุล, วันที่, เวลาเข้า, เวลาออก)',
      });
    }

    // [วันที่ทน] ตรวจวันที่ทั้งไฟล์ก่อน (แบบ วัน/เดือน หรือ เดือน/วัน, แถวที่น่าจะพิมพ์สลับ)
    const dateCheck = analyzeDates(rawData, dateMeta);

    // [ปฏิทิน HR] โหลดวันหยุดล่าสุดจากฐานข้อมูลก่อนคิด OT (HR อาจเพิ่งแก้ปฏิทิน)
    await ensureHolidaysLoaded({ force: true });

    const connection = await pool.getConnection();
    const uploadedData = [];
    const skippedRows = [];
    let insertedCount = 0;
    let updatedCount = 0;
    let skippedNoPermission = 0;
    let skippedHrCancelled = 0;
    let skippedSpecialEvent = 0; // [Phase 2.4]
    let skippedLocked = 0;       // [กันเขียนทับ]
    let unchangedCount = 0;      // [ผลนำเข้า] import ซ้ำแล้วข้อมูลเหมือนเดิม (เดิมนับปนเป็น "เพิ่มใหม่")
    let skippedNoScan = 0;       // [ผลนำเข้า] ไม่มีเวลาเข้า-ออกเลย (ไม่ได้มาทำงาน/วันหยุด) — ไม่ใช่ข้อผิดพลาด
    let skippedIncomplete = 0;   // [ผลนำเข้า] สแกนไม่ครบ (มีเวลาเข้าหรือออกอย่างเดียว) — HR ควรตรวจ

    // [ผลนำเข้า] ทุกแถวที่ข้ามจะมี kind บอกประเภท ให้หน้าเว็บจัดกลุ่ม/แยกสีได้
    //   no_scan = ไม่มีเวลาสแกน | incomplete = สแกนไม่ครบ | error = ข้อมูลผิดรูปแบบ
    //   no_permission / special_event / hr_cancelled / locked = ข้ามตามกฎของระบบ
    const skip = (row, kind, reason, extra = {}) => skippedRows.push({ row, kind, reason, ...extra });

    try {
      await connection.beginTransaction();

      // [Phase 2.1] map สิทธิ์ทำ OT
      // [ผลนำเข้า] ดึง id + ชื่อมาด้วยทีเดียว (เดิม SELECT users ทีละแถว → ช้ามาก
      //   เพราะเซิร์ฟเวอร์ Render อยู่สหรัฐฯ แต่ฐานข้อมูล Aiven อยู่อินเดีย ทุกคำสั่งต้องวิ่งข้ามโลก)
      const [permRows] = await connection.query("SELECT id, empId, fullname, can_do_ot FROM users");
      const permissionMap = new Map();
      for (const u of permRows) permissionMap.set(u.empId, u.can_do_ot);
      const userByEmpId = new Map();   // รหัสตัวเล็ก ไม่มีช่องว่าง → { id, fullname }
      for (const u of permRows) {
        if (u.empId) userByEmpId.set(String(u.empId).trim().toLowerCase(), u);
      }

      // [ยังไม่มีบัญชี] รหัสที่มีบัญชีแล้ว (ตัวเล็ก/ไม่มีช่องว่าง เทียบแบบเดียวกับตอน login)
      //   รหัสในไฟล์ที่ไม่อยู่ในนี้ = ยังไม่มีบัญชีในระบบ (บัญชีมาจาก SSO ของมหาวิทยาลัย ระบบนี้ไม่สร้างเอง)
      //   → ยังบันทึก OT ไว้เหมือนเดิม แต่ส่งรายชื่อกลับไปเตือน HR ว่ายังไม่มีใครกดยืนยันรายการเหล่านี้ได้
      const knownEmpIds = new Set(
        permRows.filter((u) => u.empId).map((u) => String(u.empId).trim().toLowerCase())
      );
      const missingUsers = new Map();   // empId → { empId, fullname, rows, saved }

      // [Phase 2.1.5] set ของ record ที่ HR ยกเลิก
      // ⚠️ FIX: ใช้ DATE_FORMAT แทน toISOString กัน timezone shift
      // [กันเขียนทับ] FIX: เวลาใน DB เป็น '08:30:00' แต่ไฟล์ import เป็น '08:30' → เดิม key ไม่เคยตรงกัน
      //   ใช้ TIME_FORMAT(...,'%H:%i') ให้เป็นรูปแบบเดียวกัน
      // [กันเขียนทับ] ดึงรายการที่ล็อกแล้วมาด้วย (key = พนักงาน|วันที่ → สถานะ)
      const [protectedRows] = await connection.query(
        `SELECT empId, DATE_FORMAT(date_work, '%Y-%m-%d') AS date_work,
                TIME_FORMAT(time_start, '%H:%i') AS time_start, status
         FROM ot_records WHERE status IN (?)`,
        [[HR_CANCEL_STATUS, ...LOCKED_STATUSES]]
      );
      const cancelledSet = new Set();
      const lockedMap = new Map();
      for (const r of protectedRows) {
        if (r.status === HR_CANCEL_STATUS) {
          cancelledSet.add(`${r.empId}|${r.date_work}|${r.time_start}`);
        } else {
          lockedMap.set(`${r.empId}|${r.date_work}`, r.status);
        }
      }

      // [กันเขียนทับ] ชิ้น SQL สำหรับ ON DUPLICATE KEY — ค่าคงที่ในโค้ด escape แล้ว (ไม่ได้มาจากผู้ใช้)
      const PROTECTED_SQL = [HR_CANCEL_STATUS, ...LOCKED_STATUSES]
        .map((s) => connection.escape(s)).join(', ');

      // [Phase 2.4] map ของกิจกรรมพิเศษ: key = empId|date → event_name
      // ⚠️ FIX: ใช้ DATE_FORMAT แทน toISOString กัน timezone shift
      const [eventRows] = await connection.query(
        `SELECT empId, DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date, event_name 
         FROM special_events`
      );
      const eventMap = new Map();
      for (const e of eventRows) {
        eventMap.set(`${e.empId}|${e.event_date}`, e.event_name);
      }

      // [ผลนำเข้า] รายการเดิมในระบบของพนักงานที่อยู่ในไฟล์ (ดึงทีเดียว)
      //   ใช้แยก "เพิ่มใหม่ / อัปเดต / ไม่เปลี่ยน" ให้ถูก — เดิมนับจาก affectedRows ซึ่ง mysql2
      //   ตอบ 1 ทั้งตอนเพิ่มใหม่และตอนข้อมูลซ้ำเดิม → import ไฟล์เดิมซ้ำ ขึ้นว่า "เพิ่มใหม่" ทั้งหมด
      const recordKey = (emp, date, start) => `${String(emp).trim().toLowerCase()}|${date}|${start}`;
      const fileEmpIds = [...new Set(
        rawData
          .map((r) => {
            const k = Object.keys(r).find((h) => h.trim() === 'รหัสพนักงาน');
            return k ? String(r[k]).trim() : '';
          })
          .filter(Boolean)
      )];
      const existingMap = new Map();
      if (fileEmpIds.length > 0) {
        const [existRows] = await connection.query(
          `SELECT empId, DATE_FORMAT(date_work, '%Y-%m-%d') AS date_work,
                  TIME_FORMAT(time_start, '%H:%i') AS time_start, TIME_FORMAT(time_end, '%H:%i') AS time_end,
                  type, hours, total
             FROM ot_records WHERE empId IN (?)`,
          [fileEmpIds]
        );
        for (const r of existRows) existingMap.set(recordKey(r.empId, r.date_work, r.time_start), r);
      }

      for (let i = 0; i < rawData.length; i++) {
        const row = rawData[i];
        const cleanRow = {};
        for (const key in row) cleanRow[key.trim()] = row[key];

        const empId = (cleanRow['รหัสพนักงาน'] || '').toString().trim();
        const fullname = (cleanRow['ชื่อ-นามสกุล'] || '').toString().trim();

        if (!empId) {
          skip(i + 2, 'error', 'ไม่มีรหัสพนักงาน');
          continue;
        }

        // [ยังไม่มีบัญชี] จดรหัสที่ยังไม่มีบัญชี (นับทุกแถว ก่อนจะถูกข้ามด้วยเหตุผลอื่น)
        if (!knownEmpIds.has(empId.toLowerCase())) {
          const m = missingUsers.get(empId) || { empId, fullname: '', rows: 0, saved: 0 };
          m.rows++;
          if (!m.fullname && fullname) m.fullname = fullname;
          missingUsers.set(empId, m);
        }

        // [Phase 2.1] เช็คสิทธิ์ทำ OT
        // [ผลนำเข้า] ชื่อที่ใช้แสดง: ชื่อในบัญชี (ถ้ามี) ไม่งั้นใช้ชื่อในไฟล์
        const user = userByEmpId.get(empId.toLowerCase()) || null;
        const finalFullname = user && user.fullname ? user.fullname : fullname;
        const who = { empId, fullname: finalFullname };   // แนบไปกับแถวที่ข้าม ให้หน้าเว็บจัดกลุ่มรายคนได้

        if (permissionMap.has(empId) && permissionMap.get(empId) === 0) {
          skippedNoPermission++;
          skip(i + 2, 'no_permission', 'สิทธิ์ทำ OT ถูกปิดอยู่ (HR ปิดในระบบ)', who);
          continue;
        }

        const rawDate = cleanRow['วันที่'];
        const rawStart = String(cleanRow['เวลาเข้า'] ?? '').trim();
        const rawEnd = String(cleanRow['เวลาออก'] ?? '').trim();
        const dateInfo = dateCheck.parsed[i];   // [วันที่ทน] แปลงไว้แล้วตอนตรวจทั้งไฟล์
        const dateWork = dateInfo.date;
        const timeStart = parseExcelTime(rawStart);
        const timeEnd = parseExcelTime(rawEnd);

        if (!dateWork) {
          skip(i + 2, 'error', dateInfo.reason || `รูปแบบวันที่ไม่ถูกต้อง: ${rawDate || '(ว่าง)'}`, who);
          continue;
        }
        // [ผลนำเข้า] แยกเหตุผลเรื่องเวลาให้ชัด (เดิมขึ้น "รูปแบบเวลาไม่ถูกต้อง" ทุกกรณี
        //   ทั้งที่ส่วนใหญ่คือวันที่ไม่ได้มาทำงาน ช่องเวลาว่างทั้งคู่ — ไม่ใช่ข้อผิดพลาด)
        if (!rawStart && !rawEnd) {
          skippedNoScan++;
          skip(i + 2, 'no_scan', 'ไม่มีเวลาสแกน (ไม่ได้มาทำงาน / วันหยุด)', { ...who, date: dateWork });
          continue;
        }
        if (!rawStart || !rawEnd) {
          skippedIncomplete++;
          skip(i + 2, 'incomplete', rawStart ? `สแกนไม่ครบ — มีเวลาเข้า ${timeStart || rawStart} แต่ไม่มีเวลาออก`
                                           : `สแกนไม่ครบ — มีเวลาออก ${timeEnd || rawEnd} แต่ไม่มีเวลาเข้า`,
               { ...who, date: dateWork });
          continue;
        }
        if (!timeStart || !timeEnd) {
          skip(i + 2, 'error', `รูปแบบเวลาไม่ถูกต้อง (เข้า "${rawStart}" / ออก "${rawEnd}")`, { ...who, date: dateWork });
          continue;
        }
        // [วันที่ทน] วันที่น่าจะพิมพ์สลับวัน/เดือน (หลุดจากเดือนหลักของไฟล์) → ไม่บันทึก ให้ HR แก้ไฟล์
        //   กันรายการ OT ไปโผล่ในเดือนผิด (เช่น ตั้งใจ 3 ก.พ. แต่พิมพ์ 2/3 → กลายเป็น 2 มี.ค.)
        if (dateInfo.suspect) {
          skip(i + 2, 'error',
            `วันที่ "${rawDate}" อ่านได้ ${fmtDateTh(dateInfo.suspect.readAs)} แต่แถวอื่นเกือบทั้งหมดเป็นเดือน ` +
            `${MONTH_TH_SHORT[Number(dateInfo.suspect.maybe.slice(5, 7)) - 1]} — น่าจะสลับวัน/เดือน ` +
            `(ถ้าตั้งใจเป็น ${fmtDateTh(dateInfo.suspect.maybe)} ให้แก้ไฟล์แล้วนำเข้าใหม่)`,
            who);
          continue;
        }

        // [Phase 2.4] เช็คกิจกรรมพิเศษ — ถ้าวันนี้ติดงานพิเศษ ให้ skip ไม่คิด OT
        const eventKey = `${empId}|${dateWork}`;
        if (eventMap.has(eventKey)) {
          skippedSpecialEvent++;
          skip(i + 2, 'special_event', `ติดกิจกรรมพิเศษ: ${eventMap.get(eventKey)}`, { ...who, date: dateWork });
          continue;
        }

        // [Phase 2.1.5] เช็ค HR ยกเลิก
        const key = `${empId}|${dateWork}|${timeStart}`;
        if (cancelledSet.has(key)) {
          skippedHrCancelled++;
          skip(i + 2, 'hr_cancelled', `HR เคยยกเลิกรายการนี้แล้ว (เข้างาน ${timeStart})`, { ...who, date: dateWork });
          continue;
        }

        // [กันเขียนทับ] วันนี้ของพนักงานคนนี้ยืนยัน/อนุมัติไปแล้ว → ไม่แตะ
        const lockedStatus = lockedMap.get(`${empId}|${dateWork}`);
        if (lockedStatus) {
          skippedLocked++;
          skip(i + 2, 'locked',
            `อยู่ในสถานะ "${lockedStatus}" แล้ว — ไม่เขียนทับ (ถ้าต้องแก้ ให้ตีกลับก่อน)`,
            { ...who, date: dateWork });
          continue;
        }

        const otResult = calculateOT(dateWork, timeStart, timeEnd);
        if (!otResult) {
          skip(i + 2, 'error', 'คำนวณ OT ไม่สำเร็จ', { ...who, date: dateWork });
          continue;
        }

        const userId = user ? user.id : null;

        // [สถานะ] รายการใหม่เริ่มที่ 'รอยืนยัน' (รอพนักงานกดยืนยันทั้งเดือน) — เดิมใช้ชื่อเก่า 'รออนุมัติ' ซึ่งชวนเข้าใจผิด
        await connection.query(
          `INSERT INTO ot_records
            (user_id, empId, fullname, date_work, time_start, time_end, type, hours, rate, total, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'รอยืนยัน')
           ON DUPLICATE KEY UPDATE
            user_id = CASE WHEN status IN (${PROTECTED_SQL}) THEN user_id ELSE VALUES(user_id) END,
            fullname = CASE WHEN status IN (${PROTECTED_SQL}) THEN fullname ELSE VALUES(fullname) END,
            time_end = CASE WHEN status IN (${PROTECTED_SQL}) THEN time_end ELSE VALUES(time_end) END,
            type = CASE WHEN status IN (${PROTECTED_SQL}) THEN type ELSE VALUES(type) END,
            hours = CASE WHEN status IN (${PROTECTED_SQL}) THEN hours ELSE VALUES(hours) END,
            rate = CASE WHEN status IN (${PROTECTED_SQL}) THEN rate ELSE VALUES(rate) END,
            total = CASE WHEN status IN (${PROTECTED_SQL}) THEN total ELSE VALUES(total) END`,
          // [กันเขียนทับ] ชั้นที่ 2 (กันพลาด): ถึงหลุดการเช็กข้างบนมาได้ SQL ก็ไม่เขียนทับรายการที่ล็อก/ยกเลิก
          [
            userId, empId, finalFullname, dateWork,
            timeStart, timeEnd, otResult.type,
            otResult.hours, otResult.rate, otResult.total,
          ]
        );

        // [ผลนำเข้า] เทียบกับของเดิมในระบบ → เพิ่มใหม่ / อัปเดต / ไม่เปลี่ยน
        const rKey = recordKey(empId, dateWork, timeStart);
        const before = existingMap.get(rKey);
        let importStatus;
        if (!before) {
          importStatus = 'inserted';
          insertedCount++;
        } else if (
          before.time_end === timeEnd && before.type === otResult.type &&
          Number(before.hours) === Number(otResult.hours) && Number(before.total) === Number(otResult.total)
        ) {
          importStatus = 'unchanged';
          unchangedCount++;
        } else {
          importStatus = 'updated';
          updatedCount++;
        }
        // แถวซ้ำในไฟล์เดียวกัน → แถวหลังต้องเห็นค่าที่เพิ่งบันทึก
        existingMap.set(rKey, { time_end: timeEnd, type: otResult.type, hours: otResult.hours, total: otResult.total });
        if (missingUsers.has(empId)) missingUsers.get(empId).saved++;   // [ยังไม่มีบัญชี]

        uploadedData.push({
          'รหัสพนักงาน': empId,
          'ชื่อ-นามสกุล': finalFullname || '-',
          'วันที่': dateWork,
          'เวลาเข้า': timeStart,
          'เวลาออก': timeEnd,
          'ประเภท': otResult.type,
          'ชั่วโมง': otResult.hours,
          'เรท': otResult.rate,
          'ยอดเงิน': otResult.total,
          importStatus,   // [ผลนำเข้า] inserted | updated | unchanged
        });
      }

      await connection.commit();
      connection.release();

      const baseMsg = `อัปโหลดสำเร็จ! เพิ่มใหม่ ${insertedCount} รายการ, อัปเดต ${updatedCount} รายการ` +
        (unchangedCount > 0 ? `, ไม่เปลี่ยน ${unchangedCount} รายการ` : '');   // [ผลนำเข้า]
      // [ผลนำเข้า] ไม่มีเวลาสแกน = ปกติ (ไม่ได้มาทำงาน) แยกออกจาก "ข้าม" ที่ต้องตรวจ
      const scanMsg = skippedNoScan > 0 ? `, ไม่มีเวลาสแกน ${skippedNoScan} วัน` : '';
      const incMsg = skippedIncomplete > 0 ? `, สแกนไม่ครบ ${skippedIncomplete} รายการ (ควรตรวจ)` : '';
      const permMsg = skippedNoPermission > 0 ? `, ข้าม ${skippedNoPermission} รายการ (สิทธิ์ทำ OT ปิด)` : '';
      const hrMsg = skippedHrCancelled > 0 ? `, ข้าม ${skippedHrCancelled} รายการ (HR เคยยกเลิก)` : '';
      const evtMsg = skippedSpecialEvent > 0 ? `, ข้าม ${skippedSpecialEvent} รายการ (ติดกิจกรรมพิเศษ)` : '';
      const lockMsg = skippedLocked > 0 ? `, ข้าม ${skippedLocked} รายการ (ยืนยัน/อนุมัติไปแล้ว)` : '';
      // [ยังไม่มีบัญชี] เตือนรหัสที่ไม่พบในระบบ (แค่แจ้ง — ระบบไม่สร้างบัญชีเอง)
      const missingList = [...missingUsers.values()];
      const missMsg = missingList.length > 0
        ? ` ⚠️ ไม่พบรหัสพนักงาน ${missingList.length} รหัสในระบบ (ตรวจว่ารหัสในไฟล์ถูกต้อง)`
        : '';

      // [บันทึกการนำเข้า] จด 1 แถวต่อการกดนำเข้า 1 ครั้ง (นำเข้าไฟล์เดิมซ้ำก็จด) — ใช้ทำหน้าประวัติ
      const stats = buildImportStats(uploadedData, skippedRows);
      const errorCount = skippedRows.filter((sk) => sk.kind === 'error').length;
      await writeImportLog({
        fileName: decodeFileName(originalName).slice(0, 255),
        importedBy: req.user?.empId || null,
        importedByName: req.user?.fullname || null,
        totalRows: rawData.length,
        saved: insertedCount + updatedCount + unchangedCount,
        inserted: insertedCount,
        updated: updatedCount,
        unchanged: unchangedCount,
        needsCheck: skippedIncomplete + errorCount,
        skippedRule: skippedNoPermission + skippedHrCancelled + skippedSpecialEvent + skippedLocked,
        noScan: skippedNoScan,
        missingCodes: missingList.length,
        ...stats,
      });

      res.json({
        message: baseMsg + scanMsg + incMsg + permMsg + hrMsg + evtMsg + lockMsg + missMsg,
        missingUsers: missingList,   // [ยังไม่มีบัญชี] [{ empId, fullname, rows, saved }]
        // [วันที่ทน] ผลตรวจวันที่ทั้งไฟล์ → notes = [{ level: 'info'|'warn', text }]
        dateCheck: {
          order: dateCheck.order,
          excelDateCells: dateMeta.excelDateCells,
          textDateCells: dateMeta.textDateCells,
          notes: dateCheck.notes,
        },
        data: uploadedData,
        summary: {
          total: rawData.length,
          inserted: insertedCount,
          updated: updatedCount,
          unchanged: unchangedCount,              // [ผลนำเข้า]
          skipped: skippedRows.length,
          skipped_no_scan: skippedNoScan,         // [ผลนำเข้า] ไม่ใช่ข้อผิดพลาด
          skipped_incomplete: skippedIncomplete,  // [ผลนำเข้า] ควรตรวจ
          errors: skippedRows.filter((s) => s.kind === 'error').length,   // [ผลนำเข้า] ข้อมูลผิดรูปแบบ
          skipped_no_permission: skippedNoPermission,
          skipped_hr_cancelled: skippedHrCancelled,
          skipped_special_event: skippedSpecialEvent, // [Phase 2.4]
          skipped_locked: skippedLocked,              // [กันเขียนทับ]
        },
        skipped: skippedRows,
      });
    } catch (dbError) {
      await connection.rollback();
      connection.release();
      console.error('DB Error:', dbError);
      return res.status(500).json({ message: 'เกิดข้อผิดพลาดในการบันทึกฐานข้อมูล', error: dbError.message });
    }
  } catch (error) {
    console.error('Upload Error:', error);
    res.status(500).json({ message: 'เกิดข้อผิดพลาดในการอ่านไฟล์', error: error.message });
  }
});

export default router;