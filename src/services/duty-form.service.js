// ไฟล์: src/services/duty-form.service.js
// [ฟอร์มราชการ] "แบบฟอร์มรายงานผลการปฏิบัติงานการทำงานนอกเวลาราชการ" (ใบภาระงาน)
//   - A4 แนวตั้ง ตามฟอร์มจริงของอาจารย์: หัวกระดาษ 4 บรรทัด + ตาราง "ลำดับที่ | ผลการปฏิบัติงาน" 20 แถว
//     + คำรับรอง + ช่องลงนามผู้ควบคุมการทำงาน
//   - ข้อมูลมาจากตาราง duty_reports (Phase D: พนักงานกรอกเป็นข้อ ๆ ในหน้า "ภาระงานรายเดือน")
//   - 1 แถวในตาราง = 1 บรรทัด → ข้อที่ยาวจะตัดขึ้นแถวใหม่ (ใส่เลขข้อเฉพาะบรรทัดแรก)
//     ตัดคำภาษาไทยด้วย Intl.Segmenter (ตัดตามคำ ไม่ตัดกลางคำ) + วัดความกว้างจริงด้วยฟอนต์ Sarabun
//   - ถ้ายังไม่กดยืนยัน (status = draft) → มีลายน้ำ "ฉบับร่าง" (ใช้ดูตัวอย่างก่อนยืนยัน)
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');
// fontkit (มากับ pdfmake) — ใช้วัดความกว้างข้อความเพื่อตัดบรรทัดให้พอดีช่อง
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
// ค่าที่พิมพ์ลงฟอร์ม
// ─────────────────────────────────────────────────────────────
export const DUTY_FORM_CONFIG = {
  UNIVERSITY: 'มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าพระนครเหนือ',
  UNIT_NAME: 'สำนักคอมพิวเตอร์และเทคโนโลยีสารสนเทศ',
  MIN_ROWS: 20,   // ตารางในฟอร์มจริงมี 20 แถว (ถ้าข้อความยาวเกิน ตารางจะยืดเพิ่มให้เอง)
};

