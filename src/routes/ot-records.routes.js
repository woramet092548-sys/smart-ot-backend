// ไฟล์: src/routes/ot-records.routes.js
// [Phase 2.1.5] Routes สำหรับ HR Override รายวัน
// [สรุปรายเดือน] หน้า "สรุป OT รายเดือน" ใช้เส้นในไฟล์นี้ด้วย
//   - ดูข้อมูล (GET)          = HR / การเงิน / ผอ.  (การเงินดูได้อย่างเดียว)
//   - ยกเลิก/คืนค่ารายวัน (PATCH) = HR / ผอ. เท่านั้น (เหมือนเดิม)

import express from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  listAllRecords,
  listRecordMonths,
  cancelByHr,
  restoreRecord,
} from "../controllers/ot.controller.js";

const router = express.Router();

// [สรุปรายเดือน] GET /api/ot-records/months → รายการเดือนที่มีข้อมูล OT (ใช้ทำ dropdown เลือกเดือน)
//   ประกาศก่อนเส้นอื่น กันชนกับเส้นที่มี /:id
router.get("/months", auth, allowRoles("hr", "finance", "admin"), listRecordMonths);

// GET /api/ot-records?month=5&year=2026&empId=WER001&status=รอยืนยัน
// [สรุปรายเดือน] เพิ่ม finance ให้ดูได้ (เดิม hr, admin)
router.get("/", auth, allowRoles("hr", "finance", "admin"), listAllRecords);

// PATCH /api/ot-records/:id/cancel-by-hr
// body: { reason: "เหตุผล" (optional) }
router.patch("/:id/cancel-by-hr", auth, allowRoles("hr", "admin"), cancelByHr);

// PATCH /api/ot-records/:id/restore
router.patch("/:id/restore", auth, allowRoles("hr", "admin"), restoreRecord);

export default router;
