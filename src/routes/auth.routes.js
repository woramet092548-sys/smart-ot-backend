import { Router } from "express";
import { 
  register, 
  login, 
  getMe, 
  forgotPassword, 
  resetPassword 
} from "../controllers/auth.controller.js";
import { auth } from "../middleware/auth.js"; // 👈 เปลี่ยนกลับมาดึง auth ครับ

const router = Router();

router.post("/register", register);
router.post("/login", login);

// 👈 เปลี่ยนตัวคั่นตรงกลางเป็น auth 
router.get("/me", auth, getMe);

router.post("/forgot-password", forgotPassword);
router.post("/reset-password/:token", resetPassword);

export default router;