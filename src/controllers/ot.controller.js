// ไฟล์: src/controllers/ot.controller.js
import Joi from "joi";
import { query } from "../config/db.js";
import { sendLineNotify } from "../services/line.service.js";
import { calculateOTHours } from "../services/ot.service.js";

const createSchema = Joi.object({
  date_work: Joi.date().required(),
  time_start: Joi.string().required(),
  time_end: Joi.string().required(),
  type: Joi.string().allow('', null).optional(),
  rate: Joi.number().min(1).required(),
  location: Joi.string().allow('', null).optional()
});

// [Phase 2.1.5] ค่า status ใหม่สำหรับ "HR ยกเลิกรายวัน"
// ใช้ค่านี้ค่าเดียวทั่วทั้งระบบ
const HR_CANCEL_STATUS = 'ยกเลิกโดย HR';

// [สรุปรายเดือน] HR ยกเลิกรายวันได้ "เฉพาะรายการที่ยังไม่ได้ส่งอนุมัติ" (ผู้ใช้เลือก 15 ธ.ค. 69)
//   = 'รอยืนยัน' + ชื่อเก่าที่ยังหมายถึง "ก่อนยืนยัน" (ชุดเดียวกับ CONFIRMABLE_STATUSES ใน approval.controller.js)
//   รายการที่ยืนยัน/อยู่ระหว่างอนุมัติ/อนุมัติแล้ว → ต้องให้ผู้อนุมัติตีกลับจนเป็น 'รอยืนยัน' ก่อน
//   (กันยอดเงินเปลี่ยนเองหลังหัวหน้า/การเงิน/ผอ. ดูไปแล้ว)
const CANCELLABLE_STATUSES = ['รอยืนยัน', 'รออนุมัติ', 'รอดำเนินการ', 'pending'];

// ============================================
// 1. ดูรายการ OT ของพนักงาน
// ============================================
export const listMyOT = async (req, res) => {
  try {
    const rows = await query(
      `SELECT 
          id, empId, date_work, time_start, time_end,
          type, hours, rate, total, location, status,
          'imported' AS source
        FROM ot_records
        WHERE empId = ?

        UNION ALL

        SELECT
          id, empId,
          ot_date        AS date_work,
          start_time     AS time_start,
          end_time       AS time_end,
          NULL AS type, NULL AS hours, NULL AS rate, NULL AS total,
          reason         AS location,
          status,
          'manual' AS source
        FROM ot_requests
        WHERE empId = ?

        ORDER BY date_work DESC`,
      [req.user.empId, req.user.empId]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ message: "ไม่สามารถดึงข้อมูลได้: " + err.message });
  }
};

