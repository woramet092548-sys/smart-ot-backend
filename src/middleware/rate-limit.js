// ไฟล์: src/middleware/rate-limit.js
// [rate-limit] กันเดารหัสผ่าน (brute force) ที่หน้า login + กันยิงขอลืมรหัสผ่านรัว ๆ
//   ใช้ package express-rate-limit (ติดตั้งไว้แล้วใน package.json)
//
// กฎ (แก้ตัวเลขได้ที่ RATE_LIMIT ข้างล่าง):
//   1) login ผิด "บัญชีเดียวกัน" จากเครื่องเดียวกัน เกิน 5 ครั้งใน 15 นาที → ล็อกบัญชีนั้น (จากเครื่องนั้น) 15 นาที
//   2) login ผิด "รวมทุกบัญชี" จากเครื่องเดียวกัน เกิน 30 ครั้งใน 15 นาที → ล็อกเครื่องนั้น 15 นาที (กันไล่เดาหลายบัญชี)
//      - login สำเร็จ "ไม่นับ" (นับเฉพาะครั้งที่ผิด) → คนที่ใส่รหัสถูกไม่มีวันโดนล็อก
//   3) ขอลืมรหัสผ่าน เกิน 5 ครั้งใน 1 ชม. ต่อเครื่อง → ต้องรอ (กันส่งอีเมลรัว ๆ)
//   4) สมัครสมาชิก เกิน 10 ครั้งใน 1 ชม. ต่อเครื่อง (นับทุกครั้ง ทั้งสำเร็จและไม่สำเร็จ) → ต้องรอ
//      กันสร้างบัญชีปลอมรัว ๆ + กันไล่ลองว่ารหัสพนักงาน/อีเมลไหนมีในระบบแล้ว
//      ⚠️ ถ้าวันเปิดระบบจริงจะให้ HR นั่งสมัครให้ทุกคนจากเครื่องเดียว ให้เพิ่ม REGISTER_MAX_PER_IP ชั่วคราว
//
// ⚠️ ข้อควรรู้
//   - ตัวนับเก็บในหน่วยความจำของ server → restart backend (หรือ nodemon รีสตาร์ทตอนแก้โค้ด) = ตัวนับหายหมด
//     (ใช้แก้ขัดได้: ถ้าเทสแล้วล็อกตัวเอง ให้ Ctrl+C แล้ว npm run dev ใหม่)
//   - ถ้าวันหน้านำขึ้นเซิร์ฟเวอร์จริงหลัง nginx / proxy ต้องเพิ่ม app.set("trust proxy", 1) ใน app.js
//     ไม่งั้นระบบจะเห็นทุกคนเป็น IP เดียวกัน (IP ของ proxy) แล้วล็อกทุกคนพร้อมกัน

import { rateLimit, ipKeyGenerator } from "express-rate-limit";

export const RATE_LIMIT = {
  LOGIN_WINDOW_MIN: 15,        // ช่วงเวลานับ (นาที)
  LOGIN_MAX_PER_ACCOUNT: 5,    // ผิดได้กี่ครั้งต่อบัญชี (ต่อเครื่อง) ในช่วงเวลานั้น
  LOGIN_MAX_PER_IP: 30,        // ผิดได้กี่ครั้งรวมทุกบัญชี (ต่อเครื่อง)
  FORGOT_WINDOW_MIN: 60,       // ช่วงเวลานับของ "ลืมรหัสผ่าน" (นาที)
  FORGOT_MAX_PER_IP: 5,        // ขอลืมรหัสผ่านได้กี่ครั้งต่อเครื่อง
  REGISTER_WINDOW_MIN: 60,     // ช่วงเวลานับของ "สมัครสมาชิก" (นาที)
  REGISTER_MAX_PER_IP: 10,     // สมัครได้กี่ครั้งต่อเครื่อง
};

// ดึงชื่อที่ใช้ login ให้ตรงกับ auth.controller.js (empId / email / username) → ตัดช่องว่าง + ตัวเล็ก
//   เพื่อให้ "WER001" กับ " wer001 " นับเป็นบัญชีเดียวกัน
const getLoginId = (req) => {
  const raw = req.body?.empId || req.body?.email || req.body?.username || "";
  return String(raw).trim().toLowerCase();
};

