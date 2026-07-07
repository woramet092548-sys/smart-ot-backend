// ไฟล์: src/controllers/event.controller.js
// [Phase 2.4] กิจกรรมพิเศษ — HR เพิ่มวันที่พนักงานไปงานพิเศษ (ไม่คิด OT)

import { query } from "../config/db.js";

// 1. ดึงรายชื่อพนักงานที่เพิ่มกิจกรรมได้ (role=user)
export const listEventUsers = async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, empId, fullname, email
        FROM users
        WHERE role = 'user'
        ORDER BY empId ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error("Error listEventUsers:", err);
    res.status(500).json({ message: err.message });
  }
};

// 2. ดึงกิจกรรมพิเศษทั้งเดือน
export const listEvents = async (req, res) => {
  try {
    const { month, year } = req.query;
    const targetMonth = month || new Date().getMonth() + 1;
    const targetYear = year || new Date().getFullYear();

    const rows = await query(
      `SELECT
          e.id, e.empId,
          COALESCE(u.fullname, e.fullname) AS fullname,
          e.event_date, e.event_name,
          e.created_by, e.created_at,
          c.fullname AS created_by_name
        FROM special_events e
        LEFT JOIN users u ON e.empId = u.empId
        LEFT JOIN users c ON e.created_by = c.id
        WHERE MONTH(e.event_date) = ? AND YEAR(e.event_date) = ?
        ORDER BY e.event_date ASC, e.empId ASC`,
      [targetMonth, targetYear]
    );
    res.json(rows);
  } catch (err) {
    console.error("Error listEvents:", err);
    res.status(500).json({ message: err.message });
  }
};

// 3. เพิ่มกิจกรรมพิเศษ — หลายคน + ช่วงวันที่
//    body: { empIds: [], date_start, date_end, event_name }
export const createEvents = async (req, res) => {
  try {
    const { empIds, date_start, date_end, event_name } = req.body;

    if (!Array.isArray(empIds) || empIds.length === 0) {
      return res.status(400).json({ message: "กรุณาเลือกพนักงานอย่างน้อย 1 คน" });
    }
    if (!date_start) {
      return res.status(400).json({ message: "กรุณาระบุวันที่เริ่มต้น" });
    }
    if (!event_name || !event_name.trim()) {
      return res.status(400).json({ message: "กรุณาระบุชื่อกิจกรรม" });
    }

    const dStart = new Date(date_start);
    const dEnd = date_end ? new Date(date_end) : dStart;
    if (isNaN(dStart.getTime()) || isNaN(dEnd.getTime())) {
      return res.status(400).json({ message: "รูปแบบวันที่ไม่ถูกต้อง" });
    }
    if (dEnd < dStart) {
      return res.status(400).json({ message: "วันที่สิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น" });
    }

    // ดึง fullname
    const placeholders = empIds.map(() => '?').join(',');
    const userRows = await query(
      `SELECT empId, fullname FROM users WHERE empId IN (${placeholders})`,
      empIds
    );
    const nameMap = new Map();
    for (const u of userRows) nameMap.set(u.empId, u.fullname);

    const createdBy = req.user.id;
    const name = event_name.trim();

    let insertedCount = 0;
    let updatedCount = 0;

    for (let d = new Date(dStart); d <= dEnd; d.setDate(d.getDate() + 1)) {
      const y = d.getFullYear();
      const mo = (d.getMonth() + 1).toString().padStart(2, '0');
      const da = d.getDate().toString().padStart(2, '0');
      const dateStr = `${y}-${mo}-${da}`;

      for (const empId of empIds) {
        const fullname = nameMap.get(empId) || null;
        const result = await query(
          `INSERT INTO special_events
            (empId, fullname, event_date, event_name, created_by)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
            event_name = VALUES(event_name),
            created_by = VALUES(created_by)`,
          [empId, fullname, dateStr, name, createdBy]
        );
        if (result.affectedRows === 1) insertedCount++;
        else if (result.affectedRows === 2) updatedCount++;
      }
    }

    res.status(201).json({
      message: `เพิ่มกิจกรรมพิเศษสำเร็จ! เพิ่มใหม่ ${insertedCount} รายการ, อัปเดต ${updatedCount} รายการ`,
      inserted: insertedCount,
      updated: updatedCount,
    });
  } catch (err) {
    console.error("Error createEvents:", err);
    res.status(500).json({ message: err.message });
  }
};

// 4. ลบกิจกรรมพิเศษ
export const deleteEvent = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query("DELETE FROM special_events WHERE id = ?", [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "ไม่พบรายการที่ต้องการลบ" });
    }
    res.json({ message: "ลบกิจกรรมพิเศษเรียบร้อย" });
  } catch (err) {
    console.error("Error deleteEvent:", err);
    res.status(500).json({ message: err.message });
  }
};