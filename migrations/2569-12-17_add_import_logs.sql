-- ไฟล์: migrations/2569-12-17_add_import_logs.sql
-- [บันทึกการนำเข้า] ตารางเก็บ "ทุกครั้ง" ที่กดนำเข้าไฟล์ (ใช้ทำหน้าประวัติการนำเข้า)
--   เดิมประวัติคิดจากเวลาสร้างรายการใน ot_records → นำเข้าไฟล์เดิมซ้ำไม่ขึ้น + นำเข้า 1 ครั้งที่บันทึกคร่อมนาทีแตกเป็น 2 การ์ด
--   ตารางนี้ 1 แถว = กดนำเข้า 1 ครั้ง (ชื่อไฟล์, ใครนำเข้า, ใหม่/อัปเดต/ไม่เปลี่ยน, จำนวนคน, วันที่มี OT, ชม., เงิน)
--
--   วิธีรัน: DBeaver → ต่อ Aiven (defaultdb) → เปิดไฟล์นี้ → Execute SQL Script (Alt+X)
--            หรือ phpMyAdmin (ฐาน smart_ot บนเครื่อง) → แท็บ SQL → วางทั้งไฟล์ → Go
--   รันซ้ำได้ไม่พัง (CREATE TABLE IF NOT EXISTS + ย้ายประวัติเก่าเฉพาะครั้งแรก)

CREATE TABLE IF NOT EXISTS import_logs (
  id                INT NOT NULL AUTO_INCREMENT,
  created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  file_name         VARCHAR(255) NULL,
  imported_by       VARCHAR(50) NULL       COMMENT 'รหัสพนักงานของคนที่กดนำเข้า',
  imported_by_name  VARCHAR(150) NULL,
  total_rows        INT NOT NULL DEFAULT 0 COMMENT 'จำนวนแถวในไฟล์',
  saved             INT NOT NULL DEFAULT 0 COMMENT 'บันทึกลงระบบ (ใหม่ + อัปเดต + ไม่เปลี่ยน)',
  inserted          INT NOT NULL DEFAULT 0,
  updated           INT NOT NULL DEFAULT 0,
  unchanged         INT NOT NULL DEFAULT 0,
  needs_check       INT NOT NULL DEFAULT 0 COMMENT 'สแกนไม่ครบ + ข้อมูลผิด (ยังไม่บันทึก)',
  skipped_rule      INT NOT NULL DEFAULT 0 COMMENT 'ข้ามตามกฎ: สิทธิ์ปิด / HR เคยยกเลิก / กิจกรรมพิเศษ / ส่งอนุมัติแล้ว',
  no_scan           INT NOT NULL DEFAULT 0 COMMENT 'ไม่มีเวลาสแกน (ปกติ)',
  missing_codes     INT NOT NULL DEFAULT 0 COMMENT 'รหัสที่ไม่พบในระบบ',
  people            INT NOT NULL DEFAULT 0,
  ot_days           INT NOT NULL DEFAULT 0 COMMENT 'วันที่มี OT',
  total_hours       DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_amount      DECIMAL(12,2) NOT NULL DEFAULT 0,
  work_months       VARCHAR(255) NULL      COMMENT 'เดือนของข้อมูลงาน เช่น 2026-01,2026-02',
  is_legacy         TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = ประวัติเก่าที่ย้ายมาจาก ot_records',
  PRIMARY KEY (id),
  KEY idx_import_logs_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- ย้ายประวัติเก่า (ก่อนมีตารางนี้) เข้ามาครั้งเดียว — รายการที่สร้างห่างกันไม่เกิน 2 นาที = นำเข้าครั้งเดียวกัน
--   (แก้การ์ดแตก เช่น 8 ธ.ค. 09:26 + 09:27) / ประวัติเก่าไม่รู้ชื่อไฟล์-ผู้นำเข้า-จำนวนที่อัปเดต
INSERT INTO import_logs
  (created_at, saved, inserted, people, ot_days, total_hours, total_amount, work_months, is_legacy)
SELECT
  MIN(b.created_at),
  COUNT(*),
  COUNT(*),
  COUNT(DISTINCT b.empId),
  SUM(CASE WHEN b.hours > 0 THEN 1 ELSE 0 END),
  ROUND(SUM(b.hours), 2),
  ROUND(SUM(b.total), 2),
  GROUP_CONCAT(DISTINCT DATE_FORMAT(b.date_work, '%Y-%m') ORDER BY DATE_FORMAT(b.date_work, '%Y-%m') SEPARATOR ','),
  1
FROM (
  SELECT t.*, SUM(t.new_batch) OVER (ORDER BY t.created_at, t.id) AS batch_no
  FROM (
    SELECT r.id, r.created_at, r.empId, r.hours, r.total, r.date_work,
      CASE WHEN TIMESTAMPDIFF(SECOND, LAG(r.created_at) OVER (ORDER BY r.created_at, r.id), r.created_at) <= 120
           THEN 0 ELSE 1 END AS new_batch
    FROM ot_records r
  ) t
) b
WHERE NOT EXISTS (SELECT 1 FROM import_logs x WHERE x.is_legacy = 1)
GROUP BY b.batch_no;

-- ตรวจผล: total_logs = จำนวนครั้งที่เคยนำเข้า (ประวัติเก่ารวมการ์ดที่แตกแล้ว)
SELECT COUNT(*) AS total_logs, SUM(is_legacy) AS old_logs FROM import_logs;
