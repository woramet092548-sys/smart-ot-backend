// ไฟล์: src/services/payment-form.service.js
// [ฟอร์มราชการ] "หลักฐานการเบิกจ่ายเงินค่าตอบแทนการปฏิบัติงานนอกเวลาราชการ" (ใบขวาง)
//   - A4 แนวนอน, พนักงาน 1 คน = 1 หน้า (โหลดทั้งเดือนทุกคน = หลายหน้าในไฟล์เดียว)
//   - ตามฟอร์ม Excel ปี 2569 ของอาจารย์:
//       ตารางวันที่แบ่ง 3 บล็อก: 1–13 / 14–27 / 28–31 (บล็อกละ 14 ช่อง, บล็อกแรกช่องแรกว่าง)
//       แต่ละบล็อกมี 3 แถว: 50 (วันธรรมดา ชม.ละ 50) / 60 (วันหยุด ชม.ละ 60) / 300 (วันหยุด เหมา 300)
//       เหนือตัวเลขวันมีช่วงเวลาตัวหนังสือแนวตั้ง เช่น "17.00-20.00"
//       ด้านขวา: รวมชั่วโมงวันปกติ / รวมชั่วโมงวันหยุด / จำนวนวันเหมา 300 / จำนวนเงิน
//       ท้ายตาราง: ยอดรวม + จำนวนเงินเป็นตัวอักษร (แบบ BAHTTEXT ใน Excel)
//   - ต่างจากฟอร์มเปล่าเล็กน้อย: แถวชื่อวัน (จ. อ. พ. ...) ในฟอร์มเปล่าพิมพ์ตายตัว
//     (ถูกเฉพาะเดือนที่วันที่ 1 เป็นวันอังคาร) → ที่นี่คำนวณชื่อวันตามเดือนจริง
//   - ใช้ pdfmake (ภาษาไทยไม่เพี้ยน) + SVG สำหรับตัวหนังสือแนวตั้ง
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { OT_CONFIG } from '../config/ot-rules.js';

const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.join(__dirname, '..', 'assets', 'fonts');

const printer = new PdfPrinter({
  Sarabun: {
    normal: path.join(FONTS, 'Sarabun-Regular.ttf'),
    bold: path.join(FONTS, 'Sarabun-Bold.ttf'),
    italics: path.join(FONTS, 'Sarabun-Regular.ttf'),
    bolditalics: path.join(FONTS, 'Sarabun-Bold.ttf'),
  },
});

// ─────────────────────────────────────────────────────────────
// ค่าที่พิมพ์ลงฟอร์ม (แก้ตรงนี้ที่เดียวถ้าชื่อผู้จัดทำเปลี่ยน)
// ─────────────────────────────────────────────────────────────
export const PAYMENT_FORM_CONFIG = {
  UNIVERSITY: 'มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าพระนครเหนือ',
  PREPARER_NAME: 'นางสาวนัฏฐ์หทัยกร  อร่ามพงษ์',   // ผู้จัดทำใบอนุมัติเบิกเงิน (ตามฟอร์มปี 2569)
};

