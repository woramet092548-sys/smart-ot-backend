// ไฟล์: src/services/profile-photo.service.js
// ════════════════════════════════════════════
// [รูปจาก SSO] รูปโปรไฟล์พนักงาน — เตรียมไว้ให้ดึงรูปจากระบบ SSO ของมหาวิทยาลัย
//
//   สวิตช์ใน .env:  PROFILE_PHOTO_SOURCE
//     - เว้นว่าง (ค่าเริ่มต้น) = พนักงานอัปโหลดรูปเองในหน้าโปรไฟล์ (แบบเดิม)
//     - sso                   = รูปมาจาก SSO → หน้าโปรไฟล์ซ่อนปุ่มอัปโหลด/ลบ และ API อัป/ลบตอบ 403
//
//   ตัวช่วยสำหรับ IT: saveProfilePhotoFromSso(userId, source, { headers })
//     เรียกในโค้ด "login ผ่าน SSO" หลังหา/สร้าง user ในตาราง users ได้แล้ว
//     source รับได้ 3 แบบ (แล้วแต่ว่า SSO ของมหาวิทยาลัยให้รูปมาแบบไหน):
//       1) ลิงก์รูป        "https://…/photo.jpg"   (แนบ headers ได้ เช่น access token ของ SSO)
//       2) data URL        "data:image/jpeg;base64,…"
//       3) base64 ล้วน หรือ Buffer ของไฟล์รูป
//     ตัวอย่าง:
//       import { saveProfilePhotoFromSso } from "../services/profile-photo.service.js";
//       saveProfilePhotoFromSso(user.id, ssoUser.picture, { headers: { Authorization: `Bearer ${ssoAccessToken}` } });
//     - ไม่ต้องใส่ await ก็ได้ (login ไม่ต้องรอรูป) และฟังก์ชันนี้ "ไม่ throw" → รูปพังก็ login ได้ตามปกติ
//     - รูปเหมือนเดิม → ไม่เขียนไฟล์ซ้ำ / SSO ไม่ส่งรูปมา → คงรูปเดิมไว้
//     - ⚠️ source ต้องมาจาก "เซิร์ฟเวอร์ SSO" เท่านั้น ห้ามรับลิงก์ที่ผู้ใช้พิมพ์/ส่งมาเอง
//   เก็บไฟล์ที่ uploads/photos/ + users.photo_path เหมือนรูปที่อัปเอง → หน้าโปรไฟล์ใช้ต่อได้ทันที
//   (ต้องรัน migrations/2569-09-30_add_users_photo.sql ก่อน)
// ════════════════════════════════════════════
import fs from "fs";
import path from "path";
import { query } from "../config/db.js";

export const PHOTO_DIR = path.join(process.cwd(), "uploads", "photos");

const SSO_MAX_BYTES = 5 * 1024 * 1024;   // รูปจาก SSO ยอมให้ใหญ่กว่าที่อัปเอง (2 MB) เผื่อรูปจากฝ่ายบุคคลละเอียด
const DOWNLOAD_TIMEOUT_MS = 10 * 1000;    // ดาวน์โหลดรูปนานเกิน 10 วินาที → ยกเลิก

// true = รูปโปรไฟล์มาจาก SSO (ปิดการอัป/ลบรูปเอง)
export const photoFromSso = () =>
  String(process.env.PROFILE_PHOTO_SOURCE || "").trim().toLowerCase() === "sso";

// ดูชนิดไฟล์จาก "ไบต์แรกของไฟล์" (ไม่เชื่อชื่อไฟล์/นามสกุล) → ".png" / ".jpg" / null (ไม่ใช่รูปที่รองรับ)
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const detectImageExt = (buf) => {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return ".png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  return null;
};

// ข้อผิดพลาดที่รู้สาเหตุ (ใช้บอกเหตุผลกลับไป)
class PhotoError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

// ถอด base64 (เช็กขนาดก่อนถอด กันข้อความยาวผิดปกติ)
const decodeBase64 = (text) => {
  const clean = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(clean)) throw new PhotoError("not-image", "ข้อมูลรูปไม่ใช่ base64");
  if (Math.floor((clean.length * 3) / 4) > SSO_MAX_BYTES) throw new PhotoError("too-large", "รูปใหญ่เกินกำหนด");
  return Buffer.from(clean, "base64");   // Node ถอดได้ทั้ง base64 ปกติ และแบบ URL (-, _)
};

