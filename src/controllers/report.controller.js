// [ฟอร์มราชการ] ใบลงเวลา — สร้างด้วย pdfmake ตามฟอร์มจริงของอาจารย์ (+ รูปลายเซ็น)
import { buildDatetimeReport, loadSignatureImage } from "../services/pdf-form.service.js";
import { ensureHolidaysLoaded } from "../services/holiday.service.js";   // [ปฏิทิน HR]
// [ฟอร์มราชการ] ใบขวาง (หลักฐานการเบิกจ่าย) — pdfmake แนวนอน
import { buildPaymentForm } from "../services/payment-form.service.js";
// [แก้ pdfkit → pdf-lib] service สร้างรายงานสรุปด้วย pdf-lib + ฟอนต์ไทย
import { buildSummaryReport } from "../services/report-summary.service.js";
import ExcelJS from "exceljs";
import { query } from "../config/db.js";
// [คำนำหน้า] รวมคำนำหน้า + ชื่อ สำหรับพิมพ์ลง PDF (นางสาว → น.ส.)
import { withPrefix } from "../utils/person-name.js";
import fs from "fs";
import path from "path";

// ดึงข้อมูล OT ที่อนุมัติแล้วทั้งหมด (ทุกคน) ตามเดือน/ปี — สำหรับ HR/การเงิน
const fetchApprovedOTAll = async (month, year) => {
  const rows = await query(
    `SELECT 
      r.date_work, r.type, r.time_start, r.time_end, 
      r.hours, r.rate, r.total, r.location, r.status,
      r.empId,
      COALESCE(u.fullname, r.empId) AS fullname
    FROM ot_records r
    LEFT JOIN users u ON r.empId = u.empId
    WHERE r.status = 'อนุมัติ'
      AND MONTH(r.date_work) = ?
      AND YEAR(r.date_work) = ?
    ORDER BY r.empId ASC, r.date_work ASC`,
    [month, year]
  );
  return rows;
};

// ดึงข้อมูล OT ที่อนุมัติแล้วของ user คนเดียว — สำหรับพนักงาน
const fetchApprovedOTByUser = async (empId, month, year) => {
  const rows = await query(
    `SELECT 
      date_work, type, time_start, time_end,
      hours, rate, total, location
    FROM ot_records
    WHERE empId = ? AND status = 'อนุมัติ'
      AND MONTH(date_work) = ?
      AND YEAR(date_work) = ?
    ORDER BY date_work ASC`,
    [empId, month, year]
  );
  return rows;
};