const TH_MONTHS = [
  '', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

// ขนาดตาราง (ไม่รวม padding) — ใกล้เคียงฟอร์มจริง
const PAGE_MARGIN_X = 72;
const PAD_X = 5;                                       // padding ซ้าย-ขวาในช่อง
const NO_COL_W = 46;                                   // ช่อง "ลำดับที่"
// ช่องผลการปฏิบัติงาน = ความกว้างหน้า A4 − ขอบซ้ายขวา − ช่องลำดับ − padding 4 ด้าน − เส้นตาราง
const TEXT_COL_W = 595.28 - PAGE_MARGIN_X * 2 - NO_COL_W - PAD_X * 4 - 3;
const FONT_SIZE = 11;
const ROW_H = 15;                                      // ความสูงแถว (ไม่รวม padding)

// ─────────────────────────────────────────────────────────────
// ตัดข้อความเป็นบรรทัดให้พอดีความกว้าง (รองรับภาษาไทย)
// ─────────────────────────────────────────────────────────────
const _font = fontkit.openSync(path.join(FONTS, 'Sarabun-Regular.ttf'));
const textWidth = (text) => (_font.layout(text).advanceWidth / _font.unitsPerEm) * FONT_SIZE;

// แยกเป็น "คำ" — ใช้ตัวตัดคำไทยของ Node (Intl.Segmenter) ถ้าไม่มี → แยกทีละตัวอักษร (เกาะสระ/วรรณยุกต์ไว้กับพยัญชนะ)
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
const splitWords = (text) => (segmenter
  ? [...segmenter.segment(text)].map((s) => s.segment)
  : text.match(/.[ัิ-ฺ็-๎]*/gu) || []);
// แยกทีละตัวอักษร (ใช้ตอนคำเดียวยาวเกินบรรทัด)
const splitChars = (text) => text.match(/.[ัิ-ฺ็-๎]*/gu) || [];

const wrapText = (text, maxWidth) => {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of splitWords(para)) {
      if (textWidth(line + word) <= maxWidth) {
        line += word;
        continue;
      }
      if (line.trim() !== '') lines.push(line.trimEnd());
      line = word.trimStart();
      // คำเดียวยาวเกินบรรทัด → ตัดทีละตัวอักษร
      while (textWidth(line) > maxWidth) {
        let cut = '';
        for (const ch of splitChars(line)) {
          if (textWidth(cut + ch) > maxWidth) break;
          cut += ch;
        }
        lines.push(cut);
        line = line.slice(cut.length);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
};

// ─────────────────────────────────────────────────────────────
// สร้างใบภาระงาน → คืน Promise<Buffer>
//   opts: { fullname, month (1-12), year (ค.ศ.), items: [{ no, text }], isDraft }
// ─────────────────────────────────────────────────────────────
export const buildDutyForm = ({ fullname, month, year, items, isDraft = false }) => {
  month = Number(month);
  year = Number(year);
  const lastDay = new Date(year, month, 0).getDate();
  const monthText = `${TH_MONTHS[month]} พ.ศ. ${year + 543}`;

  // หัวตาราง
  const body = [[
    { text: 'ลำดับที่', style: 'th', margin: [0, 7, 0, 0] },
    {
      text: `ผลการปฏิบัติงานระหว่างวันที่ 1 ${monthText}\nถึงวันที่ ${lastDay} ${monthText}`,
      style: 'th',
    },
  ]];

  // แถวข้อมูล: แต่ละข้อตัดเป็นหลายบรรทัด — เลขข้ออยู่บรรทัดแรก
  (items || []).forEach((it, idx) => {
    wrapText(it.text || '', TEXT_COL_W).forEach((line, li) => {
      body.push([
        { text: li === 0 ? String(idx + 1) : '', style: 'tdCenter' },
        { text: line, style: 'td' },
      ]);
    });
  });
  // เติมแถวว่างให้ครบ 20 แถวตามฟอร์ม
  while (body.length - 1 < DUTY_FORM_CONFIG.MIN_ROWS) {
    body.push([{ text: '', style: 'tdCenter' }, { text: '', style: 'td' }]);
  }

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [PAGE_MARGIN_X, 70, PAGE_MARGIN_X, 40],
    info: { title: `ใบภาระงาน ${fullname} ${TH_MONTHS[month]} ${year + 543}` },
    // ยังไม่ยืนยัน → ลายน้ำ "ฉบับร่าง"
    watermark: isDraft
      ? { text: 'ฉบับร่าง', font: 'Sarabun', color: '#DC2626', opacity: 0.12, bold: true, fontSize: 90 }
      : undefined,
    defaultStyle: { font: 'Sarabun', fontSize: FONT_SIZE },
    styles: {
      title: { fontSize: 12.5, bold: true, alignment: 'center', lineHeight: 1.15 },
      th: { fontSize: 11, bold: true, alignment: 'center' },
      td: { fontSize: FONT_SIZE },
      tdCenter: { fontSize: FONT_SIZE, alignment: 'center' },
      certify: { fontSize: 11, bold: true, alignment: 'center' },
      sign: { fontSize: 11, bold: true, alignment: 'right' },
    },
    content: [
      { text: DUTY_FORM_CONFIG.UNIVERSITY, style: 'title' },
      { text: 'แบบฟอร์มรายงานผลการปฏิบัติงานการทำงานนอกเวลาราชการ', style: 'title' },
      { text: fullname, style: 'title' },
      { text: `ชื่อหน่วยงาน  ${DUTY_FORM_CONFIG.UNIT_NAME}`, style: 'title', margin: [0, 0, 0, 18] },
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [NO_COL_W, TEXT_COL_W],
          heights: (row) => (row === 0 ? 30 : ROW_H),
          body,
        },
        layout: {
          hLineWidth: () => 0.8,
          vLineWidth: () => 0.8,
          paddingLeft: () => PAD_X,
          paddingRight: () => PAD_X,
          paddingTop: () => 2,
          paddingBottom: () => 1,
        },
      },
      {
        text: 'ขอรับรองว่าบุคคลข้างต้นได้มาปฏิบัติงานและมีผลงานที่ปฏิบัติตามเสนอมาข้างต้นนี้จริง',
        style: 'certify',
        margin: [0, 22, 0, 0],
      },
      { text: '...............................................................ผู้ควบคุมการทำงาน', style: 'sign', margin: [0, 30, 0, 0] },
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

export { wrapText };
