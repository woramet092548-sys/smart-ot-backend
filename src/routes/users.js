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
  // [โปรไฟล์]
  getMyProfile,
  getMySignatureImage,
  getMyPhoto,
  uploadMyPhoto,
  deleteMyPhoto,
  allowSelfPhotoEdit,   // [รูปจาก SSO]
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

// [โปรไฟล์] อัปรูปโปรไฟล์ — .png / .jpg ไม่เกิน 2 MB, ตั้งชื่อไฟล์เอง (ไม่ใช้ชื่อจากเครื่องผู้ใช้)
const photoUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = "./uploads/photos";
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `photo_${req.user.id}_${Date.now()}${file.mimetype === "image/png" ? ".png" : ".jpg"}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    ["image/png", "image/jpeg"].includes(file.mimetype) ? cb(null, true) : cb(new Error("รองรับเฉพาะรูป .png หรือ .jpg")),
});
// ครอบ multer ให้ตอบ error เป็นข้อความภาษาไทยแบบ JSON (ไฟล์ใหญ่ / ผิดชนิด) แทนหน้า error ของ Express
const handlePhotoUpload = (req, res, next) =>
  photoUpload.single("photo")(req, res, (err) => {
    if (!err) return next();
    res.status(400).json({ message: err.code === "LIMIT_FILE_SIZE" ? "ไฟล์ใหญ่เกิน 2 MB" : err.message });
  });

// --- Routes ---

// [โปรไฟล์] ของตัวเองเท่านั้น (id จาก token) — ทุก role ใช้ได้
router.get("/me", auth, getMyProfile);
router.get("/me/signature", auth, getMySignatureImage);
router.get("/me/photo", auth, getMyPhoto);
// [รูปจาก SSO] allowSelfPhotoEdit: ถ้า .env ตั้ง PROFILE_PHOTO_SOURCE=sso → อัป/ลบเองไม่ได้ (403)
router.post("/me/photo", auth, allowSelfPhotoEdit, handlePhotoUpload, uploadMyPhoto);
router.delete("/me/photo", auth, allowSelfPhotoEdit, deleteMyPhoto);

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