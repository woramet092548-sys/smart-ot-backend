-- ไฟล์: migrations/2569-12-15_add_org_holidays.sql
-- [ปฏิทิน HR] ตารางวันหยุด/วันทำงานพิเศษของหน่วยงาน — HR แก้ได้ในหน้า "ปฏิทิน HR"
--   แทนรายการที่เคยฝังในโค้ด (src/config/holidays.js — ยังเก็บไว้เป็นรายการสำรองถ้ายังไม่มีตารางนี้)
--   kind = 'holiday' (วันหยุด) / 'workday' (วันทำงานพิเศษ: เสาร์/อาทิตย์ที่ต้องมาทำงาน คิด OT แบบวันธรรมดา)
--
--   วิธีรัน: DBeaver → ต่อ Aiven (defaultdb) → เปิดไฟล์นี้ → Execute SQL Script (Alt+X)
--            หรือ phpMyAdmin (ฐาน smart_ot บนเครื่อง) → แท็บ SQL → วางทั้งไฟล์ → Go
--   รันซ้ำได้ไม่พัง (CREATE TABLE IF NOT EXISTS + INSERT IGNORE — วันที่ซ้ำจะถูกข้าม ไม่เขียนทับที่ HR แก้ไว้)

CREATE TABLE IF NOT EXISTS org_holidays (
  id            INT NOT NULL AUTO_INCREMENT,
  holiday_date  DATE NOT NULL,
  name          VARCHAR(150) NOT NULL,
  kind          ENUM('holiday','workday') NOT NULL DEFAULT 'holiday',
  created_by    INT NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_org_holidays_date (holiday_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- วันหยุดเริ่มต้น = รายการเดิมใน src/config/holidays.js (ปี 2569 ครบ + ปี 2570 ฉบับเบื้องต้น 47 วัน)
INSERT IGNORE INTO org_holidays (holiday_date, name, kind) VALUES
  ('2026-01-01', 'วันขึ้นปีใหม่', 'holiday'),
  ('2026-01-02', 'วันหยุดพิเศษ', 'holiday'),
  ('2026-03-03', 'วันมาฆบูชา', 'holiday'),
  ('2026-04-06', 'วันจักรี', 'holiday'),
  ('2026-04-13', 'วันสงกรานต์', 'holiday'),
  ('2026-04-14', 'วันสงกรานต์', 'holiday'),
  ('2026-04-15', 'วันสงกรานต์', 'holiday'),
  ('2026-05-01', 'วันแรงงานแห่งชาติ', 'holiday'),
  ('2026-05-04', 'วันฉัตรมงคล', 'holiday'),
  ('2026-05-13', 'วันพืชมงคล', 'holiday'),
  ('2026-05-31', 'วันวิสาขบูชา', 'holiday'),
  ('2026-06-01', 'วันหยุดชดเชยวันวิสาขบูชา', 'holiday'),
  ('2026-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', 'holiday'),
  ('2026-07-28', 'วันเฉลิมพระชนมพรรษา ร.10', 'holiday'),
  ('2026-07-29', 'วันอาสาฬหบูชา', 'holiday'),
  ('2026-07-30', 'วันเข้าพรรษา', 'holiday'),
  ('2026-08-12', 'วันแม่แห่งชาติ', 'holiday'),
  ('2026-10-13', 'วันคล้ายวันสวรรคต ร.9', 'holiday'),
  ('2026-10-23', 'วันปิยมหาราช', 'holiday'),
  ('2026-12-05', 'วันพ่อแห่งชาติ', 'holiday'),
  ('2026-12-07', 'วันหยุดชดเชยวันพ่อแห่งชาติ', 'holiday'),
  ('2026-12-10', 'วันรัฐธรรมนูญ', 'holiday'),
  ('2026-12-31', 'วันสิ้นปี', 'holiday'),
  ('2027-01-01', 'วันขึ้นปีใหม่', 'holiday'),
  ('2027-02-21', 'วันมาฆบูชา', 'holiday'),
  ('2027-02-22', 'วันหยุดชดเชยวันมาฆบูชา', 'holiday'),
  ('2027-04-06', 'วันจักรี', 'holiday'),
  ('2027-04-13', 'วันสงกรานต์', 'holiday'),
  ('2027-04-14', 'วันสงกรานต์', 'holiday'),
  ('2027-04-15', 'วันสงกรานต์', 'holiday'),
  ('2027-05-01', 'วันแรงงานแห่งชาติ', 'holiday'),
  ('2027-05-03', 'วันหยุดชดเชยวันแรงงานแห่งชาติ', 'holiday'),
  ('2027-05-04', 'วันฉัตรมงคล', 'holiday'),
  ('2027-05-20', 'วันวิสาขบูชา', 'holiday'),
  ('2027-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', 'holiday'),
  ('2027-07-18', 'วันอาสาฬหบูชา', 'holiday'),
  ('2027-07-19', 'วันเข้าพรรษา', 'holiday'),
  ('2027-07-20', 'วันหยุดชดเชยวันอาสาฬหบูชา', 'holiday'),
  ('2027-07-28', 'วันเฉลิมพระชนมพรรษา ร.10', 'holiday'),
  ('2027-08-12', 'วันแม่แห่งชาติ', 'holiday'),
  ('2027-10-13', 'วันคล้ายวันสวรรคต ร.9', 'holiday'),
  ('2027-10-23', 'วันปิยมหาราช', 'holiday'),
  ('2027-10-25', 'วันหยุดชดเชยวันปิยมหาราช', 'holiday'),
  ('2027-12-05', 'วันพ่อแห่งชาติ', 'holiday'),
  ('2027-12-06', 'วันหยุดชดเชยวันพ่อแห่งชาติ', 'holiday'),
  ('2027-12-10', 'วันรัฐธรรมนูญ', 'holiday'),
  ('2027-12-31', 'วันสิ้นปี', 'holiday');

-- ตรวจผล: ควรเห็น 47 แถว (หรือมากกว่าถ้า HR เพิ่มเอง)
SELECT COUNT(*) AS total_holidays FROM org_holidays;