// ============================================
// 2. บันทึก/นำเข้ารายการ OT ใหม่
// ============================================
export const createOT = async (req, res) => {
  try {
    console.log(`กำลังประมวลผล OT สำหรับพนักงาน: ${req.user.empId}`);

    // [Phase 2.1] Backend guard — เช็คสิทธิ์ทำ OT ก่อน insert
    const permCheck = await query(
      "SELECT can_do_ot FROM users WHERE id = ?",
      [req.user.id]
    );
    if (permCheck.length === 0) {
      return res.status(404).json({ message: "ไม่พบข้อมูลพนักงาน" });
    }
    if (permCheck[0].can_do_ot !== 1) {
      return res.status(403).json({
        message: "สิทธิ์ทำ OT ของคุณถูกปิดอยู่ กรุณาติดต่อฝ่ายบุคคล"
      });
    }

    const validatedData = await createSchema.validateAsync(req.body);

    const hours = calculateOTHours(
      validatedData.date_work,
      validatedData.time_start,
      validatedData.time_end,
      validatedData.type
    );

    const totalAmount = Number((hours * validatedData.rate).toFixed(2));
    const otDateType = validatedData.type || (new Date(validatedData.date_work).getDay() % 6 === 0 ? 'วันหยุด' : 'ปกติ');

    const result = await query(
      `INSERT INTO ot_requests 
        (user_id, empId, fullname, ot_date, start_time, end_time, reason, status) 
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        req.user.id,
        req.user.empId,
        req.user.fullname || 'ไม่ระบุชื่อ',
        validatedData.date_work,
        validatedData.time_start,
        validatedData.time_end,
        validatedData.location || ''
      ]
    );

    try {
      const displayDate = new Date(validatedData.date_work).toLocaleDateString('th-TH', {
        day: 'numeric', month: 'short', year: 'numeric'
      });
      const message = `\n📋 รายการ OT ใหม่\nผู้ขอ: ${req.user.fullname || req.user.empId}\nวันที่: ${displayDate}\nเวลา: ${validatedData.time_start}-${validatedData.time_end}\nจำนวน: ${hours} ชม.\nสถานะ: รอดำเนินการ`;
      await sendLineNotify(message);
    } catch (lineErr) {
      console.error("Line Notify Error:", lineErr.message);
    }

    const newRecord = await query("SELECT * FROM ot_requests WHERE id = ?", [result.insertId]);
    res.status(201).json(newRecord[0]);
  } catch (err) {
    console.error("บันทึก OT ล้มเหลว:", err);
    res.status(500).json({ message: err.message });
  }
};

// ============================================
// 3. กดยกเลิกรายการ OT (พนักงานเอง)
// ============================================
export const removeOT = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      "UPDATE ot_requests SET status = 'rejected' WHERE id = ? AND empId = ? AND status = 'pending'",
      [id, req.user.empId]
    );

    if (result.affectedRows === 0) {
      return res.status(400).json({ message: "ไม่สามารถยกเลิกรายการนี้ได้ หรือรายการถูกจัดการไปแล้ว" });
    }
    res.json({ message: "ยกเลิกรายการเรียบร้อยแล้ว" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ============================================
// 4. สรุปยอดรายเดือน
// ============================================
export const monthlySummary = async (req, res) => {
  try {
    const rows = await query(
      "SELECT COUNT(id) as total_requests FROM ot_requests WHERE empId = ? AND status = 'approved'",
      [req.user.empId]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ============================================
// 5. อัปเดตรายงานภาระงาน
// ============================================
export const updateDutyReport = async (req, res) => {
  try {
    const { id } = req.params;
    const { report_text, source } = req.body;

    let result;

    if (source === 'imported') {
      result = await query(
        "UPDATE ot_records SET location = ? WHERE id = ? AND empId = ?",
        [report_text, id, req.user.empId]
      );
    } else {
      result = await query(
        "UPDATE ot_requests SET reason = ? WHERE id = ? AND empId = ?",
        [report_text, id, req.user.empId]
      );
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "ไม่พบข้อมูล หรือคุณไม่มีสิทธิ์แก้ไขรายการนี้" });
    }
    res.status(200).json({ message: "บันทึกรายงานภาระงานสำเร็จ" });
  } catch (err) {
    console.error("Error updating duty report:", err);
    res.status(500).json({ message: err.message });
  }
};

// ============================================
// 6. ดึงข้อมูล OT ทั้งหมด (สำหรับ HR/หัวหน้า)
// ============================================
export const getAllOT = async (req, res) => {
  try {
    const rows = await query(`
      SELECT
        r.id, r.empId,
        u.fullname,
        r.date_work, r.time_start, r.time_end,
        r.type, r.hours, r.rate, r.total,
        r.location, r.status,
        r.approver_id, r.approved_at,
        a.fullname AS approver_name,
        'imported' AS source
      FROM ot_records r
      LEFT JOIN users u ON r.empId = u.empId
      LEFT JOIN users a ON r.approver_id = a.empId

      UNION ALL

      SELECT
        q.id, q.empId,
        q.fullname,
        q.ot_date     AS date_work,
        q.start_time  AS time_start,
        q.end_time    AS time_end,
        NULL AS type, NULL AS hours, NULL AS rate, NULL AS total,
        q.reason      AS location,
        q.status,
        q.approver_id,
        NULL          AS approved_at,
        a.fullname    AS approver_name,
        'manual'      AS source
      FROM ot_requests q
      LEFT JOIN users a ON q.approver_id = a.id

      ORDER BY date_work DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error("Error get all OT:", err);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// ============================================
// 7. อัปเดตสถานะ อนุมัติ / ไม่อนุมัติ
// ============================================
export const updateOTStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, source } = req.body;
    const approver_id = req.user.id;

    if (source === 'imported') {
      await query(
        `UPDATE ot_records 
          SET status = ?, approver_id = ?, approved_at = NOW(), is_manual_override = 1
          WHERE id = ?`,
        [status, approver_id, id]
      );
    } else {
      await query(
        "UPDATE ot_requests SET status = ?, approver_id = ?, updated_at = NOW() WHERE id = ?",
        [status, approver_id, id]
      );
    }

    res.json({ message: `อัปเดตสถานะเป็น ${status} สำเร็จ` });
  } catch (err) {
    console.error("Error update OT status:", err);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// ============================================
// 8. สรุปยอดเบิกจ่ายสำหรับฝ่ายการเงิน
// [Phase 2.1.5] เพิ่มเงื่อนไข exclude 'ยกเลิกโดย HR'
// ============================================
export const getFinanceSummary = async (req, res) => {
  try {
    const { month, year } = req.query;
    const targetMonth = month || new Date().getMonth() + 1;
    const targetYear = year || new Date().getFullYear();

    const rows = await query(`
      SELECT 
        r.empId,
        COALESCE(u.fullname, r.empId) AS fullname,
        COUNT(r.id)          AS total_days,
        SUM(r.hours)         AS total_hours,
        SUM(r.total)         AS total_amount
      FROM ot_records r
      LEFT JOIN users u ON r.empId = u.empId
      WHERE r.status = 'อนุมัติ'
        AND MONTH(r.date_work) = ?
        AND YEAR(r.date_work) = ?
      GROUP BY r.empId, u.fullname
      ORDER BY r.empId ASC
    `, [targetMonth, targetYear]);

    res.json(rows);
  } catch (err) {
    console.error("Error in getFinanceSummary:", err);
    res.status(500).json({ message: "เกิดข้อผิดพลาดในการดึงข้อมูลสรุปการเงิน" });
  }
};

// ════════════════════════════════════════════
// [Phase 2.1.5] HR Override รายวัน — 3 functions ใหม่
// ════════════════════════════════════════════

// 9. [Phase 2.1.5] ดึงรายการ OT ทั้งหมด (สำหรับหน้าจัดการรายวัน — HR/Admin)
//    - filter ตาม month/year (ตามที่ส่ง query มา หรือเดือนปัจจุบันถ้าไม่ส่ง)
//    - filter ตาม empId (ถ้าส่งมา)
//    - filter ตาม status (ถ้าส่งมา)
//    - default: ดูเดือนปัจจุบันทั้งหมด
export const listAllRecords = async (req, res) => {
  try {
    const { month, year, empId, status } = req.query;
    const targetMonth = month || new Date().getMonth() + 1;
    const targetYear = year || new Date().getFullYear();

    const params = [targetMonth, targetYear];
    let where = "WHERE MONTH(r.date_work) = ? AND YEAR(r.date_work) = ?";

    if (empId) {
      where += " AND r.empId = ?";
      params.push(empId);
    }
    if (status) {
      where += " AND r.status = ?";
      params.push(status);
    }

    // [สรุปรายเดือน] เพิ่ม 2 คอลัมน์ (หน้าเดิมที่เรียกเส้นนี้ไม่กระทบ):
    //   work_date   = วันที่แบบข้อความ 'YYYY-MM-DD' (กันวันที่เลื่อนตามโซนเวลาของเซิร์ฟเวอร์)
    //   has_account = 1 ถ้ารหัสพนักงานนี้มีบัญชีในระบบแล้ว (0 = ยังไม่มีบัญชี จึงยังกดยืนยันไม่ได้)
    const rows = await query(
      `SELECT
          r.id, r.empId,
          COALESCE(u.fullname, r.fullname) AS fullname,
          r.date_work,
          DATE_FORMAT(r.date_work, '%Y-%m-%d') AS work_date,
          r.time_start, r.time_end,
          r.type, r.hours, r.rate, r.total,
          r.location, r.status,
          r.approver_id, r.approved_at,
          a.fullname AS approver_name,
          (u.id IS NOT NULL) AS has_account
        FROM ot_records r
        LEFT JOIN users u ON r.empId = u.empId
        LEFT JOIN users a ON r.approver_id = a.id
        ${where}
        ORDER BY r.date_work DESC, r.empId ASC`,
      params
    );

    res.json(rows);
  } catch (err) {
    console.error("Error in listAllRecords:", err);
    res.status(500).json({ message: err.message });
  }
};

// [สรุปรายเดือน] รายการเดือนที่มีข้อมูล OT ในระบบ (ใหม่ไปเก่า)
//   GET /api/ot-records/months → [{ year, month, people, records, ot_days, total_hours, total_amount }]
//   ใช้ทำ dropdown เลือกเดือน + เปิดหน้ามาที่ "เดือนล่าสุดที่มีข้อมูล" (ไม่ต้องกดย้อนเดือนเอง)
//   ยอด OT/เงิน ไม่นับรายการที่ HR ยกเลิก
export const listRecordMonths = async (req, res) => {
  try {
    const rows = await query(
      `SELECT
          YEAR(date_work)  AS year,
          MONTH(date_work) AS month,
          COUNT(DISTINCT empId) AS people,
          COUNT(*)              AS records,
          SUM(CASE WHEN status <> ? AND hours > 0 THEN 1 ELSE 0 END)     AS ot_days,
          SUM(CASE WHEN status <> ? THEN hours ELSE 0 END)               AS total_hours,
          SUM(CASE WHEN status <> ? THEN total ELSE 0 END)               AS total_amount
        FROM ot_records
        WHERE date_work IS NOT NULL
        GROUP BY YEAR(date_work), MONTH(date_work)
        ORDER BY year DESC, month DESC`,
      [HR_CANCEL_STATUS, HR_CANCEL_STATUS, HR_CANCEL_STATUS]
    );
    res.json(rows);
  } catch (err) {
    console.error("Error in listRecordMonths:", err);
    res.status(500).json({ message: err.message });
  }
};

// 10. [Phase 2.1.5] HR กดยกเลิกรายการ OT รายวัน
//     - เปลี่ยน status เป็น 'ยกเลิกโดย HR'
//     - บันทึก approver_id = HR ที่กด เพื่อ audit
//     - is_manual_override = 1
export const cancelByHr = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body; // optional — เหตุผลที่ยกเลิก (เก็บใน location)

    // เช็คว่า record มีอยู่จริง
    const rows = await query(
      "SELECT id, status FROM ot_records WHERE id = ?",
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: "ไม่พบรายการ OT ที่ระบุ" });
    }

    if (rows[0].status === HR_CANCEL_STATUS) {
      return res.status(400).json({ message: "รายการนี้ถูกยกเลิกอยู่แล้ว" });
    }

    // [สรุปรายเดือน] ยกเลิกได้เฉพาะรายการที่ยังไม่ส่งอนุมัติ (เดิมยกเลิกได้ทุกสถานะ รวม 'อนุมัติ')
    if (!CANCELLABLE_STATUSES.includes(rows[0].status)) {
      return res.status(400).json({
        message: `ยกเลิกไม่ได้ — รายการนี้อยู่สถานะ "${rows[0].status}" (ส่งอนุมัติแล้ว) ` +
          `ต้องให้ผู้อนุมัติตีกลับจนเป็น "รอยืนยัน" ก่อน จึงจะยกเลิกได้`
      });
    }

    // [สรุปรายเดือน] ใส่เงื่อนไขสถานะใน UPDATE ด้วย กันกรณีมีคนกดยืนยัน/อนุมัติพร้อมกันพอดี
    const statusPh = CANCELLABLE_STATUSES.map(() => "?").join(",");

    // ถ้ามี reason ให้ append เข้าไปใน location (ภาระงาน) เพื่อเป็น log
    let result;
    if (reason && reason.trim()) {
      result = await query(
        `UPDATE ot_records
          SET status = ?, approver_id = ?, approved_at = NOW(),
              is_manual_override = 1,
              location = CONCAT(IFNULL(location, ''), ' [HR ยกเลิก: ', ?, ']')
          WHERE id = ? AND status IN (${statusPh})`,
        [HR_CANCEL_STATUS, req.user.id, reason.trim(), id, ...CANCELLABLE_STATUSES]
      );
    } else {
      result = await query(
        `UPDATE ot_records
          SET status = ?, approver_id = ?, approved_at = NOW(),
              is_manual_override = 1
          WHERE id = ? AND status IN (${statusPh})`,
        [HR_CANCEL_STATUS, req.user.id, id, ...CANCELLABLE_STATUSES]
      );
    }
    if (result.affectedRows === 0) {
      return res.status(409).json({ message: "สถานะของรายการเพิ่งเปลี่ยน กรุณากดรีเฟรชแล้วลองใหม่" });
    }

    res.json({
      message: "ยกเลิกรายการ OT เรียบร้อย (จะถูก skip ตอน import ซ้ำ)",
      status: HR_CANCEL_STATUS
    });
  } catch (err) {
    console.error("Error in cancelByHr:", err);
    res.status(500).json({ message: err.message });
  }
};

// 11. [Phase 2.1.5] HR กดคืนค่ารายการที่เคยยกเลิก
//     - เปลี่ยน status กลับเป็น 'รอยืนยัน' (ให้พนักงานยืนยันใหม่)
//     - clear approver_id, approved_at
export const restoreRecord = async (req, res) => {
  try {
    const { id } = req.params;

    const rows = await query(
      "SELECT id, status FROM ot_records WHERE id = ?",
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: "ไม่พบรายการ OT ที่ระบุ" });
    }
    if (rows[0].status !== HR_CANCEL_STATUS) {
      return res.status(400).json({
        message: "คืนค่าได้เฉพาะรายการที่ HR ยกเลิกเท่านั้น"
      });
    }

    await query(
      `UPDATE ot_records
        SET status = 'รอยืนยัน',
            approver_id = NULL,
            approved_at = NULL,
            is_manual_override = 0
        WHERE id = ?`,
      [id]
    );

    res.json({ message: "คืนค่ารายการเรียบร้อย" });
  } catch (err) {
    console.error("Error in restoreRecord:", err);
    res.status(500).json({ message: err.message });
  }
};