// ไฟล์: src/services/pdf-form.service.js
// [Phase 3] สร้าง PDF โดยวางข้อมูลทับ "ฟอร์มเปล่า" จริง (ไม่ generate ใหม่ กันฟอนต์/เส้นเพี้ยน)
//   ใช้ pdf-lib เปิด template + ฝัง TH Sarabun + เขียนข้อความลงพิกัดที่กำหนด
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, '..', 'assets');
const FORMS = path.join(ASSETS, 'forms');
const FONTS = path.join(ASSETS, 'fonts');

// โหลดฟอนต์ครั้งเดียว (cache)
let _fontRegular = null;
let _fontBold = null;
const loadFonts = () => {
  if (!_fontRegular) _fontRegular = fs.readFileSync(path.join(FONTS, 'THSarabunNew.ttf'));
  if (!_fontBold) _fontBold = fs.readFileSync(path.join(FONTS, 'THSarabunNew-Bold.ttf'));
  return { regular: _fontRegular, bold: _fontBold };
};

const TH_MONTHS = [
  '', 'มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน',
  'กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'
];

// ─────────────────────────────────────────────────────────────
// [Phase 3] ใบลงเวลาปฏิบัติงาน (datetime-blank.pdf)
//   - แนวตั้ง A4 (595 x 842)
//   - 30 แถว — เรียง record ต่อกันลงมา (ไม่เว้นตามวันที่)
//   - คอลัมน์: ชื่อ(ชิดซ้าย) | วันเดือนปี | เวลามา | เวลากลับ | ประเภทวันลา (จัดกึ่งกลาง)
//   พิกัดขอบคอลัมน์/แถว ได้จากการวิเคราะห์เส้นตารางจริง
// ─────────────────────────────────────────────────────────────
export const buildDatetimeReport = async ({ fullname, month, year, records }) => {
  const tplBytes = fs.readFileSync(path.join(FORMS, 'datetime-blank.pdf'));
  const pdf = await PDFDocument.load(tplBytes);
  pdf.registerFontkit(fontkit);
  const fonts = loadFonts();
  const font = await pdf.embedFont(fonts.regular);

  const page = pdf.getPages()[0];
  const H = page.getHeight(); // 842

  // ขอบบนของแต่ละแถว (top-origin) — 30 แถว
  const ROW_TOP = [78,99,120,140,161,181,202,222,243,263,284,304,325,346,366,387,407,428,448,469,489,510,531,551,572,592,613,633,654,674];
  // ขอบซ้าย-ขวาของแต่ละคอลัมน์ [x0, x1]
  const COL = {
    name:  [43, 131],
    date:  [131, 202],
    in:    [202, 258],
    out:   [258, 320],
    leave: [320, 399],
  };
  const BLACK = rgb(0.1, 0.1, 0.1);

  // helper: วาดข้อความจัดกึ่งกลางในคอลัมน์ (แปลง y top→bottom origin)
  const drawCenter = (colKey, yTop, text, size = 11) => {
    if (text == null || text === '') return;
    const [x0, x1] = COL[colKey];
    const w = font.widthOfTextAtSize(String(text), size);
    const x = x0 + (x1 - x0 - w) / 2;
    page.drawText(String(text), { x, y: H - yTop - size, size, font, color: BLACK });
  };

  // helper: วาดข้อความชิดซ้าย (สำหรับคอลัมน์ชื่อ)
  const drawLeft = (colKey, yTop, text, size = 10) => {
    if (text == null || text === '') return;
    const [x0] = COL[colKey];
    page.drawText(String(text), { x: x0 + 4, y: H - yTop - size, size, font, color: BLACK });
  };

  // [Phase 3] เรียง record ต่อกันลงมา (ไม่เว้นตามวันที่)
  //   records เรียงตามวันที่จาก SQL (ORDER BY date_work ASC) อยู่แล้ว
  for (let i = 0; i < records.length; i++) {
    if (i >= ROW_TOP.length) break; // เกิน 30 แถวไม่ไหว (กันล้น)
    const rec = records[i];
    const yTop = ROW_TOP[i] + 3;

    drawLeft('name', yTop, fullname, 10);
    drawCenter('date', yTop, formatThaiDate(rec.date_work), 11);
    drawCenter('in', yTop, rec.time_start, 11);
    drawCenter('out', yTop, rec.time_end, 11);

    // ประเภทวันลา: ใส่เฉพาะวันหยุด (ตรงกับฟอร์มเดิม "วันเสาร์/วันอาทิตย์")
    if (rec.type === 'วันหยุด') {
      const wd = new Date(rec.date_work).getDay();
      const label = wd === 0 ? 'วันอาทิตย์' : (wd === 6 ? 'วันเสาร์' : 'วันหยุด');
      drawCenter('leave', yTop, label, 10);
    }
  }

  return await pdf.save();
};

// แปลงวันที่เป็น DD/MM/YYYY (ค.ศ. ตามที่ฟอร์มเดิมใช้)
function formatThaiDate(dateStr) {
  const d = new Date(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export { TH_MONTHS };