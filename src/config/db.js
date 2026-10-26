import mysql from "mysql2/promise";
import dotenv from "dotenv";
dotenv.config();

// 🛑 ปริ้นต์เช็คค่าจากไฟล์ .env ว่าอ่านเข้ามาได้ครบไหม
console.log("--- 🛢️ ตรวจสอบการตั้งค่า Database ---");
console.log("Host:", process.env.DB_HOST || "❌ ไม่ได้ตั้งค่า (ระวัง undefined)");
console.log("Database:", process.env.DB_NAME || "❌ ไม่ได้ตั้งค่า");
console.log("User:", process.env.DB_USER || "❌ ไม่ได้ตั้งค่า");
console.log("----------------------------------");

export const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  // [deploy] Aiven MySQL บังคับ SSL → ตั้ง DB_SSL=true (ถ้ามีใบ CA ใส่ใน DB_CA ทั้งก้อน)
  ssl: process.env.DB_SSL === "true"
    ? (process.env.DB_CA
        ? { ca: process.env.DB_CA.replace(/\\n/g, "\n") }
        : { rejectUnauthorized: false })
    : undefined,
});

// ✅ ทดสอบการเชื่อมต่อทันทีที่รันเซิร์ฟเวอร์ (ถ้าต่อไม่ติดจะได้รู้ทันที)
pool.getConnection()
  .then((conn) => {
    console.log(`✅ เชื่อมต่อฐานข้อมูลสำเร็จ! (กำลังใช้งาน Database: ${process.env.DB_NAME})`);
    conn.release();
  })
  .catch((err) => {
    console.error("❌ เชื่อมต่อฐานข้อมูลไม่สำเร็จ! สาเหตุ:", err.message);
  });

export const query = async (sql, params) => {
  try {
    const [rows] = await pool.query(sql, params);
    return rows;
  } catch (err) {
    // ดักจับ Error เฉพาะจุด เผื่อ Database รันคำสั่ง SQL ไม่ผ่าน
    console.error("❌ Database Query Error:", err.message);
    console.error("👉 คำสั่ง SQL ที่มีปัญหา:", sql);
    console.error("👉 ข้อมูลที่ส่งไปหา:", params);
    throw err; 
  }
};