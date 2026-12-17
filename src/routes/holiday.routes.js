// ไฟล์: src/routes/holiday.routes.js
// [ปฏิทิน HR] วันหยุด / วันทำงานพิเศษของหน่วยงาน
//   GET    /api/holidays?year=2026    ทุกคนที่ login (ปฏิทินทุกหน้าใช้แสดงชื่อวันหยุด)
//   POST   /api/holidays              HR / ผอ.  { date, name, kind: 'holiday'|'workday' }
//   POST   /api/holidays/recalc       HR / ผอ.  { date } คิด OT ของวันนั้นใหม่
//   PUT    /api/holidays/:id          HR / ผอ.  { name, kind }
//   DELETE /api/holidays/:id          HR / ผอ.

import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { allowRoles } from '../middleware/role.js';
import {
  listHolidays, createHoliday, updateHoliday, deleteHoliday, recalcDate,
} from '../controllers/holiday.controller.js';

const router = Router();

router.get('/', auth, listHolidays);
router.post('/recalc', auth, allowRoles('hr', 'admin'), recalcDate);   // ประกาศก่อนเส้นที่มี /:id
router.post('/', auth, allowRoles('hr', 'admin'), createHoliday);
router.put('/:id', auth, allowRoles('hr', 'admin'), updateHoliday);
router.delete('/:id', auth, allowRoles('hr', 'admin'), deleteHoliday);

export default router;
