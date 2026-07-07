// ไฟล์: src/routes/user.js
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  listUsers,
  updateUserRole,
  uploadSignature,
  resetSignatureLock,
  // [Phase 2.1] 2 ฟังก์ชันใหม่
  listForPermissions,
  updateCanDoOt,
} from "../controllers/user.controller.js";

const router = express.Router();

// --- ตั้งค่า Multer สำหรับอัปโหลดไฟล์ ---
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = "./uploads/signatures";
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    cb(null, `sign_${Date.now()}${path.extname(file.originalname)}`);
  }
});

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === "image/png") {
      cb(null, true);
    } else {
      cb(new Error("ระบบรองรับเฉพาะไฟล์รูปภาพนามสกุล .png เท่านั้นครับ"));
    }
  }
});

// --- Routes ---

// [Phase 2.1] ⚠️ ต้องประกาศ /permissions ก่อน /:id/role
// ไม่งั้น Express จะตีความ "permissions" ว่าเป็น :id แล้วยิงไปที่ updateUserRole
router.get("/permissions", auth, allowRoles("hr", "admin"), listForPermissions);
router.patch("/:id/can-do-ot", auth, allowRoles("hr", "admin"), updateCanDoOt);

// Routes เดิม (คงไว้)
router.get("/", auth, allowRoles("admin"), listUsers);
router.patch("/:id/role", auth, allowRoles("admin"), updateUserRole);
router.post("/upload-signature", auth, upload.single("signature"), uploadSignature);
router.put("/reset-signature/:id", auth, allowRoles("admin"), resetSignatureLock);

export default router;