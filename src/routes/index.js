import { Router } from "express";
import authRoutes from "./auth.routes.js";
import otRoutes from "./ot.routes.js";
import approvalRoutes from "./approval.routes.js";
import reportRoutes from "./report.routes.js";
import uploadRoutes from "./upload.routes.js";
import otRecordsRoutes from "./ot-records.routes.js";
import scheduleRoutes from "./schedule.routes.js";
import eventRoutes from "./event.routes.js";
// [Phase D] route ภาระงานรายเดือน
import dutyRoutes from "./duty.routes.js";

const router = Router();
router.use("/auth", authRoutes);
router.use("/ot", otRoutes);
router.use("/approvals", approvalRoutes);
router.use("/report", reportRoutes);
router.use("/upload", uploadRoutes);
router.use("/ot-records", otRecordsRoutes);
router.use("/schedules", scheduleRoutes);
router.use("/events", eventRoutes);
// [Phase D]
router.use("/duty", dutyRoutes);

export default router;