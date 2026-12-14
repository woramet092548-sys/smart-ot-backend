// ไฟล์: src/controllers/approval.controller.js
// [Phase E] Flow อนุมัติ 4 ขั้น: User ยืนยัน → หัวหน้าฝ่าย → การเงิน → ผอ.
//   - อนุมัติทั้งเดือน/รายคน ทีเดียว (batch ตาม empId + month + year)
//   - Reject = ย้อนทีละขั้น (บังคับใส่เหตุผล)
//   - บันทึกทุก action ลงตาราง ot_approval_logs (audit)
//   - มาตรฐาน approver_id = users.id (INT)  ← เลือกตามโค้ดล่าสุดในระบบ

import { query, pool } from "../config/db.js";
import { sendLineNotify } from "../services/line.service.js";

// ─────────────────────────────────────────────
// [Phase E] ค่าคงที่สถานะใน flow (เก็บใน ot_records.status)
// ─────────────────────────────────────────────
const FLOW = {
  CONFIRM:    "รอยืนยัน",    // หลัง import — รอ user ยืนยันว่าทำจริง
  SUPERVISOR: "รอหัวหน้า",   // user ยืนยันแล้ว — รอหัวหน้าฝ่าย
  FINANCE:    "รอการเงิน",   // หัวหน้าอนุมัติแล้ว — รอฝ่ายการเงิน
  ADMIN:      "รอผอ.",       // การเงินอนุมัติแล้ว — รอผู้อำนวยการ
  APPROVED:   "อนุมัติ",     // ผอ.อนุมัติแล้ว — จบ flow
  HR_CANCEL:  "ยกเลิกโดย HR",
};

// สถานะ "ก่อนยืนยัน" — รองรับค่าเก่าที่อาจตกค้างใน DB (รออนุมัติ/รอดำเนินการ/pending)
// เผื่อ upload.routes.js ยัง insert 'รออนุมัติ' อยู่ → user ยังยืนยันได้ ไม่ค้าง
const CONFIRMABLE_STATUSES = [FLOW.CONFIRM, "รออนุมัติ", "รอดำเนินการ", "pending"];

// แต่ละ role อนุมัติ "จาก" สถานะไหน → ผ่านไป (approve) / ย้อนกลับ (reject)
// reject ย้อนทีละขั้น: หัวหน้า→user / การเงิน→หัวหน้า / ผอ.→การเงิน
const STAGE_BY_ROLE = {
  supervisor: { from: FLOW.SUPERVISOR, approveTo: FLOW.FINANCE,  rejectTo: FLOW.CONFIRM,    label: "หัวหน้าฝ่าย" },
  finance:    { from: FLOW.FINANCE,    approveTo: FLOW.ADMIN,    rejectTo: FLOW.SUPERVISOR, label: "ฝ่ายการเงิน" },
  admin:      { from: FLOW.ADMIN,      approveTo: FLOW.APPROVED, rejectTo: FLOW.FINANCE,    label: "ผู้อำนวยการ" },
};

