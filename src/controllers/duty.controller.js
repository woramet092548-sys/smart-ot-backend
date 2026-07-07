// ไฟล์: src/controllers/duty.controller.js
// [Phase D] ภาระงานรายเดือน — กรอกเป็นข้อๆ ในเว็บ ก่อน gen PDF
//   - draft → แก้ได้ / locked → ห้ามแก้
//   - กฎ: รวมทั้งหมดไม่เกิน MAX_LINES บรรทัด (นับ \n + line-wrap ตาม CHARS_PER_LINE)
import { query } from "../config/db.js";

// [Phase D] ค่าคงที่ตามฟอร์มจริง — ปรับตอนได้ฟอร์มสมบูรณ์จากอาจารย์
const MAX_LINES = 18;        // ตารางในฟอร์มมี 18 แถว
const CHARS_PER_LINE = 65;   // ตัวอักษร/บรรทัด (ช่อง 389px ฟอนต์ TH Sarabun 14pt)

// ─────────────────────────────────────────────────────────────
// helper: คำนวณจำนวนบรรทัดที่ข้อความใช้จริง (รวม line-wrap อัตโนมัติ)
// เช่น text ยาว 140 ตัว + ไม่มี \n → 140/65 ปัดขึ้น = 3 บรรทัด
// ─────────────────────────────────────────────────────────────
const countLines = (text) => {
  if (!text) return 0;
  const lines = String(text).split('\n');
  let total = 0;
  for (const line of lines) {
    // ขั้นต่ำ 1 บรรทัด (แม้บรรทัดว่าง) + เพิ่มถ้ายาวเกิน chars/บรรทัด
    total += Math.max(1, Math.ceil(line.length / CHARS_PER_LINE));
  }
  return total;
};

// คำนวณบรรทัดรวมของทุกข้อ
const countTotalLines = (items) => {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, it) => sum + countLines(it.text), 0);
};

