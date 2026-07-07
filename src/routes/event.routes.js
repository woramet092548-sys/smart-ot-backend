// ไฟล์: src/routes/event.routes.js
// [Phase 2.4] Routes กิจกรรมพิเศษ — HR/Admin เท่านั้น

import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  listEventUsers,
  listEvents,
  createEvents,
  deleteEvent,
} from "../controllers/event.controller.js";

const router = Router();

router.get("/users", auth, allowRoles("hr", "admin"), listEventUsers);
router.get("/", auth, allowRoles("hr", "admin"), listEvents);
router.post("/", auth, allowRoles("hr", "admin"), createEvents);
router.delete("/:id", auth, allowRoles("hr", "admin"), deleteEvent);

export default router;