-- [โปรไฟล์] เพิ่มช่องเก็บรูปโปรไฟล์ในตาราง users (30 ก.ย. 2569)
-- วิธีใช้: phpMyAdmin → database smart_ot → แท็บ SQL → วางทั้งไฟล์ → Go (ทำครั้งเดียวพอ)
--   ถ้าขึ้น "Duplicate column name 'photo_path'" = เคยรันไปแล้ว ไม่ต้องทำอะไร
--   ไฟล์รูปจริงเก็บที่ smart-ot-backend/uploads/photos/ (ไม่ขึ้น git — ย้ายเครื่องต้องย้ายโฟลเดอร์นี้ไปด้วย)

ALTER TABLE users
  ADD COLUMN photo_path VARCHAR(255) NULL DEFAULT NULL COMMENT 'ไฟล์รูปโปรไฟล์ /uploads/photos/...' AFTER signature_path;
