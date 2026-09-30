// ไฟล์: src/controllers/user.controller.js
import { query } from "../config/db.js";
import fs from "fs";   // [ลายเซ็น] ใช้ลบไฟล์ที่อัปขึ้นมาแล้วแต่ถูกปฏิเสธ
import path from "path";   // [โปรไฟล์]
import { PHOTO_DIR, photoFromSso } from "../services/profile-photo.service.js";   // [รูปจาก SSO]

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

// ════════════════════════════════════════════
// [โปรไฟล์] หน้าโปรไฟล์พนักงาน — ดูได้/แก้ได้เฉพาะ "ของตัวเอง" (ใช้ id จาก token เสมอ)
//   - ข้อมูลชื่อ/อีเมล/รหัสพนักงาน แก้จากหน้านี้ไม่ได้ (มาจากฝ่ายบุคคล / อนาคตมาจาก SSO ของมหาวิทยาลัย)
//   - รูปโปรไฟล์: อัป/ลบได้เอง (.png/.jpg ไม่เกิน 2 MB) เก็บที่ uploads/photos/ (ไม่เปิดให้ดูผ่านเว็บโดยตรง)
//     [รูปจาก SSO] ถ้า .env ตั้ง PROFILE_PHOTO_SOURCE=sso → รูปมาจาก SSO ของมหาวิทยาลัย ปิดการอัป/ลบเอง
//     (ตัวช่วยบันทึกรูปจาก SSO อยู่ที่ services/profile-photo.service.js)
//   - รูปลายเซ็น + รูปโปรไฟล์ ส่งผ่าน API ที่ต้อง login (เพราะปิด /uploads แล้ว)
//   ⚠️ ต้องรัน migrations/2569-09-30_add_users_photo.sql ก่อน ถึงจะอัปรูปโปรไฟล์ได้ (ส่วนอื่นใช้ได้เลย)
// ════════════════════════════════════════════
const SIGN_DIR = path.join(process.cwd(), "uploads", "signatures");
// path ใน DB → ไฟล์จริง (ใช้แค่ชื่อไฟล์ กันการอ้างไฟล์นอกโฟลเดอร์)
const fileIn = (dir, storedPath) => (storedPath ? path.join(dir, path.basename(storedPath)) : null);

// ใช้ SELECT * เพื่อให้หน้าโปรไฟล์ยังเปิดได้ แม้ยังไม่ได้รัน SQL เพิ่มคอลัมน์ prefix / photo_path
const findMe = async (id) => {
  const rows = await query("SELECT * FROM users WHERE id = ?", [id]);
  return rows.length ? rows[0] : null;
};

// GET /api/users/me — ข้อมูลโปรไฟล์ของตัวเอง (ไม่ส่งรหัสผ่าน / token รีเซ็ต)
export const getMyProfile = async (req, res) => {
  try {
    const u = await findMe(req.user.id);
    if (!u) return res.status(404).json({ message: "ไม่พบข้อมูลผู้ใช้ กรุณาออกจากระบบแล้วเข้าใหม่" });
    res.json({
      id: u.id,
      empId: u.empId,
      prefix: u.prefix ?? null,
      fullname: u.fullname,
      email: u.email,
      role: u.role,
      can_do_ot: Number(u.can_do_ot) === 1,
      has_signature: Boolean(u.signature_path),
      is_signature_locked: Number(u.is_signature_locked) === 1,
      has_photo: Boolean(u.photo_path),
      photo_supported: Object.prototype.hasOwnProperty.call(u, "photo_path"),   // false = ยังไม่ได้รัน SQL
      photo_source: photoFromSso() ? "sso" : "upload",   // [รูปจาก SSO] "sso" = หน้าเว็บซ่อนปุ่มอัป/ลบรูป
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ส่งไฟล์รูปของ "ตัวเอง" (ลายเซ็น / รูปโปรไฟล์)
const sendMyFile = (dir, column, notFoundMsg) => async (req, res) => {
  try {
    const u = await findMe(req.user.id);
    const file = u ? fileIn(dir, u[column]) : null;
    if (!file || !fs.existsSync(file)) return res.status(404).json({ message: notFoundMsg });
    res.set("Cache-Control", "private, no-store");
    res.sendFile(file);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
export const getMySignatureImage = sendMyFile(SIGN_DIR, "signature_path", "ยังไม่มีลายเซ็น");   // GET /api/users/me/signature
export const getMyPhoto = sendMyFile(PHOTO_DIR, "photo_path", "ยังไม่มีรูปโปรไฟล์");         // GET /api/users/me/photo

// [รูปจาก SSO] ด่านกั้นก่อนอัป/ลบรูปเอง — โหมด SSO ตอบ 403 ทันที (ยังไม่รับไฟล์ ไม่มีไฟล์ค้าง)
export const allowSelfPhotoEdit = (req, res, next) => {
  if (!photoFromSso()) return next();
  res.status(403).json({ message: "รูปโปรไฟล์ดึงมาจากระบบ SSO ของมหาวิทยาลัย เปลี่ยนหรือลบจากหน้านี้ไม่ได้" });
};

// POST /api/users/me/photo — อัป/เปลี่ยนรูปโปรไฟล์ (field "photo") → ลบรูปเก่าทิ้ง
export const uploadMyPhoto = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "กรุณาเลือกไฟล์รูป (.png หรือ .jpg)" });
  try {
    const u = await findMe(req.user.id);
    if (!u) {
      removeUploadedFile(req.file);
      return res.status(404).json({ message: "ไม่พบข้อมูลผู้ใช้ กรุณาออกจากระบบแล้วเข้าใหม่" });
    }
    if (!Object.prototype.hasOwnProperty.call(u, "photo_path")) {
      removeUploadedFile(req.file);
      return res.status(500).json({ message: "ระบบยังไม่พร้อมเก็บรูปโปรไฟล์ (ผู้ดูแลต้องรัน SQL เพิ่มช่อง photo_path ก่อน)" });
    }
    const oldFile = fileIn(PHOTO_DIR, u.photo_path);
    await query("UPDATE users SET photo_path = ? WHERE id = ?", [`/uploads/photos/${req.file.filename}`, req.user.id]);
    if (oldFile && fs.existsSync(oldFile)) fs.unlink(oldFile, () => {});
    res.json({ message: "เปลี่ยนรูปโปรไฟล์เรียบร้อย" });
  } catch (err) {
    removeUploadedFile(req.file);
    res.status(500).json({ message: err.message });
  }
};

// DELETE /api/users/me/photo — ลบรูปโปรไฟล์ (กลับไปใช้ไอคอน)
export const deleteMyPhoto = async (req, res) => {
  try {
    const u = await findMe(req.user.id);
    if (!u || !u.photo_path) return res.json({ message: "ไม่มีรูปโปรไฟล์ให้ลบ" });
    const oldFile = fileIn(PHOTO_DIR, u.photo_path);
    await query("UPDATE users SET photo_path = NULL WHERE id = ?", [req.user.id]);
    if (oldFile && fs.existsSync(oldFile)) fs.unlink(oldFile, () => {});
    res.json({ message: "ลบรูปโปรไฟล์แล้ว" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};