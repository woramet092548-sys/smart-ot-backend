// ไฟล์: src/routes/duty.routes.js
// [Phase D] route ภาระงานรายเดือน (user เท่านั้น)
import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { getMyDuty, saveMyDuty, lockMyDuty } from "../controllers/duty.controller.js";

const router = Router();

router.get("/", auth, getMyDuty);          // GET /api/duty?month=&year=
router.put("/", auth, saveMyDuty);          // PUT /api/duty
router.post("/lock", auth, lockMyDuty);     // POST /api/duty/lock

export default router;