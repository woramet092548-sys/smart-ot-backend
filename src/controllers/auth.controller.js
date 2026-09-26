import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query } from "../config/db.js";
import crypto from "crypto";
import nodemailer from "nodemailer";

// [login-msg] ข้อความเดียวเมื่อ login ไม่ผ่าน — ไม่บอกคนนอกว่า "บัญชีนี้มีอยู่จริง" หรือไม่
//   (เดิมแยก "ไม่พบชื่อผู้ใช้" กับ "รหัสผ่านไม่ถูกต้อง" → คนนอกลองพิมพ์รหัสพนักงานแล้วรู้ได้ว่าใครมีบัญชี)
//   ส่วน log ใน Terminal ยังแยกให้ดูเหมือนเดิม (เห็นเฉพาะคนดูแลเครื่อง)
const LOGIN_FAIL_MESSAGE = "รหัสพนักงาน/อีเมล หรือรหัสผ่านไม่ถูกต้อง";
// [login-msg] hash หลอก ใช้เทียบตอน "ไม่พบผู้ใช้" ให้ใช้เวลาตอบพอ ๆ กับตอนเจอผู้ใช้
//   (กันการจับเวลาตอบกลับเพื่อเดาว่าบัญชีมีจริงไหม)
const DUMMY_HASH = bcrypt.hashSync("smart-ot-dummy-password", 10);

// ✅ สมัครสมาชิก
export const register = async (req, res) => {
  try {
    const { empId, fullname, email, password } = req.body;

    const exist = await query("SELECT id FROM users WHERE empId=? OR email=?", [empId, email]);
    if (exist.length) return res.status(400).json({ message: "รหัสพนักงาน หรือ อีเมลนี้มีในระบบแล้ว" });

    const hash = await bcrypt.hash(password, 10);

    // [Phase 2.1] user ใหม่จะได้ can_do_ot = 1 อัตโนมัติ (DEFAULT ใน schema)
    await query(
      "INSERT INTO users (empId, fullname, email, password, role) VALUES (?,?,?,?,?)",
      [empId, fullname, email, hash, "user"]
    );

    res.json({ message: "User registered" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ✅ ล็อกอิน
export const login = async (req, res) => {
  try {
    console.log("-----------------------------------------");
    // [rate-limit] เลิก log req.body ทั้งก้อน — เดิมพิมพ์ "รหัสผ่านจริง" ออก Terminal ด้วย

    const rawLoginId = req.body.empId || req.body.email || req.body.username;
    const loginId = rawLoginId ? rawLoginId.trim() : null;
    const password = req.body.password;
    console.log("📥 ขอเข้าสู่ระบบ:", loginId);   // [rate-limit] log แค่ชื่อบัญชี ไม่ log รหัสผ่าน

    if (!loginId || !password) {
      return res.status(400).json({ message: "กรุณากรอกข้อมูลให้ครบถ้วน" });
    }

    const sql = `
      SELECT * FROM users
      WHERE LOWER(TRIM(empId)) = LOWER(?)
      OR LOWER(TRIM(email)) = LOWER(?)
    `;

    const users = await query(sql, [loginId, loginId]);

    let user = null;
    if (Array.isArray(users)) {
      if (Array.isArray(users[0])) {
        user = users[0][0];
      } else {
        user = users[0];
      }
    }

    if (!user) {
      console.log("❌ ไม่พบผู้ใช้ในระบบด้วยค่า:", loginId);
      await bcrypt.compare(password, DUMMY_HASH);   // [login-msg] ถ่วงเวลาให้เท่ากับกรณีมีผู้ใช้
      return res.status(400).json({ message: LOGIN_FAIL_MESSAGE });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      console.log("❌ รหัสผ่านไม่ถูกต้องสำหรับ:", loginId);
      return res.status(400).json({ message: LOGIN_FAIL_MESSAGE });   // [login-msg]
    }

    console.log("✅ Login สำเร็จ!");
    console.log("-----------------------------------------");

    // [Phase 2.1] เพิ่ม can_do_ot ใน JWT payload
    //   เพื่อให้ Frontend (AuthContext) decode แล้วใช้แสดง banner เตือนได้
    const token = jwt.sign(
      {
        id: user.id,
        empId: user.empId,
        fullname: user.fullname,
        role: user.role,
        can_do_ot: user.can_do_ot,   // ← จุดสำคัญ
      },
      process.env.JWT_SECRET,
      { expiresIn: "2h" }
    );

    res.json({
      token,
      user: {
        id: user.id,
        empId: user.empId,
        fullname: user.fullname,
        role: user.role,
        is_signature_locked: user.is_signature_locked,
        can_do_ot: user.can_do_ot,  // [Phase 2.1] ส่งกลับใน response ด้วย
      }
    });

  } catch (err) {
    console.error("❌ Login Error:", err);
    res.status(500).json({ message: "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์" });
  }
};

// ✅ ดึงข้อมูลผู้ใช้ปัจจุบัน
export const getMe = async (req, res) => {
  try {
    // [Phase 2.1] เพิ่ม can_do_ot ใน SELECT
    const users = await query(
      "SELECT id, empId, fullname, email, role, is_signature_locked, signature_path, can_do_ot FROM users WHERE id = ?",
      [req.user.id]
    );

    if (users.length === 0) return res.status(404).json({ message: "ไม่พบข้อมูลผู้ใช้" });

    res.json(users[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ✅ ขอลืมรหัสผ่าน (ส่งอีเมล)
export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    const users = await query("SELECT * FROM users WHERE email=?", [email]);
    if (!users.length) return res.status(404).json({ message: "User not found" });

    const user = users[0];
    const resetToken = crypto.randomBytes(32).toString("hex");
    const expireTime = Date.now() + 3600000;

    await query(
      "UPDATE users SET reset_token=?, reset_token_expire=? WHERE id=?",
      [resetToken, expireTime, user.id]
    );

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    // [deploy] ใช้ที่อยู่หน้าเว็บจาก CLIENT_ORIGIN ใน .env (เดิมเขียน localhost:3000 ซึ่งไม่ใช่พอร์ตหน้าเว็บจริง)
    //   ⚠️ หน้าเว็บยังไม่มีหน้า /reset-password — ระบบลืมรหัสผ่านยังใช้ไม่ได้จนกว่าจะทำหน้านี้ (ดู Handoff 13.2)
    const resetUrl = `${process.env.CLIENT_ORIGIN || "http://localhost:5173"}/reset-password/${resetToken}`;

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: email,
      subject: "Password Reset Request",
      html: `<p>คุณได้ทำการขอลืมรหัสผ่าน กรุณาคลิกลิงก์ด้านล่างเพื่อเปลี่ยนรหัสผ่านใหม่:</p> <a href="${resetUrl}">${resetUrl}</a>`
    };

    await transporter.sendMail(mailOptions);
    res.json({ message: "Reset link sent to email" });

  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ✅ ตั้งค่ารหัสผ่านใหม่ (Reset Password)
export const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    const users = await query(
      "SELECT id FROM users WHERE reset_token = ? AND reset_token_expire > ?",
      [token, Date.now()]
    );

    if (users.length === 0) {
      return res.status(400).json({ message: "Token ไม่ถูกต้องหรือหมดอายุแล้ว" });
    }

    const hash = await bcrypt.hash(password, 10);

    await query(
      "UPDATE users SET password = ?, reset_token = NULL, reset_token_expire = NULL WHERE id = ?",
      [hash, users[0].id]
    );

    res.json({ message: "เปลี่ยนรหัสผ่านเรียบร้อยแล้ว" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};