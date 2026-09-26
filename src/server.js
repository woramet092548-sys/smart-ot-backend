// [cleanup] โหลด .env เป็นอย่างแรก (เดิมพึ่ง records.routes.js → db.js ให้โหลดแทน ซึ่งเสี่ยงลืม)
import "dotenv/config";
import express from "express"; 
import app from "./app.js"; 
import { pool } from "./config/db.js"; 
import userRoutes from "./routes/users.js"; // ✅ 1. นำเข้า Route ของ User (เพิ่มใหม่)
// [cleanup] เอาออก 2 ตัว (ซ้ำกับที่ mount ใน routes/index.js อยู่แล้ว):
//   - records.routes.js ที่ /api/ot-records → ไม่เคยถูกเรียกจริง (index.js ตอบก่อนทุกครั้ง) และไม่มีเช็ก login
//   - upload.routes.js ที่ /api/upload-excel → ซ้ำกับ /api/upload และหน้าเว็บไม่ได้ใช้

const PORT = process.env.PORT || 5000;

// [ปิด /uploads] เดิมเปิดโฟลเดอร์ uploads ให้ใครก็เปิดดูผ่านเว็บได้โดยไม่ต้อง login
//   (เช่น http://localhost:5000/uploads/signatures/sign_xxx.png = เห็นรูปลายเซ็นของคนอื่น)
//   ตอนนี้ไม่มีหน้าเว็บไหนดึงรูปจาก /uploads และ PDF อ่านไฟล์ลายเซ็นจากดิสก์ตรง ๆ → ปิดได้ ไม่กระทบการใช้งาน
//   ถ้าวันหน้าอยากโชว์รูปลายเซ็นในหน้าเว็บ ให้ทำ route ที่ต้อง login (auth) แล้วส่งไฟล์ของ "ตัวเอง" แทน
// app.use("/uploads", express.static("uploads"));

// ✅ เปิดใช้งาน API ต่างๆ
app.use("/api/users", userRoutes); // ✅ 2. เชื่อมต่อ Route /api/users (แก้ Error 404)

const start = async () => {
  try {
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    console.log("✅ Database connected");
    app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
  } catch (err) {
    console.error("❌ Database connection failed:", err.message);
    process.exit(1);
  }
};

start();