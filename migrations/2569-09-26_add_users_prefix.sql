-- [คำนำหน้า] เพิ่มช่องคำนำหน้าชื่อในตาราง users (26 ก.ย. 2569)
-- วิธีใช้: phpMyAdmin → เลือก database smart_ot → แท็บ SQL → วางทั้งไฟล์ → กด Go (ทำครั้งเดียวพอ)
--   ถ้าขึ้น "Duplicate column name 'prefix'" = เคยรันไปแล้ว ไม่ต้องทำอะไร

ALTER TABLE users
  ADD COLUMN prefix VARCHAR(30) NULL DEFAULT NULL COMMENT 'คำนำหน้าชื่อ เช่น นาย / นาง / นางสาว' AFTER empId;

-- ตัวอย่างใส่คำนำหน้าให้บัญชีทดสอบ (แก้ตามจริง) — เก็บแบบเต็มหรือย่อก็ได้ ระบบย่อ "นางสาว" เป็น "น.ส." ตอนพิมพ์ให้เอง
UPDATE users SET prefix = 'นาย' WHERE empId = 'WER001';
