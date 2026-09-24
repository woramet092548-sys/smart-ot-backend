// ไฟล์: src/services/report-summary.service.js
// [แก้ pdf-lib → pdfmake] สร้าง PDF "รายงานสรุป OT" ด้วย pdfmake
//   เหตุผล: pdf-lib วางสระ/วรรณยุกต์ไทยซ้อนกันเพี้ยน (ไม่มี text shaping)
//   pdfmake จัดตำแหน่งอักขระไทยถูกต้อง 100% + ทำตารางง่าย
//   หมายเหตุ ESM: โปรเจกต์เป็น "type":"module" แต่ pdfmake เป็น CommonJS
//     จึงต้องใช้ createRequire เรียก แล้วโหลดฟอนต์ด้วย path แบบ absolute
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const PdfPrinter = require('pdfmake');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.join(__dirname, '..', 'assets', 'fonts');

// ประกาศฟอนต์ Sarabun (ต้องใช้ absolute path เพราะ pdfmake อ่านไฟล์จาก path นี้ตรง ๆ)
const fontDescriptor = {
  Sarabun: {
    normal: path.join(FONTS, 'Sarabun-Regular.ttf'),
    bold: path.join(FONTS, 'Sarabun-Bold.ttf'),
    italics: path.join(FONTS, 'Sarabun-Regular.ttf'),
    bolditalics: path.join(FONTS, 'Sarabun-Bold.ttf'),
  }
};

// สร้าง printer ครั้งเดียว (reuse)
const printer = new PdfPrinter(fontDescriptor);

// สี (ธีมเดียวกับเว็บ)
const BLUE = '#1D4ED8';
const GRAY = '#6B7280';
const ZEBRA = '#F5F7FB';

// helper: format ค่าในตาราง
const fmtDate = (d) => new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const fmtNum = (n) => (n != null ? Number(n).toLocaleString() : '-');
const fmtHours = (n) => (n != null ? Number(n).toFixed(2) : '-');

// สร้าง 1 บล็อกตารางของพนักงาน 1 คน (หัว + แถวข้อมูล)
const buildEmpTable = (rows) => {
  const header = ['วันที่', 'ประเภท', 'เวลาเริ่ม', 'เวลาเลิก', 'ชั่วโมง', 'อัตรา', 'รวม(บาท)']
    .map(h => ({ text: h, style: 'th' }));

  const body = [header];
  rows.forEach(r => {
    body.push([
      { text: fmtDate(r.date_work), style: 'td' },
      { text: r.type || '-', style: 'td' },
      { text: r.time_start || '-', style: 'td' },
      { text: r.time_end || '-', style: 'td' },
      { text: fmtHours(r.hours), style: 'tdRight' },
      { text: fmtNum(r.rate), style: 'tdRight' },
      { text: fmtNum(r.total), style: 'tdRight' },
    ]);
  });

  return {
    table: {
      headerRows: 1,
      widths: [62, 55, 50, 50, 42, 45, 55],
      body,
    },
    layout: {
      fillColor: (rowIndex) => (rowIndex === 0 ? BLUE : (rowIndex % 2 === 0 ? ZEBRA : null)),
      hLineWidth: () => 0.5,
      vLineWidth: () => 0,
      hLineColor: () => '#E5E7EB',
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    },
    margin: [0, 0, 0, 6],
  };
};

// ─────────────────────────────────────────────────────────────
// สร้าง PDF รายงานสรุป → คืน Buffer
//   opts: { month, year, isHRorFinance, otData, totalHours, totalAmount }
// ─────────────────────────────────────────────────────────────
export const buildSummaryReport = ({ month, year, isHRorFinance, otData, totalHours, totalAmount }) => {
  const content = [
    { text: 'รายงานเบิกค่าทำงานล่วงเวลา (OT)', style: 'title' },
    { text: `ประจำเดือน ${month}/${year}`, style: 'subtitle' },
    { text: '', margin: [0, 0, 0, 10] },
  ];

  if (isHRorFinance) {
    // จัดกลุ่มรายคน
    const byEmp = {};
    otData.forEach(r => {
      if (!byEmp[r.empId]) byEmp[r.empId] = { fullname: r.fullname, rows: [], hours: 0, total: 0 };
      byEmp[r.empId].rows.push(r);
      byEmp[r.empId].hours += Number(r.hours || 0);
      byEmp[r.empId].total += Number(r.total || 0);
    });

    Object.values(byEmp).forEach(emp => {
      content.push({ text: `พนักงาน: ${emp.fullname}`, style: 'empName' });
      content.push(buildEmpTable(emp.rows));
      content.push({
        text: `รวม ${emp.hours.toFixed(2)} ชม.  |  ${emp.total.toLocaleString()} บาท`,
        style: 'empSum',
      });
      content.push({ text: '', margin: [0, 0, 0, 10] });
    });
  } else {
    content.push(buildEmpTable(otData));
  }

  // เส้นคั่น + สรุปยอดรวมทั้งหมด
  content.push({
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1, lineColor: GRAY }],
    margin: [0, 8, 0, 8],
  });
  content.push({ text: `รวมชั่วโมงทั้งหมด: ${totalHours.toFixed(2)} ชั่วโมง`, style: 'grandTotal' });
  content.push({ text: `รวมจำนวนเงิน: ${totalAmount.toLocaleString()} บาท`, style: 'grandTotal' });

  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 40],
    defaultStyle: { font: 'Sarabun', fontSize: 12, color: '#1A1A1A' },
    styles: {
      title: { fontSize: 18, bold: true, alignment: 'center' },
      subtitle: { fontSize: 13, color: GRAY, alignment: 'center', margin: [0, 2, 0, 0] },
      empName: { fontSize: 13, bold: true, margin: [0, 6, 0, 4] },
      empSum: { fontSize: 12, bold: true, alignment: 'right' },
      grandTotal: { fontSize: 13, bold: true, alignment: 'right', margin: [0, 2, 0, 0] },
      th: { bold: true, color: '#FFFFFF', fontSize: 11 },
      td: { fontSize: 11 },
      tdRight: { fontSize: 11, alignment: 'right' },
    },
    content,
  };

  // สร้าง PDF แล้วรวม chunk เป็น Buffer (คืน Promise<Buffer>)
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