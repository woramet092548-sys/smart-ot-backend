// ไฟล์: src/routes/ot-records.routes.js
// [Phase 2.1.5] Routes สำหรับ HR Override รายวัน
// ทุก endpoint ต้อง auth + role = HR/Admin

import express from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  listAllRecords,
  cancelByHr,
  restoreRecord,
} from "../controllers/ot.controller.js";

const router = express.Router();

// GET /api/ot-records?month=5&year=2026&empId=WER001&status=รออนุมัติ
router.get("/", auth, allowRoles("hr", "admin"), listAllRecords);

// PATCH /api/ot-records/:id/cancel-by-hr
// body: { reason: "เหตุผล" (optional) }
router.patch("/:id/cancel-by-hr", auth, allowRoles("hr", "admin"), cancelByHr);

// PATCH /api/ot-records/:id/restore
router.patch("/:id/restore", auth, allowRoles("hr", "admin"), restoreRecord);

export default router;