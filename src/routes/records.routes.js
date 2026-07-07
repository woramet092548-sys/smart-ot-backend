import express from 'express';
import { pool } from '../config/db.js'; // เช็ค path ให้ตรงด้วยนะครับ

const router = express.Router();

// API สำหรับดึงข้อมูล OT ทั้งหมด
router.get('/', async (req, res) => {
    try {
        const connection = await pool.getConnection();
        
        // ใช้คำสั่ง SQL ดึงข้อมูล และแปลงฟอร์แมตวันที่ให้อ่านง่ายๆ (วัน/เดือน/ปี)
        const query = `
            SELECT 
                id, 
                user_id, 
                DATE_FORMAT(date_work, '%d/%m/%Y') AS date_work, 
                time_start, 
                time_end, 
                type, 
                status 
            FROM ot_records 
            ORDER BY id DESC
        `;
        
        const [rows] = await connection.query(query);
        connection.release();

        res.json(rows); // ส่งข้อมูลกลับไปเป็น JSON
    } catch (error) {
        console.error("Fetch Data Error:", error);
        res.status(500).json({ message: 'เกิดข้อผิดพลาดในการดึงข้อมูลจาก Database' });
    }
});

export default router;