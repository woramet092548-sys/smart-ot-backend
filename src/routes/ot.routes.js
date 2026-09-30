// ไฟล์: src/routes/ot.routes.js
import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";   // [สิทธิ์ API]
import {
    listMyOT,
    removeOT,
    monthlySummary,
    updateDutyReport,
    getAllOT,
    updateOTStatus,
    getFinanceSummary
} from "../controllers/ot.controller.js";

const router = Router();

// --- เส้นทางสำหรับพนักงานทั่วไป ---
router.get("/my", auth, listMyOT);
// [ปิด API เก่า] คำขอ OT แบบกรอกเอง (ระบบเก่า — หน้า ClaimOT ถูกลบไปแล้ว หน้าเว็บไม่ได้เรียกเส้นนี้)
//   เดิมยังเปิดอยู่: พนักงานยิงเองได้ → สร้างรายการ manual ปลอม + ส่ง LINE เข้าบัญชีกลางรัว ๆ ได้
//   ตอนนี้ตอบ 410 (เลิกใช้แล้ว) — OT ทั้งหมดมาจากการนำเข้าไฟล์สแกนนิ้วเท่านั้น
//   โค้ดเดิม (createOT) ยังอยู่ใน ot.controller.js ถ้าวันหน้าต้องเปิดกลับ
router.post("/", auth, (req, res) =>
  res.status(410).json({ message: "ระบบไม่รับคำขอ OT แบบกรอกเองแล้ว OT มาจากการนำเข้าไฟล์เวลาเข้า-ออกเท่านั้น" })
);
router.delete("/:id", auth, removeOT);
router.get("/summary", auth, monthlySummary);
router.put("/:id/report", auth, updateDutyReport);

// --- เส้นทางสำหรับ HR / หัวหน้างาน (หน้าการอนุมัติ) ---
// [สิทธิ์ API] เดิม 3 เส้นนี้มีแค่ auth (login แล้วใครก็เรียกได้) → ทดสอบแล้วพนักงานธรรมดา
//   "อนุมัติ" OT ของตัวเองข้ามขั้นตอนได้ + เปลี่ยนสถานะ OT ของคนอื่นได้ + ดูสรุปการเงินของทุกคนได้
//   → จำกัด role ให้ตรงกับหน้าเว็บ (หน้าเว็บไม่ได้เรียก /all และ /:id/status แล้ว — อนุมัติจริงใช้ /api/approvals)
router.get("/all", auth, allowRoles("supervisor", "hr", "finance", "admin"), getAllOT);
router.put("/:id/status", auth, allowRoles("admin"), updateOTStatus);   // ทางลัดเก่า เหลือไว้ให้ ผอ. เท่านั้น
router.get("/finance-summary", auth, allowRoles("finance", "supervisor", "admin"), getFinanceSummary);   // = สิทธิ์หน้า /finance

export default router;