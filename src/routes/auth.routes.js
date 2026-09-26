import { Router } from "express";
import { 
  register, 
  login, 
  getMe, 
  forgotPassword, 
  resetPassword 
} from "../controllers/auth.controller.js";
import { auth } from "../middleware/auth.js"; // 👈 เปลี่ยนกลับมาดึง auth ครับ
// [rate-limit] กันเดารหัสผ่าน / กันขอลืมรหัสผ่านรัว ๆ (รายละเอียดกฎอยู่ในไฟล์นี้)
import { loginAccountLimiter, loginIpLimiter, forgotPasswordLimiter, registerLimiter } from "../middleware/rate-limit.js";

const router = Router();

// [ปิดสมัคร] ระบบใช้ข้อมูลบุคลากรจากมหาวิทยาลัย ไม่มีการสมัครสมาชิกเอง → ปิด API สมัครไว้ (ตอบ 403 ทุกครั้ง)
//   ถ้าวันหน้าต้องเปิดกลับ: ลบ registerClosed ออกจากบรรทัด router.post("/register", ...) ข้างล่าง
//   + คืน route /register ใน frontend App.jsx (มี comment [ปิดสมัคร] บอกไว้)
//   สร้างบัญชีทดสอบตอนนี้ → ใช้ SQL ใน phpMyAdmin (ดูไฟล์ Handoff หัวข้อ 5)
const registerClosed = (req, res) => {
  return res.status(403).json({
    message: "ระบบปิดการสมัครสมาชิก บัญชีผู้ใช้สร้างจากข้อมูลบุคลากรของมหาวิทยาลัย หากเข้าใช้งานไม่ได้กรุณาติดต่อฝ่ายบุคคล",
  });
};

router.post("/register", registerClosed, registerLimiter, register);   // [ปิดสมัคร] + [rate-limit]
// [rate-limit] เช็กรายบัญชีก่อน แล้วค่อยเช็กทั้งเครื่อง → ผ่านทั้ง 2 ด่านถึงจะเข้า login
router.post("/login", loginAccountLimiter, loginIpLimiter, login);

// 👈 เปลี่ยนตัวคั่นตรงกลางเป็น auth 
router.get("/me", auth, getMe);

router.post("/forgot-password", forgotPasswordLimiter, forgotPassword);   // [rate-limit]
router.post("/reset-password/:token", resetPassword);

export default router;