// ─────────────────────────────────────────────────────────────
// GET /api/duty?month=&year=   ← ดึงภาระงานของตัวเอง (ตามเดือน)
//   - ถ้ายังไม่มี ให้ return โครงเปล่า (items: [], status: 'draft')
// ─────────────────────────────────────────────────────────────
export const getMyDuty = async (req, res) => {
  try {
    const { month, year } = req.query;
    if (!month || !year) {
      return res.status(400).json({ message: "ต้องระบุ month, year" });
    }

    const rows = await query(
      `SELECT id, items, total_lines, status, locked_at, updated_at
       FROM duty_reports
       WHERE empId = ? AND month = ? AND year = ?
       LIMIT 1`,
      [req.user.empId, month, year]
    );

    if (rows.length === 0) {
      // ยังไม่เคยกรอก → คืนโครงเปล่า
      return res.json({
        items: [],
        total_lines: 0,
        status: 'draft',
        locked_at: null,
        config: { maxLines: MAX_LINES, charsPerLine: CHARS_PER_LINE },
      });
    }

    const row = rows[0];
    // JSON column - mysql2 อาจคืนเป็น object หรือ string แล้วแต่ version
    const items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;

    res.json({
      id: row.id,
      items: items || [],
      total_lines: row.total_lines,
      status: row.status,
      locked_at: row.locked_at,
      updated_at: row.updated_at,
      config: { maxLines: MAX_LINES, charsPerLine: CHARS_PER_LINE },
    });
  } catch (err) {
    console.error("getMyDuty Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ─────────────────────────────────────────────────────────────
// PUT /api/duty   ← บันทึก draft (สร้าง/อัพเดท)
//   body: { month, year, items: [{ no, text }, ...] }
//   - ถ้า status = 'locked' อยู่แล้ว → ปฏิเสธ (ห้ามแก้)
//   - validate รวมบรรทัด ≤ MAX_LINES
// ─────────────────────────────────────────────────────────────
export const saveMyDuty = async (req, res) => {
  try {
    const { month, year, items } = req.body;
    if (!month || !year || !Array.isArray(items)) {
      return res.status(400).json({ message: "ต้องระบุ month, year, items" });
    }

    // เช็คว่า locked อยู่ไหม
    const existing = await query(
      `SELECT id, status FROM duty_reports
       WHERE empId = ? AND month = ? AND year = ? LIMIT 1`,
      [req.user.empId, month, year]
    );
    if (existing.length && existing[0].status === 'locked') {
      return res.status(403).json({ message: "ภาระงานเดือนนี้ถูกยืนยันแล้ว ไม่สามารถแก้ไขได้" });
    }

    // เคลียร์ข้อความว่าง + reindex no
    const cleaned = items
      .filter(it => it && typeof it.text === 'string' && it.text.trim() !== '')
      .map((it, idx) => ({ no: idx + 1, text: it.text.trim() }));

    // นับบรรทัดรวม (กัน user ส่งเกิน)
    const totalLines = countTotalLines(cleaned);
    if (totalLines > MAX_LINES) {
      return res.status(400).json({
        message: `รวมบรรทัดเกินกำหนด (${totalLines}/${MAX_LINES} บรรทัด)`,
      });
    }

    const itemsJson = JSON.stringify(cleaned);

    if (existing.length) {
      // อัพเดท
      await query(
        `UPDATE duty_reports
         SET items = ?, total_lines = ?, status = 'draft'
         WHERE id = ?`,
        [itemsJson, totalLines, existing[0].id]
      );
    } else {
      // สร้างใหม่
      await query(
        `INSERT INTO duty_reports (user_id, empId, month, year, items, total_lines, status)
         VALUES (?, ?, ?, ?, ?, ?, 'draft')`,
        [req.user.id, req.user.empId, month, year, itemsJson, totalLines]
      );
    }

    res.json({
      message: "บันทึกฉบับร่างเรียบร้อย",
      total_lines: totalLines,
      status: 'draft',
    });
  } catch (err) {
    console.error("saveMyDuty Error:", err);
    res.status(500).json({ message: err.message });
  }
};

// ─────────────────────────────────────────────────────────────
// POST /api/duty/lock   ← ยืนยันส่ง (lock ห้ามแก้)
//   body: { month, year }
//   - ต้องมี row อยู่ก่อน (เรียก save ก่อน lock)
//   - lock แล้วแก้ไม่ได้ (ยกเว้น Admin reset — ทีหลัง)
// ─────────────────────────────────────────────────────────────
export const lockMyDuty = async (req, res) => {
  try {
    const { month, year } = req.body;
    if (!month || !year) {
      return res.status(400).json({ message: "ต้องระบุ month, year" });
    }

    const existing = await query(
      `SELECT id, status, total_lines FROM duty_reports
       WHERE empId = ? AND month = ? AND year = ? LIMIT 1`,
      [req.user.empId, month, year]
    );

    if (!existing.length) {
      return res.status(404).json({ message: "ยังไม่มีภาระงานที่บันทึก กรุณาบันทึกฉบับร่างก่อน" });
    }
    if (existing[0].status === 'locked') {
      return res.status(400).json({ message: "ภาระงานเดือนนี้ถูกยืนยันไปแล้ว" });
    }
    if (existing[0].total_lines === 0) {
      return res.status(400).json({ message: "ภาระงานว่าง ไม่สามารถยืนยันได้" });
    }

    await query(
      `UPDATE duty_reports
       SET status = 'locked', locked_at = NOW()
       WHERE id = ?`,
      [existing[0].id]
    );

    res.json({ message: "ยืนยันภาระงานเรียบร้อย ไม่สามารถแก้ไขได้แล้ว", status: 'locked' });
  } catch (err) {
    console.error("lockMyDuty Error:", err);
    res.status(500).json({ message: err.message });
  }
};