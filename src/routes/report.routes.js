import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";   // [สิทธิ์ API]
import {
  generateOTReportPDF,
  generateOTReportExcel,
  generateDatetimeForm,    // [Phase 3]
  listEmployeesWithOT,     // [Phase 3]
  generatePaymentForm,     // [ฟอร์มราชการ] ใบขวาง
} from "../controllers/report.controller.js";

const router = Router();

router.get("/pdf", auth, generateOTReportPDF);
router.get("/excel", auth, generateOTReportExcel);

// [Phase 3] ใบลงเวลาปฏิบัติงาน (วางทับฟอร์มจริง)
router.get("/datetime-form", auth, generateDatetimeForm);
// [สิทธิ์ API] รายชื่อคนที่มี OT — ใช้เฉพาะ dropdown ของ HR/การเงิน/admin (เดิมใครก็เรียกดูได้)
router.get("/employees-with-ot", auth, allowRoles("hr", "finance", "admin"), listEmployeesWithOT);

// [ฟอร์มราชการ] ใบขวาง (หลักฐานการเบิกจ่าย) — empId=ALL ได้ทุกคนในไฟล์เดียว
router.get("/payment-form", auth, generatePaymentForm);

export default router;