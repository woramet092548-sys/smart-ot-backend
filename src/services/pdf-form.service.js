// ไฟล์: src/services/pdf-form.service.js
// [ฟอร์มราชการ] สร้าง "รายงานลงเวลาการปฏิบัติงานนอกเวลาราชการ" (ใบลงเวลา) ตามฟอร์มจริงของอาจารย์
//   - เปลี่ยนจาก pdf-lib (วางทับ template) → pdfmake (วาดตารางเอง)
//     เหตุผล: 1) pdf-lib วางสระ/วรรณยุกต์ไทยซ้อนกันเพี้ยน
//             2) ฟอร์มเปล่ามีแค่ 28 แถว แต่เดือนมีได้ถึง 31 วัน → ต้องวาดแถวตามจำนวนวันจริง
//   - หน้าตาเลียนแบบ "ตัวอย่างรายงานลงเวลา" ที่อาจารย์ให้มา:
//       1 แถว = 1 วัน (ครบทุกวันในเดือน), วันที่แบบ DD/MM/YYYY (ค.ศ.)
//       วันเสาร์/อาทิตย์/นักขัตฤกษ์ที่ไม่ได้มาทำงาน → ใส่ประเภทวัน + ขีด "------" ในช่องลายมือชื่อ
//       วันที่มาทำงาน → ใส่รูปลายเซ็นของพนักงาน (ที่อัปโหลดไว้ในหน้า Signature) ถ้าไม่มีรูป → ว่างไว้ให้เซ็นมือ
//   - หมายเหตุ ESM: pdfmake เป็น CommonJS → ใช้ createRequire (แบบเดียวกับ report-summary.service.js)
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
// [ปฏิทิน HR] วันหยุดมาจากตาราง org_holidays (ผู้เรียกต้อง await ensureHolidaysLoaded() ก่อน — report.controller ทำแล้ว)
import { isAnyHoliday, isPublicHoliday } from './holiday.service.js';

const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');
// fontkit (มากับ pdfmake อยู่แล้ว) — ใช้วัดความกว้างข้อความ เพื่อย่อฟอนต์ชื่อยาว ๆ ให้พอดีช่อง
const fontkit = createRequire(require.resolve('pdfmake'))('@foliojs-fork/fontkit');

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
// ค่าที่พิมพ์ลงฟอร์ม (แก้ตรงนี้ที่เดียวถ้าหน่วยงาน/ตำแหน่งผู้ลงนามเปลี่ยน)
// ─────────────────────────────────────────────────────────────
export const FORM_CONFIG = {
  UNIT_NAME: 'สำนักคอมพิวเตอร์และเทคโนโลยีสารสนเทศ',
  SUPERVISOR_TITLE: 'หัวหน้าสำนักงานผู้อำนวยการ',   // ตำแหน่งใต้ลายเซ็นผู้ควบคุม
};

