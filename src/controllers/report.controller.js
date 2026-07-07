// [Phase 3] service วางข้อมูลทับฟอร์มจริง
import { buildDatetimeReport } from "../services/pdf-form.service.js";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { query } from "../config/db.js";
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

// สร้างรายงาน PDF
export const generateOTReportPDF = async (req, res) => {
  try {
    const { month, year, report_type } = req.query;
    const isHRorFinance = ['hr', 'finance', 'admin'].includes(req.user.role);

    // HR/การเงิน เห็นทุกคน, พนักงานเห็นแค่ตัวเอง
    const otData = isHRorFinance
      ? await fetchApprovedOTAll(month, year)
      : await fetchApprovedOTByUser(req.user.empId, month, year);

    if (!otData.length)
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ที่อนุมัติแล้วในเดือนนี้" });

    const totalHours = otData.reduce((sum, o) => sum + Number(o.hours || 0), 0);
    const totalAmount = otData.reduce((sum, o) => sum + Number(o.total || 0), 0);

    const doc = new PDFDocument({ margin: 40 });
    const fileName = `OT_Report_${year}_${month}_${Date.now()}.pdf`;
    const filePath = path.join("tmp", fileName);
    fs.mkdirSync("tmp", { recursive: true });

    const writeStream = fs.createWriteStream(filePath);
    doc.pipe(writeStream);

    // หัวเอกสาร
    doc.fontSize(18).text("รายงานเบิกค่าทำงานล่วงเวลา (OT)", { align: "center" });
    doc.moveDown(0.5);
    doc.fontSize(12).text(`เดือน: ${month}/${year}`, { align: "center" });
    doc.moveDown();

    if (isHRorFinance) {
      // สรุปรายคน
      const byEmp = {};
      otData.forEach(r => {
        if (!byEmp[r.empId]) byEmp[r.empId] = { fullname: r.fullname, rows: [], hours: 0, total: 0 };
        byEmp[r.empId].rows.push(r);
        byEmp[r.empId].hours += Number(r.hours || 0);
        byEmp[r.empId].total += Number(r.total || 0);
      });

      Object.values(byEmp).forEach(emp => {
        doc.fontSize(12).text(`พนักงาน: ${emp.fullname}`, { underline: true });
        doc.fontSize(9).text("วันที่ | ประเภท | เวลาเริ่ม | เวลาเลิก | ชั่วโมง | อัตรา | รวม(บาท)");
        emp.rows.forEach(r => {
          const d = new Date(r.date_work).toLocaleDateString('th-TH');
          doc.text(`${d} | ${r.type || '-'} | ${r.time_start} | ${r.time_end} | ${r.hours} | ${r.rate} | ${r.total}`);
        });
        doc.text(`รวม: ${emp.hours.toFixed(2)} ชม. | ${emp.total.toFixed(2)} บาท`, { bold: true });
        doc.moveDown();
      });
    } else {
      doc.fontSize(10).text("วันที่ | ประเภท | เวลาเริ่ม | เวลาเลิก | ชั่วโมง | อัตรา | รวม(บาท)", { underline: true });
      doc.moveDown(0.3);
      otData.forEach(r => {
        const d = new Date(r.date_work).toLocaleDateString('th-TH');
        doc.text(`${d} | ${r.type || '-'} | ${r.time_start} | ${r.time_end} | ${r.hours} | ${r.rate} | ${r.total}`);
      });
    }

    doc.moveDown();
    doc.fontSize(12).text(`รวมชั่วโมงทั้งหมด: ${totalHours.toFixed(2)} ชั่วโมง`);
    doc.text(`รวมจำนวนเงิน: ${totalAmount.toFixed(2)} บาท`);

    doc.end();

    writeStream.on("finish", () => {
      res.download(filePath, fileName, () => {
        setTimeout(() => fs.unlinkSync(filePath), 5000);
      });
    });
  } catch (err) {
    console.error("PDF Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// สร้างรายงาน Excel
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
    sheet.getRow(1).font = { bold: true };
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
// [Phase 3] ออกใบลงเวลาปฏิบัติงาน (วางทับฟอร์มจริง)
//   GET /api/report/datetime-form?empId=&month=&year=
//   - เลือกพนักงาน 1 คน + เดือน/ปี → ดึง record → วางลงฟอร์ม → ดาวน์โหลด
//   - ⚠️ [ชั่วคราว] ดึงทุก status (ยังไม่มี flow approve) — ภายหลังจำกัดเป็น 'อนุมัติ'
// ════════════════════════════════════════════
export const generateDatetimeForm = async (req, res) => {
  try {
    const { empId, month, year } = req.query;
    if (!empId || !month || !year) {
      return res.status(400).json({ message: "ต้องระบุ empId, month, year" });
    }

    // ดึงข้อมูลพนักงาน + record ของเดือนนั้น
    const userRows = await query(
      "SELECT empId, fullname FROM users WHERE empId = ? LIMIT 1",
      [empId]
    );
    const fullname = userRows.length ? userRows[0].fullname : empId;

    // ⚠️ [Phase 3 ชั่วคราว] ดึงทุก status — ภายหลังเพิ่ม AND status='อนุมัติ'
    const records = await query(
      `SELECT date_work, time_start, time_end, type, hours, total, status
       FROM ot_records
       WHERE empId = ?
         AND MONTH(date_work) = ?
         AND YEAR(date_work) = ?
         AND status != 'ยกเลิกโดย HR'
       ORDER BY date_work ASC`,
      [empId, month, year]
    );

    if (!records.length) {
      return res.status(404).json({ message: "ไม่พบข้อมูล OT ของพนักงานคนนี้ในเดือนที่เลือก" });
    }

    const pdfBytes = await buildDatetimeReport({ fullname, month, year, records });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="datetime_${empId}_${year}_${month}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error("generateDatetimeForm Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// [Phase 3] ดึงรายชื่อพนักงานที่มี record ในเดือน (สำหรับ dropdown เลือกคนในหน้า Report)
export const listEmployeesWithOT = async (req, res) => {
  try {
    const { month, year } = req.query;
    const rows = await query(
      `SELECT DISTINCT r.empId, COALESCE(u.fullname, r.empId) AS fullname
       FROM ot_records r
       LEFT JOIN users u ON r.empId = u.empId
       WHERE MONTH(r.date_work) = ? AND YEAR(r.date_work) = ?
         AND r.status != 'ยกเลิกโดย HR'
       ORDER BY r.empId ASC`,
      [month, year]
    );
    res.json(rows);
  } catch (err) {
    console.error("listEmployeesWithOT Error:", err);
    res.status(500).json({ message: err.message });
  }
};