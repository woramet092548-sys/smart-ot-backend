// ไฟล์: src/utils/person-name.js
// [คำนำหน้า] รวม "คำนำหน้า + ชื่อ-สกุล" สำหรับพิมพ์ลงเอกสาร PDF (ใบลงเวลา / ใบขวาง / ใบภาระงาน)
//   - คำนำหน้าเก็บในคอลัมน์ users.prefix (อนาคตจะดึงมาจากระบบบุคลากรของมหาวิทยาลัย)
//   - "นางสาว" ย่อเป็น "น.ส." ตามตัวอย่างฟอร์มจริง / "นาย" "นาง" คงเดิม
//     คำนำหน้าอื่น (เช่น ว่าที่ร้อยตรี, ดร.) พิมพ์ตามที่เก็บไว้ — ถ้าอยากย่อเพิ่ม เติมใน PREFIX_SHORT
//   - ต่อชิดกับชื่อ ไม่เว้นวรรค ตามแบบเอกสารราชการ เช่น "น.ส.สมหญิง ใจดี"
//     (ยกเว้นชื่อภาษาอังกฤษ เว้น 1 ช่อง เช่น "นาย woramet prannet" จะได้อ่านง่าย)
//   - ไม่มีคำนำหน้า (NULL / ว่าง) → ได้ชื่อ-สกุลเหมือนเดิม (ระบบไม่พังถ้ายังไม่ได้กรอก)

const PREFIX_SHORT = {
  'นางสาว': 'น.ส.',
  'นาย': 'นาย',
  'นาง': 'นาง',
};

// คืนคำนำหน้าแบบที่ใช้พิมพ์ (ย่อแล้ว) — ไม่มี → ''
export const formatPrefix = (prefix) => {
  const p = String(prefix ?? '').trim();
  if (!p) return '';
  return PREFIX_SHORT[p] ?? p;
};

// คืน "คำนำหน้า+ชื่อ-สกุล"
//   ถ้าชื่อในระบบมีคำนำหน้าติดมาอยู่แล้ว (เช่น เก็บ "นายสมชาย ใจดี" ไว้ในช่องชื่อ) → ไม่เติมซ้ำ
export const withPrefix = (prefix, fullname) => {
  const name = String(fullname ?? '').trim();
  const raw = String(prefix ?? '').trim();
  const p = formatPrefix(raw);
  if (!p) return name;
  if (name.startsWith(raw) || name.startsWith(p)) return name;
  const sep = /^[A-Za-z]/.test(name) ? ' ' : '';   // ชื่ออังกฤษเว้นวรรค / ชื่อไทยติดกัน
  return p + sep + name;
};
