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
// [Phase 3.1] วันหยุดราชการไทย (สำหรับคิดวันหยุดนักขัตฤกษ์)
import { isAnyHoliday } from '../config/holidays.js';
// [17:00] กฎ OT ย้ายไปไว้ที่ config/ot-rules.js (ใช้ร่วมกับใบขวาง)
import { OT_CONFIG } from '../config/ot-rules.js';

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
//   ตอนนี้บังคับอ่านทุกเซลล์เป็น "ข้อความ" ตั้งแต่ตอน readFile (cellText:true)
//   จึงไม่มี serial number เข้ามาอีก → parse เป็น D/M/Y แบบไทยตรงๆ
//   (ยังเผื่อ fallback serial ไว้ กันไฟล์แปลก แต่ "ไม่สลับวัน/เดือน")
// ─────────────────────────────────────────────────────────────
const parseExcelDate = (rawDate) => {
  if (rawDate === null || rawDate === undefined || rawDate === '') return null;

  const str = String(rawDate).trim();

  // รูปแบบ ISO: YYYY-MM-DD
  if (str.match(/^\d{4}-\d{2}-\d{2}/)) {
    return str.substring(0, 10);
  }

  // รูปแบบไทย: D/M/Y (วัน/เดือน/ปี) — มาตรฐานหลักของระบบ
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      const day = parts[0].padStart(2, '0');
      const month = parts[1].padStart(2, '0');
      let year = parseInt(parts[2], 10);
      if (isNaN(year)) return null;
      if (year > 2500) year -= 543;   // พ.ศ. → ค.ศ.
      else if (year < 100) year += 2000;
      // กันค่าผิดช่วง
      if (Number(month) < 1 || Number(month) > 12) return null;
      if (Number(day) < 1 || Number(day) > 31) return null;
      return `${year}-${month}-${day}`;
    }
  }

  // Fallback: เผื่อยังมี serial number หลุดเข้ามา (เช่นไฟล์ .xlsx แปลกๆ)
  // [Phase 2.6] อ่าน serial ตรงๆ ตามจริง — ไม่สลับวัน/เดือนอีกต่อไป
  const num = Number(rawDate);
  if (!isNaN(num) && num > 10000) {
    const ms = Math.round((num - 25569) * 86400 * 1000);
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    const mo = (d.getUTCMonth() + 1).toString().padStart(2, '0');
    const da = d.getUTCDate().toString().padStart(2, '0');
    return `${y}-${mo}-${da}`;
  }

  return null;
};

// ─────────────────────────────────────────────────────────────
// คำนวณ OT
// [Phase 2.5] วันธรรมดา: นับจาก WORK_END_TIME (17:00) ตามจริง, ปัดลงชั่วโมงเต็ม (Math.floor), สูงสุด 3 ชม.
// [Phase 2.5] วันหยุด: โหมด FLAT = ถ้ามีชั่วโมงทำงาน > 0 ได้ 300 เหมา (ไม่สนชั่วโมง)
//             โหมด HOURLY = คิด hours × WEEKEND_RATE สูงสุด 5 ชม. (logic เดิม เผื่ออาจารย์เปลี่ยน)
//   คืนค่า reason = เหตุผลถ้าไม่ได้ OT (เผื่อใช้แสดงใน "กดดูรายละเอียด" กลุ่ม C2)
// ─────────────────────────────────────────────────────────────
const calculateOT = (dateWork, timeStart, timeEnd) => {
  const [y, mo, d] = dateWork.split('-').map(Number);
  const dateObj = new Date(y, mo - 1, d);
  if (isNaN(dateObj.getTime())) return null;

  const dayOfWeek = dateObj.getDay();
  // [Phase 3.1] วันหยุด = เสาร์/อาทิตย์ "หรือ" วันหยุดนักขัตฤกษ์ (เช็คจาก holidays.js)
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

// ─────────────────────────────────────────────────────────────
// [Phase 2.6] อ่านไฟล์ → rows (รองรับทั้ง .xlsx/.xls/.csv)
//   - บังคับอ่านทุกเซลล์เป็นข้อความ (cellText:true, raw:false) กันบั๊ก serial number
//
// [CSV fix] แก้บั๊ก CSV 2 จุด (เทสแล้วว่าของเดิมพังจริง):
//   1) CSV ที่ Excel ไทย save แบบ "CSV (Comma delimited)" เป็นภาษาไทยแบบ Windows-874 (ANSI)
//      เดิมอ่านด้วย latin1 → หัวคอลัมน์ภาษาไทยเพี้ยน → ทุกแถวถูกข้าม "ไม่มีรหัสพนักงาน"
//      → ตอนนี้ถอดด้วย TextDecoder('windows-874') ได้ภาษาไทยถูกต้อง
//   2) เดิม xlsx "เดาชนิดข้อมูล" ใน CSV เอง → วันที่ปี พ.ศ. เช่น 1/5/2569 กลายเป็น 1/5/69 → ปี 2069
//      → ตอนนี้ใส่ raw:true ให้อ่านทุกช่องเป็นข้อความตรงตามไฟล์ แล้วให้ parseExcelDate แปลงเอง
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
  // raw:false → ได้ค่าที่ฟอร์แมตเป็นข้อความ (วันที่เป็น string ตามที่เห็นในเซลล์)
  return xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], {
    raw: false,
    defval: '',
  });
};

// ─────────────────────────────────────────────────────────────
// GET /api/upload/history
// ─────────────────────────────────────────────────────────────
router.get('/history', auth, allowRoles('hr', 'finance', 'admin'), async (req, res) => {
  try {
    const connection = await pool.getConnection();
    const [rows] = await connection.query(`
      SELECT
        DATE_FORMAT(MIN(created_at), '%Y-%m-%d') AS import_date,
        DATE_FORMAT(MIN(created_at), '%H:%i') AS import_time,
        DATE_FORMAT(MIN(created_at), '%Y-%m-%d %H:%i') AS batch_key,
        COUNT(*) AS total_records,
        SUM(CASE WHEN hours > 0 THEN 1 ELSE 0 END) AS ot_count,
        ROUND(SUM(hours), 2) AS total_hours,
        ROUND(SUM(total), 2) AS total_amount
      FROM ot_records
      GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d %H:%i')
      ORDER BY MIN(created_at) DESC
      LIMIT 20
    `);
    connection.release();
    res.json(rows);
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
    const rawData = readRowsFromFile(req.file.path, originalName);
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
        const dateWork = parseExcelDate(rawDate);
        const timeStart = parseExcelTime(rawStart);
        const timeEnd = parseExcelTime(rawEnd);

        if (!dateWork) {
          skip(i + 2, 'error', `รูปแบบวันที่ไม่ถูกต้อง: ${rawDate || '(ว่าง)'}`, who);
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
      // [ยังไม่มีบัญชี] เตือนรหัสที่ยังไม่มีบัญชีในระบบ (แค่แจ้ง — ระบบไม่สร้างบัญชีเอง)
      const missingList = [...missingUsers.values()];
      const missMsg = missingList.length > 0
        ? ` ⚠️ พบรหัสพนักงาน ${missingList.length} รหัสที่ยังไม่มีบัญชีในระบบ`
        : '';

      res.json({
        message: baseMsg + scanMsg + incMsg + permMsg + hrMsg + evtMsg + lockMsg + missMsg,
        missingUsers: missingList,   // [ยังไม่มีบัญชี] [{ empId, fullname, rows, saved }]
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