// ไฟล์: src/services/line.service.js
// ส่งข้อความแจ้งเตือนผ่าน LINE Messaging API (push message)
// [ความปลอดภัย] ย้าย Channel Access Token + User ID ไปไว้ในไฟล์ .env แล้ว (เดิมเขียนตรงในโค้ด)
//   - .env อยู่ใน .gitignore → ไม่หลุดขึ้น GitHub
//   - ตัวแปรที่ใช้: LINE_CHANNEL_ACCESS_TOKEN, LINE_USER_ID
//   - ถ้าไม่ได้ตั้งค่าไว้ → ข้ามการส่ง LINE (แจ้งเตือนใน terminal) ระบบส่วนอื่นยังทำงานปกติ
import 'dotenv/config';   // โหลด .env ให้แน่ใจก่อนอ่าน process.env (กันลำดับการ import)
import axios from 'axios';

export const sendLineNotify = async (message) => {
  // อ่านค่าตอนเรียกใช้ (ไม่อ่านตอนโหลดไฟล์) → แก้ .env แล้ว restart ก็ใช้ค่าใหม่ทันที
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const to = process.env.LINE_USER_ID;

  if (!token || !to) {
    console.warn("⚠️ ไม่ได้ส่ง LINE: ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN / LINE_USER_ID ในไฟล์ .env");
    return;
  }

  try {
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    };

    const body = {
      to,
      messages: [
        {
          type: 'text',
          text: message,
        },
      ],
    };

    await axios.post('https://api.line.me/v2/bot/message/push', body, { headers });
    console.log("✅ LINE Sent Successfully!");
  } catch (error) {
    console.error("❌ LINE Error:", error.response ? error.response.data : error.message);
  }
};
