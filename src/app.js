import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";
import router from "./routes/index.js";

dotenv.config();
const app = express();

// [deploy] ถ้ารันหลัง nginx / reverse proxy บนเซิร์ฟเวอร์จริง ให้ใส่ TRUST_PROXY=1 ใน .env
//   → ระบบจะเห็น IP จริงของผู้ใช้ (rate limit ตอน login จะได้ไม่เหมาว่าทุกคนเป็นเครื่องเดียวกัน)
//   รันบนเครื่องตัวเอง (localhost) → ไม่ต้องใส่
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_ORIGIN, credentials: true }));
app.use(express.json());
app.use(morgan("dev"));

app.get("/api/health", (req, res) => res.json({ ok: true, time: new Date() }));
app.use("/api", router);

export default app;