// เหลืออีกกี่นาทีจะปลดล็อก (ปัดขึ้น อย่างน้อย 1 นาที)
const minutesLeft = (req, fallbackMin) => {
  const reset = req.rateLimit?.resetTime;
  if (!reset) return fallbackMin;
  return Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 60000));
};

// สร้างตัวตอบกลับตอนโดนล็อก → ส่ง { message } แบบเดียวกับ API อื่น (หน้า Login แสดงข้อความนี้ได้เลย)
const lockedHandler = (label, buildMessage) => (req, res, next, options) => {
  console.warn(`⛔ [rate-limit] ${label} ถูกล็อก — IP: ${req.ip}${getLoginId(req) ? `, บัญชี: ${getLoginId(req)}` : ""}`);
  res.status(options.statusCode).json({ message: buildMessage(req) });
};

// 1) ล็อกรายบัญชี (ต่อเครื่อง)
export const loginAccountLimiter = rateLimit({
  windowMs: RATE_LIMIT.LOGIN_WINDOW_MIN * 60 * 1000,
  limit: RATE_LIMIT.LOGIN_MAX_PER_ACCOUNT,
  skipSuccessfulRequests: true,          // login สำเร็จไม่นับ
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // key = IP + ชื่อบัญชี → คนอื่นในออฟฟิศที่ใช้เน็ตเดียวกันไม่โดนล็อกไปด้วย
  //   ใช้ ipKeyGenerator ตามคำแนะนำของ express-rate-limit v8 (รองรับ IPv6 ถูกต้อง)
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${getLoginId(req)}`,
  handler: lockedHandler("login (รายบัญชี)", (req) =>
    `ใส่รหัสผ่านผิดเกิน ${RATE_LIMIT.LOGIN_MAX_PER_ACCOUNT} ครั้ง บัญชีนี้ถูกล็อกชั่วคราว กรุณารอประมาณ ${minutesLeft(req, RATE_LIMIT.LOGIN_WINDOW_MIN)} นาทีแล้วลองใหม่`
  ),
});

// 2) ล็อกทั้งเครื่อง (กันไล่เดาหลายบัญชี)
export const loginIpLimiter = rateLimit({
  windowMs: RATE_LIMIT.LOGIN_WINDOW_MIN * 60 * 1000,
  limit: RATE_LIMIT.LOGIN_MAX_PER_IP,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // ไม่ใส่ keyGenerator → ใช้ค่าเริ่มต้น = นับตาม IP
  handler: lockedHandler("login (ทั้งเครื่อง)", (req) =>
    `มีการเข้าสู่ระบบผิดจากเครื่องนี้หลายครั้งเกินไป กรุณารอประมาณ ${minutesLeft(req, RATE_LIMIT.LOGIN_WINDOW_MIN)} นาทีแล้วลองใหม่`
  ),
});

// 3) ลืมรหัสผ่าน (นับทุกครั้ง ไม่ว่าสำเร็จหรือไม่)
export const forgotPasswordLimiter = rateLimit({
  windowMs: RATE_LIMIT.FORGOT_WINDOW_MIN * 60 * 1000,
  limit: RATE_LIMIT.FORGOT_MAX_PER_IP,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: lockedHandler("ลืมรหัสผ่าน", (req) =>
    `ขอรีเซ็ตรหัสผ่านบ่อยเกินไป กรุณารอประมาณ ${minutesLeft(req, RATE_LIMIT.FORGOT_WINDOW_MIN)} นาทีแล้วลองใหม่`
  ),
});

// 4) สมัครสมาชิก (นับทุกครั้ง ไม่ว่าสำเร็จหรือไม่)
export const registerLimiter = rateLimit({
  windowMs: RATE_LIMIT.REGISTER_WINDOW_MIN * 60 * 1000,
  limit: RATE_LIMIT.REGISTER_MAX_PER_IP,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: lockedHandler("สมัครสมาชิก", (req) =>
    `สมัครสมาชิกจากเครื่องนี้บ่อยเกินไป กรุณารอประมาณ ${minutesLeft(req, RATE_LIMIT.REGISTER_WINDOW_MIN)} นาทีแล้วลองใหม่`
  ),
});
