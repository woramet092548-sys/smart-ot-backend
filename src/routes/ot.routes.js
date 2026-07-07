// ไฟล์: src/routes/ot.routes.js
import { Router } from "express";
import { auth } from "../middleware/auth.js";
import {
    listMyOT,
    createOT,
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
router.post("/", auth, createOT);
router.delete("/:id", auth, removeOT);
router.get("/summary", auth, monthlySummary);
router.put("/:id/report", auth, updateDutyReport);

// --- เส้นทางสำหรับ HR / หัวหน้างาน (หน้าการอนุมัติ) ---
router.get("/all", auth, getAllOT);
router.put("/:id/status", auth, updateOTStatus);
router.get("/finance-summary", auth, getFinanceSummary);

export default router;