const TH_MONTHS = [
  '', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const TH_WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

// บล็อกวันที่ตามฟอร์ม: บล็อกละ 14 ช่อง — ช่องที่ k (0-13) ของบล็อก b คือวันที่ start + k
//   บล็อกแรกเริ่มที่ "วันที่ 0" → ช่องแรกว่างเสมอ (เหมือนฟอร์มจริง)
const BLOCKS = [{ start: 0 }, { start: 14 }, { start: 28 }];
const DAY_COLS = 14;

// ─────────────────────────────────────────────────────────────
// helpers
// ─────────────────────────────────────────────────────────────
const pad2 = (n) => String(n).padStart(2, '0');
const toKey = (d) => {
  if (d instanceof Date) return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return String(d).substring(0, 10);
};
// '08:30:00' → '08.30' (ฟอร์มใช้จุด)
const dotTime = (t) => (t ? String(t).substring(0, 5).replace(':', '.') : '');
// ตัวเลขชั่วโมง: 3 → '3', 2.5 → '2.5'
const fmtHours = (n) => String(Number(n.toFixed(2)));
// จำนวนเงิน: 0 → '-', 1350 → '1,350.00' (เหมือนรูปแบบบัญชีใน Excel)
const fmtMoney = (n) => (n ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-');

// ─────────────────────────────────────────────────────────────
// แปลงตัวเลขเป็นคำอ่านเงินบาท (เหมือน =BAHTTEXT() ใน Excel)
//   3450 → 'สามพันสี่ร้อยห้าสิบบาทถ้วน', 1250.5 → 'หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์'
// ─────────────────────────────────────────────────────────────
const TH_DIGITS = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const TH_UNITS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

// อ่านตัวเลขไม่เกิน 6 หลัก (หนึ่งกลุ่มก่อนคำว่า "ล้าน")
//   hasHigher = มีกลุ่มล้านอยู่ข้างหน้า (ใช้ตัดสินว่าหลักหน่วยเลข 1 อ่าน "เอ็ด")
const readGroup = (numStr, hasHigher) => {
  let out = '';
  const len = numStr.length;
  for (let i = 0; i < len; i++) {
    const d = Number(numStr[i]);
    const pos = len - i - 1;
    if (d === 0) continue;
    if (pos === 0 && d === 1 && (len > 1 && Number(numStr.slice(0, -1)) > 0 || hasHigher)) out += 'เอ็ด';
    else if (pos === 1 && d === 2) out += 'ยี่สิบ';
    else if (pos === 1 && d === 1) out += 'สิบ';
    else out += TH_DIGITS[d] + TH_UNITS[pos];
  }
  return out;
};

const readInteger = (n) => {
  if (n === 0) return 'ศูนย์';
  const s = String(n);
  const groups = [];
  for (let end = s.length; end > 0; end -= 6) groups.unshift(s.slice(Math.max(0, end - 6), end));
  let out = '';
  groups.forEach((g, idx) => {
    const text = readGroup(g.replace(/^0+/, '') || '0', idx > 0);
    if (Number(g) > 0) out += text;
    if (idx < groups.length - 1) out += 'ล้าน';
  });
  return out;
};

export const bahtText = (amount) => {
  const satangTotal = Math.round(Number(amount || 0) * 100);
  const baht = Math.floor(satangTotal / 100);
  const satang = satangTotal % 100;
  if (baht === 0 && satang === 0) return 'ศูนย์บาทถ้วน';
  let out = baht > 0 ? readInteger(baht) + 'บาท' : '';
  out += satang > 0 ? readInteger(satang) + 'สตางค์' : 'ถ้วน';
  return out;
};

// ─────────────────────────────────────────────────────────────
// จัดข้อมูล record ของพนักงาน 1 คน → รายวัน
//   kind: 'weekday' (แถว 50) / 'hourly' (วันหยุด แถว 60) / 'flat' (วันหยุด เหมา แถว 300)
// ─────────────────────────────────────────────────────────────
const buildDayMap = (records) => {
  const [wH, wM] = OT_CONFIG.WORK_END_TIME.split(':').map(Number);
  const map = new Map();
  for (const r of records) {
    const key = toKey(r.date_work);
    if (map.has(key)) continue; // วันเดียวมีหลาย record → ใช้อันแรก (เหมือนใบลงเวลา)
    const hours = Number(r.hours || 0);
    const total = Number(r.total || 0);
    let kind = 'weekday';
    if (r.type === 'วันหยุด') {
      kind = Number(r.rate) === OT_CONFIG.WEEKEND_FLAT_RATE ? 'flat' : 'hourly';
    }
    // ช่วงเวลาแนวตั้ง: วันธรรมดา = เวลาเลิกงาน + ชม.OT (เหมือนสูตรในฟอร์ม), วันหยุด = เวลาเข้า-ออกจริง
    let label = '';
    if (hours > 0) {
      label = kind === 'weekday'
        ? `${pad2(wH)}.${pad2(wM)}-${pad2(wH + Math.floor(hours))}.${pad2(wM)}`
        : `${dotTime(r.time_start)}-${dotTime(r.time_end)}`;
    }
    map.set(key, { kind, hours, total, label });
  }
  return map;
};

// ─────────────────────────────────────────────────────────────
// ขนาดตาราง (หน่วย pt, ไม่รวม padding) — รวมแล้วพอดี A4 แนวนอน
// ─────────────────────────────────────────────────────────────
const W = {
  seq: 20, name: 92, rateHr: 43, rateFlat: 43, day: 18.5,
  sumWeekday: 36, sumHoliday: 36, sumFlat: 32, money: 50, payDate: 42, sign: 85,
};
const WIDTHS = [
  W.seq, W.name, W.rateHr, W.rateFlat,
  ...Array(DAY_COLS).fill(W.day),
  W.sumWeekday, W.sumHoliday, W.sumFlat, W.money, W.payDate, W.sign,
];
const COL = { seq: 0, name: 1, rateHr: 2, rateFlat: 3, day0: 4, S: 18, T: 19, U: 20, V: 21, payDate: 22, sign: 23 };
const NCOLS = WIDTHS.length; // 24
const LABEL_H = 44;          // ความสูงแถวตัวหนังสือแนวตั้ง
const ROW_H = 13.5;          // ความสูงแถวตัวเลข (50/60/300)
const DAY_H = 12.5;          // ความสูงแถวเลขวันที่ / ชื่อวัน

// ตัวหนังสือแนวตั้ง (หมุน -90°) ด้วย SVG
const verticalText = (text) => {
  if (!text) return { text: '' };
  const fs = 7.5;
  const w = W.day;
  const h = LABEL_H - 2;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<text x="0" y="0" font-family="Sarabun" font-size="${fs}" text-anchor="middle" ` +
      `transform="translate(${w / 2 + fs * 0.35},${h / 2}) rotate(-90)">${text}</text></svg>`,
    width: w,
    height: h,
  };
};

// แถวว่าง 24 ช่อง
const emptyRow = () => Array.from({ length: NCOLS }, () => ({ text: '' }));

// ─────────────────────────────────────────────────────────────
// สร้างตาราง 1 คน
// ─────────────────────────────────────────────────────────────
const buildEmployeeTable = ({ seq, fullname, records, month, year }) => {
  const daysInMonth = new Date(year, month, 0).getDate();
  const dayMap = buildDayMap(records);
  const dayInfo = (day) => (day >= 1 && day <= daysInMonth
    ? (dayMap.get(`${year}-${pad2(month)}-${pad2(day)}`) || { kind: null, hours: 0, total: 0, label: '' })
    : null); // null = ไม่มีวันนี้ในเดือน (หรือช่องแรกของบล็อกแรก)

  const body = [];
  const heights = [];
  const push = (row, h) => { body.push(row); heights.push(h); };

  // ── หัวตาราง 3 แถว ──
  const h1 = emptyRow();
  const mid1 = [0, 24, 0, 0];   // ข้อความ 1 บรรทัด
  const mid3 = [0, 12, 0, 0];   // ข้อความ 3 บรรทัด
  h1[COL.seq] = { text: 'ลำดับ\nที่', style: 'th', rowSpan: 3, margin: [0, 18, 0, 0] };
  h1[COL.name] = { text: 'ชื่อ-สกุล', style: 'th', rowSpan: 3, margin: mid1 };
  h1[COL.rateHr] = { text: 'อัตรา\nค่าตอบแทน\nชั่วโมงละ', style: 'th', rowSpan: 3, margin: mid3 };
  h1[COL.rateFlat] = { text: 'อัตรา\nค่าตอบแทน\nเหมาจ่าย', style: 'th', rowSpan: 3, margin: mid3 };
  h1[COL.day0] = { text: 'วันที่ปฏิบัติงาน', style: 'th', colSpan: DAY_COLS };
  h1[COL.S] = { text: 'รวมเวลาปฏิบัติงาน', style: 'th', colSpan: 3 };
  h1[COL.V] = { text: 'จำนวนเงิน', style: 'th', rowSpan: 3, margin: mid1 };
  h1[COL.payDate] = { text: 'วันเดือนปี\nที่รับเงิน', style: 'th', rowSpan: 3, margin: [0, 18, 0, 0] };
  h1[COL.sign] = { text: 'ลายมือชื่อผู้รับเงิน', style: 'th', rowSpan: 3, margin: mid1 };
  push(h1, 14);

  const h2 = emptyRow();
  for (let k = 0; k < DAY_COLS; k++) h2[COL.day0 + k] = verticalText(dayInfo(BLOCKS[0].start + k)?.label);
  h2[COL.S] = { text: 'วันปกติ\n(ชั่วโมง)', style: 'th', rowSpan: 2, margin: [0, 14, 0, 0] };
  h2[COL.T] = { text: 'วันหยุด\n(ชั่วโมง)', style: 'th', rowSpan: 2, margin: [0, 14, 0, 0] };
  h2[COL.U] = { text: 'วันหยุด\n(300)', style: 'th', rowSpan: 2, margin: [0, 14, 0, 0] };
  push(h2, LABEL_H);

  // แถวชื่อวัน: ช่องที่ k ตรงกับวันที่ k ของบล็อกแรก (บล็อกอื่นห่าง 14/28 วัน → ชื่อวันตรงกันพอดี)
  const h3 = emptyRow();
  for (let k = 0; k < DAY_COLS; k++) {
    const d = new Date(year, month - 1, BLOCKS[0].start + k); // วันที่ 0 = วันสุดท้ายของเดือนก่อน
    h3[COL.day0 + k] = { text: TH_WEEKDAYS[d.getDay()], style: 'tdSmall' };
  }
  push(h3, DAY_H);

  // ── เนื้อหา 3 บล็อก ──
  const grand = { S: 0, T: 0, U: 0, V: 0 };
  const bodyStart = body.length;

  BLOCKS.forEach((blk, b) => {
    // แถวตัวหนังสือแนวตั้ง (บล็อก 2, 3 — บล็อก 1 อยู่ในหัวตาราง)
    if (b > 0) {
      const lr = emptyRow();
      for (let k = 0; k < DAY_COLS; k++) lr[COL.day0 + k] = verticalText(dayInfo(blk.start + k)?.label);
      push(lr, LABEL_H);
    }

    // แถวเลขวันที่
    const dr = emptyRow();
    for (let k = 0; k < DAY_COLS; k++) {
      const day = blk.start + k;
      dr[COL.day0 + k] = { text: day >= 1 && day <= daysInMonth ? String(day) : '', style: 'td' };
    }
    push(dr, DAY_H);

    // 3 แถว: 50 / 60 / 300
    const rows = [
      { kind: 'weekday', rateCol: COL.rateHr, rate: OT_CONFIG.WEEKDAY_RATE },
      { kind: 'hourly', rateCol: COL.rateHr, rate: OT_CONFIG.WEEKEND_RATE },
      { kind: 'flat', rateCol: COL.rateFlat, rate: OT_CONFIG.WEEKEND_FLAT_RATE },
    ];
    rows.forEach(({ kind, rateCol, rate }) => {
      const r = emptyRow();
      r[rateCol] = { text: String(rate), style: 'td' };
      let sumHours = 0, count = 0, money = 0;
      for (let k = 0; k < DAY_COLS; k++) {
        const info = dayInfo(blk.start + k);
        if (!info) continue; // ไม่มีวันนี้ → เว้นว่าง
        if (info.kind === kind && info.hours > 0) {
          r[COL.day0 + k] = { text: fmtHours(info.hours), style: 'td' };
          sumHours += info.hours;
          count += 1;
          money += info.total;
        } else {
          r[COL.day0 + k] = { text: '-', style: 'td' };
        }
      }
      // ช่องสรุปด้านขวา (ตามสูตรในฟอร์ม)
      if (kind === 'weekday') {
        r[COL.S] = { text: fmtHours(sumHours), style: 'td' };
        r[COL.T] = { text: '-', style: 'td' };
        grand.S += sumHours;
      } else if (kind === 'hourly') {
        r[COL.S] = { text: '-', style: 'td' };
        r[COL.T] = { text: fmtHours(sumHours), style: 'td' };
        grand.T += sumHours;
      } else {
        r[COL.U] = { text: String(count), style: 'td' };
        grand.U += count;
      }
      r[COL.V] = { text: fmtMoney(money), style: 'tdRight' };
      grand.V += money;
      push(r, ROW_H);
    });
  });

  // ลำดับที่ / ชื่อ / วันที่รับเงิน / ลายมือชื่อ — ผสานเซลล์ยาวตลอดเนื้อหา
  const bodyRows = body.length - bodyStart;
  body[bodyStart][COL.seq] = { text: String(seq), style: 'td', rowSpan: bodyRows };
  // ชื่อยาวจะขึ้นบรรทัดใหม่เองในช่อง (ช่องสูงตลอดทั้งตาราง)
  body[bodyStart][COL.name] = { text: fullname, style: 'tdLeft', rowSpan: bodyRows };
  body[bodyStart][COL.payDate] = { text: '', rowSpan: bodyRows };
  body[bodyStart][COL.sign] = { text: '', rowSpan: bodyRows };

  // ── แถวรวม (มีเส้นเฉพาะช่องสรุป) ──
  const noBorder = [false, false, false, false];
  const tr = emptyRow().map((c) => ({ ...c, border: noBorder }));
  tr[COL.day0 + DAY_COLS - 1] = { text: 'รวม', style: 'tdRight', border: noBorder };
  tr[COL.S] = { text: fmtHours(grand.S), style: 'td' };
  tr[COL.T] = { text: fmtHours(grand.T), style: 'td' };
  tr[COL.U] = { text: String(grand.U), style: 'td' };
  tr[COL.V] = { text: fmtMoney(grand.V), style: 'tdRight' };
  push(tr, ROW_H);

  return { body, heights, grandTotal: grand.V };
};

// ─────────────────────────────────────────────────────────────
// ส่วนลงนามท้ายหน้า
// ─────────────────────────────────────────────────────────────
const buildFooter = (grandTotal) => ({
  margin: [0, 12, 0, 0],
  columns: [
    {
      width: '55%',
      stack: [
        { text: 'ขอรับรองว่าผู้มีรายชื่อข้างต้นปฏิบัติงานนอกเวลาจริง', margin: [40, 0, 0, 12] },
        { text: 'ลงชื่อ ..................................................................  ผู้รับรองการปฏิบัติงาน' },
        { text: '(..................................................................)', margin: [28, 2, 0, 12] },
        { text: 'ลงชื่อ ..................................................................  หัวหน้าผู้ควบคุม' },
        { text: '(..................................................................)', margin: [28, 2, 0, 0] },
      ],
    },
    {
      width: '45%',
      stack: [
        {
          text: [
            'รวมเงินจ่ายทั้งสิ้น ( ',
            { text: bahtText(grandTotal), bold: true },
            ' )',
          ],
          alignment: 'center',
          margin: [0, 12, 0, 12],
        },
        { text: 'ลงชื่อ ..................................................................  ผู้จัดทำใบอนุมัติเบิกเงิน', alignment: 'right' },
        { text: `(${PAYMENT_FORM_CONFIG.PREPARER_NAME})`, alignment: 'center', margin: [20, 2, 0, 0] },
      ],
    },
  ],
});

// ─────────────────────────────────────────────────────────────
// สร้างใบขวาง → คืน Promise<Buffer>
//   opts: { month (1-12), year (ค.ศ.), employees: [{ empId, fullname, records: [...] }] }
//   พนักงานแต่ละคนขึ้นหน้าใหม่, ลำดับที่เรียง 1, 2, 3, ...
// ─────────────────────────────────────────────────────────────
export const buildPaymentForm = ({ month, year, employees }) => {
  month = Number(month);
  year = Number(year);

  const content = [];
  employees.forEach((emp, idx) => {
    const { body, heights, grandTotal } = buildEmployeeTable({
      seq: idx + 1, fullname: emp.fullname, records: emp.records, month, year,
    });
    content.push(
      {
        text: 'หลักฐานการเบิกจ่ายเงินค่าตอบแทนการปฏิบัติงานนอกเวลาราชการ',
        style: 'title',
        pageBreak: idx > 0 ? 'before' : undefined,
      },
      { text: `${PAYMENT_FORM_CONFIG.UNIVERSITY} ประจำเดือน ${TH_MONTHS[month]} ${year + 543}`, style: 'title', margin: [0, 0, 0, 4] },
      {
        table: { headerRows: 0, widths: WIDTHS, heights: (i) => heights[i], body },
        layout: {
          hLineWidth: () => 0.6,
          vLineWidth: () => 0.6,
          paddingLeft: () => 1,
          paddingRight: () => 1,
          paddingTop: () => 1,
          paddingBottom: () => 0,
        },
      },
      buildFooter(grandTotal),
    );
  });

  const docDefinition = {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [20, 22, 20, 16],
    info: { title: `ใบขวาง ${TH_MONTHS[month]} ${year + 543}` },
    defaultStyle: { font: 'Sarabun', fontSize: 9 },
    styles: {
      title: { fontSize: 12, bold: true, alignment: 'center' },
      th: { fontSize: 8, bold: false, alignment: 'center' },
      td: { fontSize: 8.5, alignment: 'center' },
      tdSmall: { fontSize: 7.5, alignment: 'center' },
      tdLeft: { fontSize: 9, alignment: 'left' },
      tdRight: { fontSize: 8.5, alignment: 'right' },
    },
    content,
  };

  return new Promise((resolve, reject) => {
    try {
      const pdfDoc = printer.createPdfKitDocument(docDefinition);
      const chunks = [];
      pdfDoc.on('data', (c) => chunks.push(c));
      pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
      pdfDoc.on('error', reject);
      pdfDoc.end();
    } catch (err) {
      reject(err);
    }
  });
};