// ═════════════════════════════════════════════
// [Phase E] 1) User ยืนยัน OT ทั้งเดือนของตัวเอง
//   POST /api/approvals/confirm   body: { month, year }
//   'รอยืนยัน' (หรือค่าเก่า) → 'รอหัวหน้า'
// ═════════════════════════════════════════════
export const confirmMonth = async (req, res) => {
  const { month, year } = req.body;
  if (!month || !year) {
    return res.status(400).json({ message: "กรุณาระบุ month และ year" });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // ดึง record ของตัวเอง เดือน/ปีนั้น ที่ยังอยู่สถานะ "ก่อนยืนยัน"
    // [ยังไม่มีบัญชี] FIX: รวมรายการที่ import ไว้ "ก่อนพนักงานมีบัญชี" ด้วย
    //   ตอน import ถ้ารหัสนั้นยังไม่มีบัญชี (บัญชีมาจาก SSO) → user_id = NULL
    //   เดิมหาด้วย user_id อย่างเดียว → พอพนักงานได้บัญชีแล้ว เห็นรายการ (หน้าโอทีของฉันหาด้วยรหัสพนักงาน)
    //   แต่กดยืนยันไม่ได้ ขึ้น "ไม่มีรายการ OT ที่รอยืนยัน" → ตอนนี้นับรายการที่ user_id ว่าง + รหัสพนักงานตรงกันด้วย
    const ph = CONFIRMABLE_STATUSES.map(() => "?").join(",");
    const [records] = await conn.query(
      `SELECT id, status FROM ot_records
        WHERE (user_id = ? OR (user_id IS NULL AND empId = ?))
          AND MONTH(date_work) = ? AND YEAR(date_work) = ?
          AND status IN (${ph})`,
      [req.user.id, req.user.empId ?? "", month, year, ...CONFIRMABLE_STATUSES]
    );

    if (records.length === 0) {
      await conn.rollback();
      return res.status(400).json({ message: "ไม่มีรายการ OT ที่รอยืนยันในเดือนนี้" });
    }

    const ids = records.map((r) => r.id);

    // อัปเดตสถานะทั้งก้อน → 'รอหัวหน้า' (confirm ทำโดย user เอง ไม่ใช่ approver จึงไม่ตั้ง approver_id)
    // [ยังไม่มีบัญชี] ผูกเจ้าของรายการ (user_id) ไปพร้อมกัน — รายการที่ import ไว้ก่อนมีบัญชีจะได้มีเจ้าของ
    await conn.query(
      `UPDATE ot_records
          SET status = ?, user_id = ?, approver_id = NULL, approved_at = NULL
        WHERE id IN (${ids.map(() => "?").join(",")})`,
      [FLOW.SUPERVISOR, req.user.id, ...ids]
    );

    // log ทีละ record (action = confirm) — bulk insert
    const logValues = records.map((r) => [
      r.id, req.user.id, req.user.role, "confirm", r.status, FLOW.SUPERVISOR, null,
    ]);
    await conn.query(
      `INSERT INTO ot_approval_logs
        (ot_record_id, actor_id, actor_role, action, from_status, to_status, reason)
       VALUES ?`,
      [logValues]
    );

    await conn.commit();
    res.json({
      message: `ยืนยันส่งอนุมัติเรียบร้อย (${ids.length} รายการ)`,
      count: ids.length,
      to_status: FLOW.SUPERVISOR,
    });
  } catch (err) {
    await conn.rollback();
    console.error("confirmMonth error:", err);
    res.status(500).json({ message: err.message });
  } finally {
    conn.release();
  }
};