// ดาวน์โหลดรูปจากลิงก์ (อ่านทีละส่วน เกินขนาดก็หยุดทันที ไม่โหลดจนหมด)
const download = async (url, headers) => {
  let res;
  try {
    res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (err) {
    throw new PhotoError("download-failed", `ดาวน์โหลดรูปไม่ได้ (${err.name === "TimeoutError" ? "หมดเวลา" : err.message})`);
  }
  if (!res.ok) throw new PhotoError("download-failed", `ดาวน์โหลดรูปไม่ได้ (HTTP ${res.status})`);
  if (Number(res.headers.get("content-length")) > SSO_MAX_BYTES) throw new PhotoError("too-large", "รูปใหญ่เกินกำหนด");
  if (!res.body) return Buffer.alloc(0);

  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > SSO_MAX_BYTES) throw new PhotoError("too-large", "รูปใหญ่เกินกำหนด");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
};

// แปลงสิ่งที่ SSO ให้มา → Buffer ของไฟล์รูป (ไม่มีรูป → null)
const toBuffer = async (source, headers) => {
  if (source == null || source === "") return null;
  if (Buffer.isBuffer(source) || source instanceof Uint8Array) return Buffer.from(source);
  if (typeof source !== "string") throw new PhotoError("not-image", "รูปแบบข้อมูลรูปไม่รองรับ");

  const text = source.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return download(text, headers);                 // 1) ลิงก์รูป
  const dataUrl = text.match(/^data:image\/[a-z0-9.+-]+;base64,(.*)$/is);         // 2) data URL
  if (dataUrl) return decodeBase64(dataUrl[1]);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) throw new PhotoError("not-image", "รับเฉพาะลิงก์ http/https หรือ base64");
  return decodeBase64(text);                                                       // 3) base64 ล้วน
};

// ── บันทึกรูปจาก SSO ของ user คนหนึ่ง ──
//   คืนค่า { saved: true/false, reason } — reason: saved | unchanged | no-photo | not-image | too-large
//                                          | download-failed | no-user | no-column | error
export const saveProfilePhotoFromSso = async (userId, source, { headers } = {}) => {
  const tag = `🖼️ [รูปจาก SSO] user id ${userId}:`;
  try {
    const buf = await toBuffer(source, headers);
    if (!buf || buf.length === 0) return { saved: false, reason: "no-photo" };   // ไม่มีรูป → คงรูปเดิม
    if (buf.length > SSO_MAX_BYTES) throw new PhotoError("too-large", "รูปใหญ่เกินกำหนด");
    const ext = detectImageExt(buf);
    if (!ext) throw new PhotoError("not-image", "ไฟล์ไม่ใช่รูป .png หรือ .jpg");

    const rows = await query("SELECT * FROM users WHERE id = ?", [userId]);
    if (!rows.length) throw new PhotoError("no-user", "ไม่พบผู้ใช้");
    if (!Object.prototype.hasOwnProperty.call(rows[0], "photo_path")) {
      throw new PhotoError("no-column", "ยังไม่ได้รัน SQL เพิ่มช่อง photo_path");
    }

    // รูปเดิมเหมือนกันทุกไบต์ → ไม่ต้องเขียนใหม่ (login ทุกครั้งจะได้ไม่สร้างไฟล์ซ้ำ)
    const oldFile = rows[0].photo_path ? path.join(PHOTO_DIR, path.basename(rows[0].photo_path)) : null;
    if (oldFile && fs.existsSync(oldFile) && fs.readFileSync(oldFile).equals(buf)) {
      return { saved: false, reason: "unchanged" };
    }

    await fs.promises.mkdir(PHOTO_DIR, { recursive: true });
    const filename = `photo_${userId}_${Date.now()}${ext}`;
    const newFile = path.join(PHOTO_DIR, filename);
    await fs.promises.writeFile(newFile, buf);
    try {
      await query("UPDATE users SET photo_path = ? WHERE id = ?", [`/uploads/photos/${filename}`, userId]);
    } catch (err) {
      fs.unlink(newFile, () => {});   // บันทึก DB ไม่ได้ → ลบไฟล์ใหม่ทิ้ง ไม่ให้ค้าง
      throw err;
    }
    if (oldFile && fs.existsSync(oldFile)) fs.unlink(oldFile, () => {});
    console.log(`${tag} บันทึกรูปใหม่ → ${filename}`);
    return { saved: true, reason: "saved" };
  } catch (err) {
    const reason = err instanceof PhotoError ? err.reason : "error";
    console.warn(`${tag} ไม่ได้บันทึกรูป (${reason}) — ${err.message}`);
    return { saved: false, reason };
  }
};
