// ไฟล์: src/controllers/event.controller.js
// [Phase 2.4] กิจกรรมพิเศษ — HR เพิ่มวันที่พนักงานไปงานพิเศษ (ไม่คิด OT)
// [ปฏิทิน HR] 15 ธ.ค. 69 (ผู้ใช้เลือก):
//   - เพิ่มกิจกรรมให้คนที่มี OT วันนั้นนำเข้าไว้แล้ว → ยกเลิก OT วันนั้นอัตโนมัติ (เฉพาะ 'รอยืนยัน')
//     ใส่ป้าย " [HR ยกเลิก: กิจกรรมพิเศษ <ชื่องาน>]" ต่อท้ายช่องภาระงาน (location) ไว้รู้ว่ายกเลิกเพราะกิจกรรม
//   - ลบกิจกรรม → คืนค่า OT ที่ถูกยกเลิกเพราะกิจกรรมนั้นกลับเป็น 'รอยืนยัน' อัตโนมัติ
//   - รายชื่อพนักงานรวมรหัสที่ยังไม่มีบัญชี (มีแต่ใน ot_records จากไฟล์นำเข้า) ด้วย

import { query } from "../config/db.js";
import { HR_CANCEL_STATUS, PRE_CONFIRM_STATUSES, LOCKED_STATUSES } from "../config/ot-status.js";

const EVENT_MARK = "[HR ยกเลิก: กิจกรรมพิเศษ ";   // ป้ายใน location ของรายการที่ยกเลิกเพราะกิจกรรม

// 1. ดึงรายชื่อพนักงานที่เพิ่มกิจกรรมได้ (role=user)
//    [ปฏิทิน HR] + รหัสที่ยังไม่มีบัญชีแต่มีใน ot_records (เช่น รหัส 1–5 จากไฟล์อาจารย์) → has_account = 0
export const listEventUsers = async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, empId, fullname, email, 1 AS has_account
        FROM users
        WHERE role = 'user'
       UNION ALL
       SELECT NULL AS id, r.empId, MAX(r.fullname) AS fullname, NULL AS email, 0 AS has_account
        FROM ot_records r
        LEFT JOIN users u ON u.empId = r.empId
        WHERE u.id IS NULL AND r.empId IS NOT NULL AND r.empId <> ''
        GROUP BY r.empId`
    );
    rows.sort((a, b) => String(a.empId).localeCompare(String(b.empId), "th", { numeric: true }));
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
          DATE_FORMAT(e.event_date, '%Y-%m-%d') AS event_day,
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
    // [ปฏิทิน HR] รหัสที่ยังไม่มีบัญชี → เอาชื่อจากไฟล์ที่นำเข้า (ot_records)
    const missing = empIds.filter((e) => !nameMap.has(e));
    if (missing.length) {
      const otNames = await query(
        `SELECT empId, MAX(fullname) AS fullname FROM ot_records
          WHERE empId IN (${missing.map(() => '?').join(',')}) GROUP BY empId`,
        missing
      );
      for (const r of otNames) if (r.fullname) nameMap.set(r.empId, r.fullname);
    }

    const createdBy = req.user.id;
    const name = event_name.trim();

    let insertedCount = 0;
    let updatedCount = 0;
    let cancelledOt = 0;          // [ปฏิทิน HR] OT ที่ยกเลิกให้อัตโนมัติ
    const lockedOt = [];          // [ปฏิทิน HR] OT ที่ส่งอนุมัติแล้ว (ไม่แตะ แค่เตือน)
    const prePh = PRE_CONFIRM_STATUSES.map(() => '?').join(',');
    const lockPh = LOCKED_STATUSES.map(() => '?').join(',');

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

        // [ปฏิทิน HR] มี OT วันนั้นนำเข้าไว้แล้ว → ยกเลิกอัตโนมัติ (เฉพาะที่ยังไม่ส่งอนุมัติ)
        const cancel = await query(
          `UPDATE ot_records
              SET status = ?, approver_id = ?, approved_at = NOW(), is_manual_override = 1,
                  location = CONCAT(IFNULL(location, ''), ' ', ?, ?, ']')
            WHERE empId = ? AND date_work = ? AND status IN (${prePh})`,
          [HR_CANCEL_STATUS, createdBy, EVENT_MARK, name, empId, dateStr, ...PRE_CONFIRM_STATUSES]
        );
        cancelledOt += cancel.affectedRows || 0;
        const locked = await query(
          `SELECT empId, status FROM ot_records
            WHERE empId = ? AND date_work = ? AND status IN (${lockPh}) AND total > 0`,
          [empId, dateStr, ...LOCKED_STATUSES]
        );
        for (const l of locked) lockedOt.push({ empId: l.empId, date: dateStr, status: l.status });
      }
    }

    let message = `เพิ่มกิจกรรมพิเศษสำเร็จ! เพิ่มใหม่ ${insertedCount} รายการ, อัปเดต ${updatedCount} รายการ`;
    if (cancelledOt > 0) message += ` · ยกเลิก OT ที่นำเข้าไว้แล้ว ${cancelledOt} รายการ (ลบกิจกรรมแล้วจะคืนค่าให้)`;
    if (lockedOt.length > 0) {
      message += ` · ⚠️ ${lockedOt.length} รายการส่งอนุมัติแล้ว จึงไม่ได้ยกเลิก (` +
        [...new Set(lockedOt.map((l) => l.empId))].slice(0, 5).join(', ') + ') — ให้ผู้อนุมัติตีกลับก่อน';
    }
    res.status(201).json({
      message,
      inserted: insertedCount,
      updated: updatedCount,
      cancelledOt,
      lockedOt,
    });
  } catch (err) {
    console.error("Error createEvents:", err);
    res.status(500).json({ message: err.message });
  }
};

// 4. ลบกิจกรรมพิเศษ
//    [ปฏิทิน HR] + คืนค่า OT ที่ถูกยกเลิกเพราะกิจกรรมนี้ (คนเดียวกัน วันเดียวกัน) กลับเป็น 'รอยืนยัน'
export const deleteEvent = async (req, res) => {
  try {
    const { id } = req.params;
    const found = await query(
      `SELECT empId, DATE_FORMAT(event_date, '%Y-%m-%d') AS d, event_name FROM special_events WHERE id = ?`,
      [id]
    );
    const result = await query("DELETE FROM special_events WHERE id = ?", [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "ไม่พบรายการที่ต้องการลบ" });
    }
    let restored = 0;
    if (found.length) {
      const { empId, d, event_name } = found[0];
      const back = await query(
        `UPDATE ot_records
            SET status = 'รอยืนยัน', approver_id = NULL, approved_at = NULL, is_manual_override = 0,
                location = NULLIF(TRIM(REPLACE(IFNULL(location, ''), CONCAT(' ', ?, ?, ']'), '')), '')
          WHERE empId = ? AND date_work = ? AND status = ? AND location LIKE ?`,
        [EVENT_MARK, event_name, empId, d, HR_CANCEL_STATUS, `%${EVENT_MARK}%`]
      );
      restored = back.affectedRows || 0;
    }
    res.json({
      message: `ลบกิจกรรมพิเศษเรียบร้อย${restored ? ` · คืนค่า OT วันนั้น ${restored} รายการ (กลับเป็น "รอยืนยัน")` : ''}`,
      restoredOt: restored,
    });
  } catch (err) {
    console.error("Error deleteEvent:", err);
    res.status(500).json({ message: err.message });
  }
};