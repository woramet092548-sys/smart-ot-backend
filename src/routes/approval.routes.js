// ไฟล์: src/routes/approval.routes.js
// [Phase E] เส้นทาง flow อนุมัติ 4 ขั้น
//   mount อยู่ที่ /api/approvals (ดูใน routes/index.js — ไม่ต้องแก้ index.js)
import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { allowRoles } from "../middleware/role.js";
import {
  confirmMonth,
  listQueue,
  listDetail,
  decide,
  listLogs,
} from "../controllers/approval.controller.js";

const router = Router();

// [Phase E] User ยืนยัน OT ทั้งเดือนของตัวเอง → ส่งเข้า flow (ทุก role ที่ login ทำของตัวเองได้)
router.post("/confirm", auth, confirmMonth);

// [Phase E] คิวรออนุมัติของ role นั้น (หัวหน้า/การเงิน/ผอ.) — group รายคน/เดือน
router.get("/queue", auth, allowRoles("supervisor", "finance", "admin"), listQueue);

// [Phase E] รายละเอียดรายวันของพนักงาน 1 คน ในเดือนนั้น (ดูก่อนกดอนุมัติ)
router.get("/detail", auth, allowRoles("supervisor", "finance", "admin"), listDetail);

// [Phase E] อนุมัติ/ตีกลับ ทั้งเดือนรายคน
router.post("/decide", auth, allowRoles("supervisor", "finance", "admin"), decide);

// [Phase E] ประวัติการอนุมัติของ record (audit) — เปิดให้ HR ดูได้ด้วย
router.get("/logs/:recordId", auth, allowRoles("supervisor", "finance", "admin", "hr"), listLogs);

export default router;