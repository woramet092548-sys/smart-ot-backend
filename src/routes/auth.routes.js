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
import { loginAccountLimiter, loginIpLimiter, forgotPasswordLimiter } from "../middleware/rate-limit.js";

const router = Router();

router.post("/register", register);
// [rate-limit] เช็กรายบัญชีก่อน แล้วค่อยเช็กทั้งเครื่อง → ผ่านทั้ง 2 ด่านถึงจะเข้า login
router.post("/login", loginAccountLimiter, loginIpLimiter, login);

// 👈 เปลี่ยนตัวคั่นตรงกลางเป็น auth 
router.get("/me", auth, getMe);

router.post("/forgot-password", forgotPasswordLimiter, forgotPassword);   // [rate-limit]
router.post("/reset-password/:token", resetPassword);

export default router;