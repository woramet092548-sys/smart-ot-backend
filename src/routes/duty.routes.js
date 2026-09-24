// ไฟล์: src/routes/duty.routes.js
// [Phase D] route ภาระงานรายเดือน
// [ปลดล็อก] เพิ่ม /all + /unlock สำหรับ HR/admin
import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  getMyDuty, saveMyDuty, lockMyDuty, generateDutyForm,
  listDutyReports, unlockDuty,
} from "../controllers/duty.controller.js";

const router = Router();

router.get("/", auth, getMyDuty);          // GET /api/duty?month=&year=
router.put("/", auth, saveMyDuty);          // PUT /api/duty
router.post("/lock", auth, lockMyDuty);     // POST /api/duty/lock
router.get("/pdf", auth, generateDutyForm); // [ฟอร์มราชการ] GET /api/duty/pdf?month=&year=&empId=

// [ปลดล็อก] เฉพาะ HR/admin
router.get("/all", auth, allowRoles("hr", "admin"), listDutyReports);   // GET /api/duty/all?month=&year=
router.post("/unlock", auth, allowRoles("hr", "admin"), unlockDuty);    // POST /api/duty/unlock

export default router;