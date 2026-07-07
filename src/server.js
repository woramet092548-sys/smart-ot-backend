import express from "express"; 
import recordsRoutes from "./routes/records.routes.js";
import app from "./app.js"; 
import { pool } from "./config/db.js"; 
import uploadRoutes from "./routes/upload.routes.js"; 
import userRoutes from "./routes/users.js"; // ✅ 1. นำเข้า Route ของ User (เพิ่มใหม่)

const PORT = process.env.PORT || 5000;

// ✅ เปิดสิทธิ์ให้เข้าถึงโฟลเดอร์ uploads ผ่านเว็บได้
app.use("/uploads", express.static("uploads"));

// ✅ เปิดใช้งาน API ต่างๆ
app.use("/api/upload-excel", uploadRoutes);
app.use("/api/ot-records", recordsRoutes);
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