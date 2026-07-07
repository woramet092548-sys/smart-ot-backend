// ไฟล์: src/services/ot.service.js

export const calculateOTHours = (dateStr, startStr, endStr, typeFromExcel) => {
    if (!startStr || !endStr) return 0;

    const parseTime = (timeStr) => {
        const [hours, minutes] = timeStr.split(':').map(Number);
        return (hours * 60) + (minutes || 0);
    };

    const startMin = parseTime(startStr);
    const endMin = parseTime(endStr);

    let validMinutes = 0;

    // ตรวจสอบวันในสัปดาห์ว่าเป็นวันหยุดหรือไม่
    const dateObj = new Date(dateStr);
    const dayOfWeek = dateObj.getDay();
    const isHoliday = (dayOfWeek === 0 || dayOfWeek === 6) || (typeFromExcel && typeFromExcel.includes('หยุด'));

    if (!isHoliday) {
        // วันปกติ: คำนวณเฉพาะช่วง 16:00 - 19:00 (Max 3 ชม.)
        const windowStart = 16 * 60; // 960 นาที
        const windowEnd = 19 * 60;   // 1140 นาที

        const effectiveStart = Math.max(startMin, windowStart);
        const effectiveEnd = Math.min(endMin, windowEnd);

        if (effectiveStart < effectiveEnd) {
            validMinutes = effectiveEnd - effectiveStart;
        }
    } else {
        // วันหยุด: คำนวณตามจริง แต่สูงสุดไม่เกิน 5 ชม. (300 นาที)
        if (startMin < endMin) {
            validMinutes = endMin - startMin;
        } else {
            // กรณีทำข้ามวัน (เช่น 22:00 ถึง 02:00)
            validMinutes = (24 * 60 - startMin) + endMin;
        }
        
        if (validMinutes > 300) {
            validMinutes = 300;
        }
    }

    return Number((validMinutes / 60).toFixed(2));
};