const TH_MONTHS = [
  '', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const pad2 = (n) => String(n).padStart(2, '0');

// วัดความกว้างข้อความ (หน่วย pt) ด้วยฟอนต์ Sarabun จริง
const _measureFont = fontkit.openSync(path.join(FONTS, 'Sarabun-Regular.ttf'));
const textWidth = (text, size) =>
  (_measureFont.layout(String(text)).advanceWidth / _measureFont.unitsPerEm) * size;

// หาขนาดฟอนต์ที่ทำให้ข้อความอยู่ในบรรทัดเดียว (ไม่เล็กกว่า minSize)
const fitFontSize = (text, maxWidth, baseSize, minSize = 7) => {
  let size = baseSize;
  while (size > minSize && textWidth(text, size) > maxWidth) size -= 0.5;
  return size;
};

// แปลง date_work จาก DB (อาจเป็น Date หรือ string) → 'YYYY-MM-DD' แบบเวลาท้องถิ่น (กัน timezone เลื่อน 1 วัน)
const toKey = (d) => {
  if (d instanceof Date) return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return String(d).substring(0, 10);
};

// ตัดวินาทีทิ้ง '19:15:00' → '19:15'
const hhmm = (t) => (t ? String(t).substring(0, 5) : '');

// ─────────────────────────────────────────────────────────────
// โหลดรูปลายเซ็นของพนักงาน → data URL (ให้ pdfmake ใช้) หรือ null ถ้าไม่มี
//   signaturePath ใน DB เก็บแบบ '/uploads/signatures/sign_xxx.png'
//   ไฟล์จริงอยู่ที่ <โฟลเดอร์ backend>/uploads/signatures/ (เพราะรัน npm run dev จากโฟลเดอร์ backend)
//   ใช้ path.basename กันคนแก้ path ใน DB ให้ไปอ่านไฟล์อื่น
// ─────────────────────────────────────────────────────────────
export const loadSignatureImage = (signaturePath) => {
  if (!signaturePath) return null;
  const filePath = path.join(process.cwd(), 'uploads', 'signatures', path.basename(signaturePath));
  if (!fs.existsSync(filePath)) return null;
  return 'data:image/png;base64,' + fs.readFileSync(filePath).toString('base64');
};

// ป้าย "ประเภทวันลา" ของวันหยุด (ตามตัวอย่าง: วันเสาร์ / วันอาทิตย์ / วันหยุดนักขัตฤกษ์)
const dayOffLabel = (dateObj) => {
  if (isPublicHoliday(dateObj)) return 'วันหยุดนักขัตฤกษ์';
  const wd = dateObj.getDay();
  if (wd === 6) return 'วันเสาร์';
  if (wd === 0) return 'วันอาทิตย์';
  return '';
};

// ─────────────────────────────────────────────────────────────
// สร้างใบลงเวลา 1 คน 1 เดือน → คืน Promise<Buffer>
//   opts: { fullname, month (1-12), year (ค.ศ.), records: [{date_work, time_start, time_end, ...}],
//           signature: data URL ของรูปลายเซ็น (จาก loadSignatureImage) หรือ null }
// ─────────────────────────────────────────────────────────────
export const buildDatetimeReport = ({ fullname, month, year, records, signature = null }) => {
  month = Number(month);
  year = Number(year);
  const daysInMonth = new Date(year, month, 0).getDate();   // 28–31

  // จัด record ตามวันที่ (ถ้าวันเดียวมีหลาย record ใช้อันแรก)
  const byDate = new Map();
  for (const r of records) {
    const key = toKey(r.date_work);
    if (!byDate.has(key)) byDate.set(key, r);
  }

  // หัวตาราง
  const header = ['ชื่อ-สกุล', 'วันเดือนปี', 'เวลามา', 'เวลากลับ', 'ประเภทวันลา', 'ลายมือชื่อ\nผู้ปฏิบัติงาน', 'หมายเหตุ']
    .map((t) => ({ text: t, style: 'th' }));

  // ความกว้างคอลัมน์ (ไม่รวม padding ซ้าย-ขวา 4+4) — รวมแล้วพอดีหน้า A4 แนวตั้ง
  const WIDTHS = [96, 64, 46, 46, 74, 82, 55];
  // ชื่อยาวเกินช่อง → ย่อฟอนต์ลงให้อยู่บรรทัดเดียว
  const nameSize = fitFontSize(fullname, WIDTHS[0], 10);

  // แถวข้อมูล: 1 แถวต่อ 1 วัน
  const body = [header];
  for (let day = 1; day <= daysInMonth; day++) {
    const dateObj = new Date(year, month - 1, day);
    const key = `${year}-${pad2(month)}-${pad2(day)}`;
    const rec = byDate.get(key);
    const isOff = isAnyHoliday(dateObj);
    const worked = !!(rec && rec.time_start);

    // ช่องลายมือชื่อ:
    //   วันหยุดที่ไม่ได้มาทำงาน → ขีด "------"
    //   วันที่มาทำงาน + มีรูปลายเซ็น → ใส่รูป / ไม่มีรูป → ว่างไว้ให้เซ็นมือ
    let signCell = { text: '', style: 'tdSmall' };
    if (isOff && !worked) {
      signCell = { text: '--------------------', style: 'tdSmall' };
    } else if (worked && signature) {
      signCell = { image: signature, fit: [WIDTHS[5], 15], alignment: 'center' };
    }

    body.push([
      { text: fullname, style: 'tdLeft', fontSize: nameSize },
      { text: `${pad2(day)}/${pad2(month)}/${year}`, style: 'td' },
      { text: worked ? hhmm(rec.time_start) : '', style: 'td' },
      { text: worked ? hhmm(rec.time_end) : '', style: 'td' },
      { text: isOff ? dayOffLabel(dateObj) : '', style: 'tdSmall' },
      signCell,
      { text: '', style: 'td' },
    ]);
  }

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [34, 28, 34, 20],
    info: { title: `ใบลงเวลา ${fullname} ${TH_MONTHS[month]} ${year + 543}` },
    defaultStyle: { font: 'Sarabun', fontSize: 10 },
    styles: {
      title: { fontSize: 12, bold: true, alignment: 'center' },
      th: { fontSize: 10, bold: true, alignment: 'center' },
      td: { fontSize: 10, alignment: 'center' },
      tdLeft: { fontSize: 10, alignment: 'left' },
      tdSmall: { fontSize: 9, alignment: 'center' },
      sign: { fontSize: 10, alignment: 'center' },
    },
    content: [
      { text: 'รายงานลงเวลาการปฏิบัติงานนอกเวลาราชการ', style: 'title' },
      { text: FORM_CONFIG.UNIT_NAME, style: 'title', margin: [0, 0, 0, 4] },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: WIDTHS,
          // ความสูงแถว (ไม่รวม padding): หัว 28, ข้อมูลแถวละ 16.5 → 31 วันพอดี 1 หน้า
          heights: (row) => (row === 0 ? 28 : 16.5),
          body,
        },
        layout: {
          hLineWidth: () => 0.8,
          vLineWidth: () => 0.8,
          paddingTop: (row) => (row === 0 ? 2 : 3),
          paddingBottom: () => 0,
          paddingLeft: () => 4,
          paddingRight: () => 4,
        },
      },
      // ส่วนลงนามผู้ควบคุม (กึ่งกลางหน้า ตามตัวอย่าง)
      { text: '(..............................................................)', style: 'sign', margin: [0, 26, 0, 0] },
      { text: FORM_CONFIG.SUPERVISOR_TITLE, style: 'sign' },
      { text: 'ผู้ควบคุม', style: 'sign' },
    ],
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

export { TH_MONTHS };