// ═════════════════════════════════════════════
// [Phase E] 2) คิวรออนุมัติของ role ปัจจุบัน (group รายคน/เดือน)
//   GET /api/approvals/queue?month=&year=
//   role ไหนเรียก ก็เห็นเฉพาะ record ที่อยู่ "ขั้นของตัวเอง"
// ═════════════════════════════════════════════
export const listQueue = async (req, res) => {
  try {
    const stage = STAGE_BY_ROLE[req.user.role];
    if (!stage) {
      return res.status(403).json({ message: "role นี้ไม่มีสิทธิ์อนุมัติ" });
    }

    const { month, year } = req.query;
    const params = [stage.from];
    let extra = "";
    if (month) { extra += " AND MONTH(r.date_work) = ?"; params.push(month); }
    if (year)  { extra += " AND YEAR(r.date_work) = ?";  params.push(year); }

    const rows = await query(
      `SELECT
          r.empId,
          COALESCE(u.fullname, r.fullname) AS fullname,
          YEAR(r.date_work)  AS year,
          MONTH(r.date_work) AS month,
          COUNT(*)          AS total_days,
          SUM(r.hours)      AS total_hours,
          SUM(r.total)      AS total_amount,
          MIN(r.date_work)  AS first_date,
          MAX(r.date_work)  AS last_date
        FROM ot_records r
        LEFT JOIN users u ON r.empId = u.empId
        WHERE r.status = ? ${extra}
        GROUP BY r.empId, fullname, year, month
        ORDER BY year DESC, month DESC, r.empId ASC`,
      params
    );

    res.json({ stage: stage.label, status: stage.from, items: rows });
  } catch (err) {
    console.error("listQueue error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ═════════════════════════════════════════════
// [Phase E] 3) รายละเอียดรายวันของพนักงาน 1 คน ในเดือนนั้น (ดูก่อนกดอนุมัติ)
//   GET /api/approvals/detail?empId=&month=&year=
// ═════════════════════════════════════════════
export const listDetail = async (req, res) => {
  try {
    const { empId, month, year } = req.query;
    if (!empId || !month || !year) {
      return res.status(400).json({ message: "กรุณาระบุ empId, month, year" });
    }

    const rows = await query(
      `SELECT id, empId, date_work, time_start, time_end,
              type, hours, rate, total, location, status
         FROM ot_records
        WHERE empId = ? AND MONTH(date_work) = ? AND YEAR(date_work) = ?
        ORDER BY date_work ASC`,
      [empId, month, year]
    );

    res.json(rows);
  } catch (err) {
    console.error("listDetail error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ═════════════════════════════════════════════
// [Phase E] 4) อนุมัติ / ตีกลับ ทั้งเดือนของพนักงาน 1 คน
//   POST /api/approvals/decide
//   body: { empId, month, year, action: 'approve'|'reject', reason }
//   - reject บังคับใส่ reason
//   - แตะเฉพาะ record ที่อยู่ "ขั้นของ role นี้" (กันข้ามขั้น/กดซ้ำ)
// ═════════════════════════════════════════════
export const decide = async (req, res) => {
  const { empId, month, year, action, reason } = req.body;

  const stage = STAGE_BY_ROLE[req.user.role];
  if (!stage) return res.status(403).json({ message: "role นี้ไม่มีสิทธิ์อนุมัติ" });

  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ message: "action ต้องเป็น approve หรือ reject" });
  }
  if (!empId || !month || !year) {
    return res.status(400).json({ message: "กรุณาระบุ empId, month, year" });
  }
  // [Phase E] บังคับใส่เหตุผลตอนตีกลับ (ตาม Q3)
  if (action === "reject" && (!reason || !reason.trim())) {
    return res.status(400).json({ message: "การตีกลับต้องระบุเหตุผล" });
  }

  const toStatus = action === "approve" ? stage.approveTo : stage.rejectTo;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // ล็อกแถวที่อยู่ขั้นของ role นี้ (FOR UPDATE กันกดพร้อมกัน/กดซ้ำ)
    const [records] = await conn.query(
      `SELECT id, status FROM ot_records
        WHERE empId = ? AND MONTH(date_work) = ? AND YEAR(date_work) = ?
          AND status = ?
        FOR UPDATE`,
      [empId, month, year, stage.from]
    );

    if (records.length === 0) {
      await conn.rollback();
      return res.status(400).json({ message: `ไม่มีรายการของ ${empId} ในขั้น "${stage.from}"` });
    }

    const ids = records.map((r) => r.id);

    // อัปเดตสถานะทั้งก้อน + บันทึกคนที่ตัดสิน (approver_id = users.id)
    await conn.query(
      `UPDATE ot_records
          SET status = ?, approver_id = ?, approved_at = NOW()
        WHERE id IN (${ids.map(() => "?").join(",")})`,
      [toStatus, req.user.id, ...ids]
    );

    // log ทุก record (bulk)
    const cleanReason = reason ? reason.trim() : null;
    const logValues = records.map((r) => [
      r.id, req.user.id, req.user.role, action, stage.from, toStatus, cleanReason,
    ]);
    await conn.query(
      `INSERT INTO ot_approval_logs
        (ot_record_id, actor_id, actor_role, action, from_status, to_status, reason)
       VALUES ?`,
      [logValues]
    );

    await conn.commit();

    // แจ้งเตือน LINE (ไม่ critical — ถ้าพังไม่ rollback)
    try {
      const verb = action === "approve" ? "อนุมัติ" : "ตีกลับ";
      const icon = action === "approve" ? "✅" : "↩️";
      let msg = `\n${icon} ${stage.label}${verb} OT\nพนักงาน: ${empId}\nเดือน: ${month}/${year}\nจำนวน: ${ids.length} รายการ\nสถานะใหม่: ${toStatus}`;
      if (action === "reject") msg += `\nเหตุผล: ${cleanReason}`;
      await sendLineNotify(msg);
    } catch (lineErr) {
      console.error("Line Notify Error:", lineErr.message);
    }

    res.json({
      message: `${action === "approve" ? "อนุมัติ" : "ตีกลับ"}เรียบร้อย (${ids.length} รายการ)`,
      count: ids.length,
      from_status: stage.from,
      to_status: toStatus,
    });
  } catch (err) {
    await conn.rollback();
    console.error("decide error:", err);
    res.status(500).json({ message: err.message });
  } finally {
    conn.release();
  }
};

// ═════════════════════════════════════════════
// [Phase E] 5) ประวัติการอนุมัติของ record (audit trail)
//   GET /api/approvals/logs/:recordId
// ═════════════════════════════════════════════
export const listLogs = async (req, res) => {
  try {
    const { recordId } = req.params;
    const rows = await query(
      `SELECT l.id, l.ot_record_id, l.actor_id, l.actor_role,
              l.action, l.from_status, l.to_status, l.reason, l.created_at,
              u.fullname AS actor_name
         FROM ot_approval_logs l
         LEFT JOIN users u ON l.actor_id = u.id
        WHERE l.ot_record_id = ?
        ORDER BY l.created_at ASC`,
      [recordId]
    );
    res.json(rows);
  } catch (err) {
    console.error("listLogs error:", err);
    res.status(500).json({ message: err.message });
  }
};