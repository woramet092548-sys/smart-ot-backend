// ไฟล์: src/controllers/user.controller.js
import { query } from "../config/db.js";
import fs from "fs";   // [ลายเซ็น] ใช้ลบไฟล์ที่อัปขึ้นมาแล้วแต่ถูกปฏิเสธ

// ดึงรายชื่อ User ทั้งหมด (เฉพาะ Admin)
export const listUsers = async (req, res) => {
  try {
    // [Phase 2.1] เพิ่ม can_do_ot ใน SELECT
    const rows = await query(
      "SELECT id, empId, fullname, email, role, can_do_ot FROM users ORDER BY id ASC"
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// [Phase 2.1] ดึงรายชื่อพนักงานสำหรับหน้า "จัดการสิทธิ์ทำ OT" (HR + Admin)
//   - เฉพาะ role = 'user' (HR/Finance/Supervisor/Admin ไม่ต้องเปิดสิทธิ์ทำ OT)
export const listForPermissions = async (req, res) => {
  try {
    const rows = await query(
      `SELECT id, empId, fullname, email, role, can_do_ot
         FROM users
        WHERE role = 'user'
        ORDER BY empId ASC`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// [Phase 2.1] เปิด/ปิดสิทธิ์ทำ OT ของพนักงานคนใดคนหนึ่ง (HR + Admin)
export const updateCanDoOt = async (req, res) => {
  const { id } = req.params;
  const { can_do_ot } = req.body;

  // Validate: รับเฉพาะ 0/1 หรือ true/false
  if (can_do_ot !== 0 && can_do_ot !== 1 && can_do_ot !== true && can_do_ot !== false) {
    return res.status(400).json({ message: "can_do_ot ต้องเป็น 0 หรือ 1" });
  }
  const value = can_do_ot ? 1 : 0;

  try {
    await query("UPDATE users SET can_do_ot=? WHERE id=?", [value, id]);
    res.json({
      message: value === 1 ? "เปิดสิทธิ์ทำ OT เรียบร้อย" : "ปิดสิทธิ์ทำ OT เรียบร้อย",
      can_do_ot: value
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// แก้ไข Role (เฉพาะ Admin)
export const updateUserRole = async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;

  const validRoles = ["user", "supervisor", "hr", "finance", "admin"];
  if (!validRoles.includes(role)) {
    return res.status(400).json({ message: "Invalid role" });
  }

  try {
    await query("UPDATE users SET role=? WHERE id=?", [role, id]);
    res.json({ message: "Role updated successfully", newRole: role });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// อัปโหลดลายเซ็น (พนักงาน)
// [ลายเซ็น] อัปได้เฉพาะ "ของตัวเอง" — ใช้ id จาก token (req.user.id) ที่ผ่าน middleware auth แล้วเท่านั้น
//   เดิมใช้ req.body.userId ที่หน้าเว็บส่งมา → คนที่ login แล้วแก้ค่า userId เอง อัปลายเซ็นให้บัญชีคนอื่นได้
//   (ลายเซ็นถูกวางลงใบลงเวลาราชการอัตโนมัติ จึงอันตราย)
//   หน้าเว็บยังส่ง userId มาเหมือนเดิมได้ ไม่พัง แต่ backend ไม่ใช้ค่านั้นแล้ว
//   + ถ้าถูกปฏิเสธ (ล็อกแล้ว / ไม่พบผู้ใช้ / error) → ลบไฟล์ที่ multer เพิ่งบันทึกทิ้ง ไม่ให้ค้างในโฟลเดอร์
const removeUploadedFile = (file) => {
  if (file?.path) fs.unlink(file.path, () => {});   // ลบไม่สำเร็จก็ไม่เป็นไร (ไม่ให้กระทบคำตอบ)
};

export const uploadSignature = async (req, res) => {
  const userId = req.user?.id;   // [ลายเซ็น] มาจาก token เท่านั้น

  if (!userId) {
    removeUploadedFile(req.file);
    return res.status(401).json({ message: "ไม่พบข้อมูลยืนยันตัวตน กรุณาตรวจสอบการเข้าสู่ระบบอีกครั้ง" });
  }

  if (!req.file) {
    return res.status(400).json({ message: "กรุณาแนบไฟล์รูปภาพลายเซ็น" });
  }

  try {
    const users = await query("SELECT is_signature_locked FROM users WHERE id = ?", [userId]);
    const userData = Array.isArray(users) && Array.isArray(users[0]) ? users[0] : users;

    if (userData.length === 0) {
      removeUploadedFile(req.file);
      return res.status(404).json({ message: "ไม่พบผู้ใช้งานในระบบ กรุณาออกจากระบบแล้วเข้าใหม่" });
    }

    if (Number(userData[0].is_signature_locked) === 1) {
      removeUploadedFile(req.file);
      return res.status(403).json({ message: "คุณอัปโหลดลายเซ็นไปแล้ว หากต้องการเปลี่ยนกรุณาติดต่อ Admin" });
    }

    const filePath = `/uploads/signatures/${req.file.filename}`;

    await query(
      "UPDATE users SET signature_path = ?, is_signature_locked = 1 WHERE id = ?",
      [filePath, userId]
    );

    console.log(`✍️ อัปโหลดลายเซ็น: ${req.user.empId || ""} (id ${userId}) → ${filePath}`);
    res.json({ message: "อัปโหลดลายเซ็นสำเร็จ", signature_path: filePath });
  } catch (err) {
    console.error("Error in uploadSignature:", err);
    removeUploadedFile(req.file);
    res.status(500).json({ message: err.message || "เกิดข้อผิดพลาดในระบบฐานข้อมูล" });
  }
};

// ปลดล็อคลายเซ็น (เฉพาะ Admin)
export const resetSignatureLock = async (req, res) => {
  const { id } = req.params;
  try {
    await query("UPDATE users SET is_signature_locked = 0, signature_path = NULL WHERE id = ?", [id]);
    res.json({ message: "รีเซ็ตลายเซ็นเรียบร้อยแล้ว พนักงานสามารถอัปโหลดใหม่ได้" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};