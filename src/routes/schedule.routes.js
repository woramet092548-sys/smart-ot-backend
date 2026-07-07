// ไฟล์: src/routes/schedule.routes.js
// [Phase 2.2] Routes จัดตาราง OT — หัวหน้าฝ่าย/Admin เท่านั้น

import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  listAssignableUsers,
  listSchedules,
  createSchedules,
  deleteSchedule,
} from "../controllers/schedule.controller.js";

const router = Router();

// GET /api/schedules/assignable-users — รายชื่อพนักงานที่จัดได้
router.get("/assignable-users", auth, allowRoles("supervisor", "admin"), listAssignableUsers);

// GET /api/schedules?month=5&year=2026 — ดูตารางทั้งเดือน
router.get("/", auth, allowRoles("supervisor", "admin"), listSchedules);

// POST /api/schedules — จัด OT
router.post("/", auth, allowRoles("supervisor", "admin"), createSchedules);

// DELETE /api/schedules/:id — ลบ
router.delete("/:id", auth, allowRoles("supervisor", "admin"), deleteSchedule);

export default router;