// ─────────────────────────────────────────────────────────────
// สร้างรายงาน PDF (สรุป OT)
//   [แก้ pdfkit → pdf-lib] เดิมใช้ pdfkit วาดเอง → ภาษาไทยเพี้ยน
//   ตอนนี้เรียก buildSummaryReport() ที่ฝังฟอนต์ TH Sarabun แล้ว
//   ตรรกะสิทธิ์เหมือนเดิม: HR/การเงิน/admin เห็นทุกคน, พนักงานเห็นแค่ตัวเอง
// ─────────────────────────────────────────────────────────────
export const generateOTReportPDF = async (req, res) => {
  try {
    const { month, year } = req.query;
    const isHRorFinance = ['hr', 'finance', 'admin'].includes(req.user.role);

    const otData = isHRorFinance
      ? await fetchApprovedOTAll(month, year)
      : await fetchApprovedOTByUser(req.user.empId, month, year);

    if (!otData.length)
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ที่อนุมัติแล้วในเดือนนี้" });

    const totalHours = otData.reduce((sum, o) => sum + Number(o.hours || 0), 0);
    const totalAmount = otData.reduce((sum, o) => sum + Number(o.total || 0), 0);

    // สร้าง PDF ด้วย pdf-lib (ฟอนต์ไทยไม่เพี้ยน) — คืน bytes ส่งกลับตรง ไม่ต้องเขียนไฟล์ tmp
    const pdfBytes = await buildSummaryReport({
      month, year, isHRorFinance, otData, totalHours, totalAmount,
    });

    const fileName = `OT_Report_${year}_${month}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error("PDF Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// สร้างรายงาน Excel (คงเดิม — ExcelJS รองรับภาษาไทยอยู่แล้ว)
export const generateOTReportExcel = async (req, res) => {
  try {
    const { month, year } = req.query;
    const isHRorFinance = ['hr', 'finance', 'admin'].includes(req.user.role);

    const otData = isHRorFinance
      ? await fetchApprovedOTAll(month, year)
      : await fetchApprovedOTByUser(req.user.empId, month, year);

    if (!otData.length)
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ที่อนุมัติแล้วในเดือนนี้" });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("OT Summary");

    // Header row
    sheet.columns = [
      { header: "รหัสพนักงาน", key: "empId", width: 15 },
      { header: "ชื่อ-สกุล", key: "fullname", width: 20 },
      { header: "วันที่", key: "date_work", width: 15 },
      { header: "ประเภท", key: "type", width: 12 },
      { header: "เวลาเริ่ม", key: "time_start", width: 10 },
      { header: "เวลาเลิก", key: "time_end", width: 10 },
      { header: "ชั่วโมง", key: "hours", width: 10 },
      { header: "อัตรา", key: "rate", width: 10 },
      { header: "รวม(บาท)", key: "total", width: 12 },
      { header: "ภาระงาน", key: "location", width: 25 },
    ];

    // Style header
    sheet.getRow(1).fill = {
      type: 'pattern', pattern: 'solid',
      fgColor: { argb: 'FF1D4ED8' }
    };
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };

    otData.forEach(r => {
      sheet.addRow({
        ...r,
        date_work: new Date(r.date_work).toLocaleDateString('th-TH'),
      });
    });

    // แถวรวม
    const totalHours = otData.reduce((s, o) => s + Number(o.hours || 0), 0);
    const totalAmount = otData.reduce((s, o) => s + Number(o.total || 0), 0);
    sheet.addRow({});
    const sumRow = sheet.addRow({
      empId: "รวมทั้งหมด",
      hours: totalHours.toFixed(2),
      total: totalAmount.toFixed(2),
    });
    sumRow.font = { bold: true };

    const fileName = `OT_Report_${year}_${month}_${Date.now()}.xlsx`;
    const filePath = path.join("tmp", fileName);
    fs.mkdirSync("tmp", { recursive: true });

    await workbook.xlsx.writeFile(filePath);
    res.download(filePath, fileName, () => {
      setTimeout(() => fs.unlinkSync(filePath), 5000);
    });
  } catch (err) {
    console.error("Excel Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ════════════════════════════════════════════
// [ฟอร์มราชการ] ออกใบลงเวลาปฏิบัติงาน
//   GET /api/report/datetime-form?empId=&month=&year=
//   - เลือกพนักงาน 1 คน + เดือน/ปี → ดึง record → สร้างฟอร์ม → ดาวน์โหลด
//   - ดึงเฉพาะ status 'อนุมัติ' (ผอ. อนุมัติแล้ว = จบ flow Phase E)
//   - สิทธิ์: HR/การเงิน/admin เลือกพนักงานคนไหนก็ได้ / คนอื่นได้แค่ของตัวเองเท่านั้น
//     (เดิมไม่เช็ก → user แก้ empId ใน URL แล้วโหลดของคนอื่นได้)
// ════════════════════════════════════════════
export const generateDatetimeForm = async (req, res) => {
  try {
    const { month, year } = req.query;
    const canSelectEmployee = ['hr', 'finance', 'admin'].includes(req.user.role);
    const empId = canSelectEmployee ? req.query.empId : req.user.empId;
    if (!empId || !month || !year) {
      return res.status(400).json({ message: "ต้องระบุ empId, month, year" });
    }

    // ดึงข้อมูลพนักงาน (ชื่อ + ไฟล์ลายเซ็น)
    const userRows = await query(
      "SELECT empId, prefix, fullname, signature_path FROM users WHERE empId = ? LIMIT 1",   // [คำนำหน้า] + prefix
      [empId]
    );
    const fullname = userRows.length ? withPrefix(userRows[0].prefix, userRows[0].fullname) : empId;   // [คำนำหน้า]

    // ดึงเฉพาะรายการที่ ผอ. อนุมัติแล้ว
    const records = await query(
      `SELECT date_work, time_start, time_end, type, hours, total, status
       FROM ot_records
       WHERE empId = ?
         AND MONTH(date_work) = ?
         AND YEAR(date_work) = ?
         AND status = 'อนุมัติ'
       ORDER BY date_work ASC`,
      [empId, month, year]
    );

    if (!records.length) {
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ที่อนุมัติแล้วของพนักงานคนนี้ในเดือนที่เลือก" });
    }

    // รูปลายเซ็น (ถ้าพนักงานยังไม่อัปโหลด → null → ช่องลายมือชื่อเว้นว่าง)
    const signature = loadSignatureImage(userRows[0]?.signature_path);

    await ensureHolidaysLoaded();   // [ปฏิทิน HR] ใบลงเวลาใช้วันหยุดจากปฏิทิน HR
    const pdfBytes = await buildDatetimeReport({ fullname, month, year, records, signature });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="datetime_${empId}_${year}_${month}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error("generateDatetimeForm Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ════════════════════════════════════════════
// [ฟอร์มราชการ] ออกใบขวาง (หลักฐานการเบิกจ่ายเงินค่าตอบแทนฯ)
//   GET /api/report/payment-form?month=&year=&empId=
//     - empId=ALL → ทุกคนที่มี OT อนุมัติแล้วในเดือนนั้น (ไฟล์เดียว คนละหน้า)
//     - empId=<รหัส> → คนเดียว
//   - ดึงเฉพาะ status 'อนุมัติ'
//   - สิทธิ์: HR/การเงิน/admin เลือกใครก็ได้ (รวม ALL) / คนอื่นได้แค่ของตัวเอง
// ════════════════════════════════════════════
export const generatePaymentForm = async (req, res) => {
  try {
    const { month, year } = req.query;
    const canSelectEmployee = ['hr', 'finance', 'admin'].includes(req.user.role);
    const empId = canSelectEmployee ? req.query.empId : req.user.empId;
    if (!empId || !month || !year) {
      return res.status(400).json({ message: "ต้องระบุ empId, month, year" });
    }
    const isAll = empId === 'ALL';

    const rows = await query(
      `SELECT r.empId, COALESCE(u.fullname, r.fullname, r.empId) AS fullname, u.prefix,
              r.date_work, r.time_start, r.time_end, r.type, r.hours, r.rate, r.total
       FROM ot_records r
       LEFT JOIN users u ON r.empId = u.empId
       WHERE r.status = 'อนุมัติ'
         AND MONTH(r.date_work) = ?
         AND YEAR(r.date_work) = ?
         ${isAll ? '' : 'AND r.empId = ?'}
       ORDER BY r.empId ASC, r.date_work ASC`,
      isAll ? [month, year] : [month, year, empId]
    );

    if (!rows.length) {
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ที่อนุมัติแล้วในเดือนที่เลือก" });
    }

    // จัดกลุ่มรายคน (เรียงตามรหัสพนักงาน)
    const byEmp = new Map();
    for (const r of rows) {
      // [คำนำหน้า] ชื่อบนใบขวาง = คำนำหน้า + ชื่อ-สกุล
      if (!byEmp.has(r.empId)) byEmp.set(r.empId, { empId: r.empId, fullname: withPrefix(r.prefix, r.fullname), records: [] });
      byEmp.get(r.empId).records.push(r);
    }

    const pdfBytes = await buildPaymentForm({ month, year, employees: [...byEmp.values()] });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="payment_${isAll ? 'ALL' : empId}_${year}_${month}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error("generatePaymentForm Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// [Phase 3] ดึงรายชื่อพนักงานที่มี record ในเดือน (สำหรับ dropdown เลือกคนในหน้า Report)
//   [ฟอร์มราชการ] เปลี่ยนเป็นเฉพาะคนที่มี OT 'อนุมัติ' แล้ว (ให้ตรงกับที่ฟอร์มดึงได้จริง)
export const listEmployeesWithOT = async (req, res) => {
  try {
    const { month, year } = req.query;
    const rows = await query(
      `SELECT DISTINCT r.empId, COALESCE(u.fullname, r.empId) AS fullname
       FROM ot_records r
       LEFT JOIN users u ON r.empId = u.empId
       WHERE MONTH(r.date_work) = ? AND YEAR(r.date_work) = ?
         AND r.status = 'อนุมัติ'
       ORDER BY r.empId ASC`,
      [month, year]
    );
    res.json(rows);
  } catch (err) {
    console.error("listEmployeesWithOT Error:", err);
    res.status(500).json({ message: err.message });
  }
};