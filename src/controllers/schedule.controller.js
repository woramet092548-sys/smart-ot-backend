// ไฟล์: src/controllers/schedule.controller.js
// [Phase 2.2] จัดตาราง OT ล่วงหน้า (หัวหน้าฝ่าย/Admin)

import { query } from "../config/db.js";

// 1. ดึงรายชื่อพนักงานที่จัด OT ได้ (role=user + can_do_ot=1)
//    ใช้ตอนเปิด modal เลือกคน
export const listAssignableUsers = async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, empId, fullname, email
        FROM users
        WHERE role = 'user' AND can_do_ot = 1
        ORDER BY empId ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error("Error listAssignableUsers:", err);
    res.status(500).json({ message: err.message });
  }
};

// 2. ดึงตาราง OT ทั้งเดือน (filter month/year)
export const listSchedules = async (req, res) => {
  try {
    const { month, year } = req.query;
    const targetMonth = month || new Date().getMonth() + 1;
    const targetYear = year || new Date().getFullYear();

    const rows = await query(
      `SELECT
          s.id, s.empId,
          COALESCE(u.fullname, s.fullname) AS fullname,
          s.schedule_date, s.time_start, s.time_end, s.note,
          s.created_by, s.created_at,
          c.fullname AS created_by_name
        FROM ot_schedules s
        LEFT JOIN users u ON s.empId = u.empId
        LEFT JOIN users c ON s.created_by = c.id
        WHERE MONTH(s.schedule_date) = ? AND YEAR(s.schedule_date) = ?
        ORDER BY s.schedule_date ASC, s.empId ASC`,
      [targetMonth, targetYear]
    );
    res.json(rows);
  } catch (err) {
    console.error("Error listSchedules:", err);
    res.status(500).json({ message: err.message });
  }
};

// 3. จัด OT — รองรับหลายคน + ช่วงวันที่ (date_start ถึง date_end)
//    body: { empIds: ['WER001',...], date_start, date_end, time_start, time_end, note }
export const createSchedules = async (req, res) => {
  try {
    const { empIds, date_start, date_end, time_start, time_end, note } = req.body;

    // Validate เบื้องต้น
    if (!Array.isArray(empIds) || empIds.length === 0) {
      return res.status(400).json({ message: "กรุณาเลือกพนักงานอย่างน้อย 1 คน" });
    }
    if (!date_start) {
      return res.status(400).json({ message: "กรุณาระบุวันที่เริ่มต้น" });
    }

    const dStart = new Date(date_start);
    const dEnd = date_end ? new Date(date_end) : dStart;
    if (isNaN(dStart.getTime()) || isNaN(dEnd.getTime())) {
      return res.status(400).json({ message: "รูปแบบวันที่ไม่ถูกต้อง" });
    }
    if (dEnd < dStart) {
      return res.status(400).json({ message: "วันที่สิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น" });
    }

    // ดึง fullname ของ empIds ที่เลือกมาทีเดียว
    const placeholders = empIds.map(() => '?').join(',');
    const userRows = await query(
      `SELECT empId, fullname FROM users WHERE empId IN (${placeholders})`,
      empIds
    );
    const nameMap = new Map();
    for (const u of userRows) nameMap.set(u.empId, u.fullname);

    const createdBy = req.user.id;
    const ts = time_start || '17:00';
    const te = time_end || '20:00';
    const noteVal = note || null;

    let insertedCount = 0;
    let updatedCount = 0;

    // วนทุกวันในช่วง × ทุกคน
    for (let d = new Date(dStart); d <= dEnd; d.setDate(d.getDate() + 1)) {
      const y = d.getFullYear();
      const mo = (d.getMonth() + 1).toString().padStart(2, '0');
      const da = d.getDate().toString().padStart(2, '0');
      const dateStr = `${y}-${mo}-${da}`;

      for (const empId of empIds) {
        const fullname = nameMap.get(empId) || null;
        // ON DUPLICATE KEY UPDATE — จัดซ้ำวันเดิม = อัปเดตเวลา/หมายเหตุ
        const result = await query(
          `INSERT INTO ot_schedules
            (empId, fullname, schedule_date, time_start, time_end, note, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
            time_start = VALUES(time_start),
            time_end = VALUES(time_end),
            note = VALUES(note),
            created_by = VALUES(created_by)`,
          [empId, fullname, dateStr, ts, te, noteVal, createdBy]
        );
        if (result.affectedRows === 1) insertedCount++;
        else if (result.affectedRows === 2) updatedCount++;
      }
    }

    res.status(201).json({
      message: `จัดตาราง OT สำเร็จ! เพิ่มใหม่ ${insertedCount} รายการ, อัปเดต ${updatedCount} รายการ`,
      inserted: insertedCount,
      updated: updatedCount,
    });
  } catch (err) {
    console.error("Error createSchedules:", err);
    res.status(500).json({ message: err.message });
  }
};

// 4. ลบรายการจัด OT
export const deleteSchedule = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query("DELETE FROM ot_schedules WHERE id = ?", [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "ไม่พบรายการที่ต้องการลบ" });
    }
    res.json({ message: "ลบรายการจัด OT เรียบร้อย" });
  } catch (err) {
    console.error("Error deleteSchedule:", err);
    res.status(500).json({ message: err.message });
  }
};