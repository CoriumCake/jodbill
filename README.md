# jodbill (จดบิล)

A web app (installable PWA) for tracking electricity and water meter readings in Thai dorms, condos and homes. It projects the month-end bill from your current usage, reads meter numbers from a photo, and lets roommates share one room's data.

**Live:** https://jodbill.catcodehq.com

- Month-end bill projection and daily usage/cost (burn rate) from your readings
- Meter photo OCR: Tesseract.js in the browser, or Google Gemini through a server endpoint (`/api/ocr`) for signed-in users
- Dorm flat rates or MEA/PEA progressive tariffs (Ft, service fee, VAT)
- Appliance cost simulator, CSV/JSON export, printable bill slip
- Shared rooms: invite roommates by email link or QR code, synced through Supabase

**Stack:** React 19 + Vite + TypeScript, Tailwind CSS, Supabase (Auth + Postgres with Row Level Security), Cloudflare Workers (static assets + `/api/ocr`), Gemini / Tesseract.js OCR.

Setup instructions are in the Thai section below ([วิธีการติดตั้งและรันใช้งาน](#วิธีการติดตั้งและรันใช้งาน-getting-started)).

---

## ภาษาไทย

เว็บแอปพลิเคชันสำหรับเด็กหอพัก คอนโด และบ้านอยู่อาศัย เพื่อใช้บันทึกและติดตามค่าน้ำ-ค่าไฟแบบ **Real-time Projection Dashboard** พร้อมระบบ **OCR อ่านเลขมิเตอร์จากภาพถ่าย** และ **ส่งออกไฟล์ CSV/JSON**

### ฟีเจอร์หลัก (Key Features)

#### 1. Real-Time Estimate & Burn Rate Dashboard
- **ประมาณการบิลสิ้นเดือน (Projected Month-end Bill):** คำนวณตามรอบตัดบิลจริงและอัตราการใช้ไฟ/น้ำในปัจจุบัน
- **อัตราการใช้พลังงาน (Burn Rate):** แสดงหน่วยต่อวัน, ค่าใช้จ่ายเฉลี่ยต่อวัน, และค่าใช้จ่ายต่อชั่วโมง (฿/hr)
- **มาตรวัดสไตล์หน้าปัดมิเตอร์ (Odometer Display):** แสดงเลขมิเตอร์ล่าสุดแยกหลักหน่วยและทศนิยมสีแดง
- **ระบบแจ้งเตือนงบประมาณ (Budget Gauge):** แสดงแถบเปรียบเทียบกับงบที่ตั้งไว้ (ปลอดภัย / ใกล้เกิน / เกินงบ)

#### 2. AI OCR & Camera Meter Scanner (ระบบสแกนมิเตอร์)
- **เปิดกล้องถ่ายรูปได้โดยตรง:** พร้อมกรอบช่วยเล็งตัวเลขและปุ่มสลับกล้องหน้า/หลัง
- **อัปโหลดรูปภาพ / ลากวาง:** รองรับรูปถ่ายจากมือถือ
- **การประมวลผล 2 ระดับ:**
  - **Client-Side OCR (Tesseract.js):** ประมวลผลในเบราว์เซอร์ ไม่ต้องส่งรูปขึ้นเซิร์ฟเวอร์ มีระบบปรับ Contrast ภาพให้อัตโนมัติ
  - **Google Gemini Multimodal AI Vision:** อ่านมิเตอร์ล้อหมุนเก่า มัว หรือมิเตอร์น้ำหน้าปัดซับซ้อนได้ดีกว่า ทำงานผ่านเซิร์ฟเวอร์ (`/api/ocr`) เท่านั้น ผู้ใช้ไม่ต้องใส่ API Key ในแอป และต้องเข้าสู่ระบบก่อนจึงจะใช้ได้ (โหมด Guest จะใช้ OCR ในเครื่องแทน)
- **ปุ่มปรับค่ารวดเร็ว (Quick Stepper):** `-1.0`, `-0.1`, `+0.1`, `+1.0`, `+5.0`, `+10.0` พร้อมคำนวณส่วนต่างหน่วยและค่าใช้จ่ายที่เพิ่มขึ้นทันทีก่อนกดยืนยัน

#### 3. Dorm Energy Simulator (เครื่องคำนวณจำลองค่าไฟแอร์และเครื่องใช้ไฟฟ้า)
- จำลองการเปิดใช้งานเครื่องใช้ไฟฟ้ายอดนิยมในหอพัก เช่น:
  - แอร์ Inverter (9,000 - 12,000 BTU)
  - แอร์ธรรมดา Fixed Speed
  - คอมพิวเตอร์เล่นเกม / ทำงาน
  - เครื่องทำน้ำอุ่น (3,500W)
  - ตู้เย็น, พัดลม, กาต้มน้ำร้อน, ไดร์เป่าผม, เตาแม่เหล็กไฟฟ้า
- ปรับสไลเดอร์ชั่วโมงการใช้งานต่อวัน เพื่อดูยอดเงินและหน่วยไฟฟ้าที่เพิ่มขึ้นต่อเดือนตามเรทหอพักของคุณ
- แนะนำเคล็ดลับการประหยัดไฟหอพัก

#### 4. อัตราคิดราคาที่ยืดหยุ่น (Rate Configurations)
- **เรทหอพัก/คอนโด (Dorm Flat Rate):** กำหนดค่าไฟต่อหน่วย (เช่น 8 บาท), ค่าน้ำต่อหน่วย (เช่น 18 บาท), ค่าน้ำขั้นต่ำ, และค่าบริการห้องคงที่
- **เรทการไฟฟ้า MEA / PEA (Progressive Step Rate):** คำนวณอัตราก้าวหน้าประเภท 1.1 / 1.2 ของบ้านอยู่อาศัย + ค่า Ft + ค่าบริการ + VAT 7%

#### 5. ส่งออกข้อมูล & ใบสรุปบิล (Export & Print Slip)
- **ส่งออกไฟล์ CSV:** สำหรับเปิดใน Microsoft Excel, Google Sheets, หรือ Apple Numbers โดยมี UTF-8 BOM เพื่อให้แสดงภาษาไทยถูกต้อง
- **สำรองและกู้คืน (Backup JSON):** นำเข้า/ส่งออกข้อมูลทั้งหมดเพื่อย้ายเครื่องหรือบันทึกเก็บไว้
- **ใบแจ้งสรุปบิล (Print Slip):** สรุปยอดค่าน้ำค่าไฟสำหรับแชร์ให้รูมเมท หรือสั่งพิมพ์เป็น PDF

---

### วิธีการติดตั้งและรันใช้งาน (Getting Started)

แอปโฮสต์บน **Cloudflare Workers**: ไฟล์หน้าเว็บจาก Vite เป็น static assets และ `/api/ocr` เป็น Worker (`worker/index.ts`) ส่วนฐานข้อมูลและการล็อกอินใช้ Supabase

```bash
# ติดตั้ง dependencies
npm install

# รันเซิร์ฟเวอร์ Development (พอร์ต 5173) หน้าเว็บและ /api/ocr ทำงานใน workerd เหมือนตอน deploy
npm run dev

# บิลด์ แล้วรันผลลัพธ์ใน workerd
npm run preview

# Deploy ขึ้น Cloudflare (ครั้งแรกให้รัน npx wrangler login ก่อน)
npm run deploy
```

เปิดเว็บเบราว์เซอร์ไปที่: `http://localhost:5173/`

#### ตัวแปร Environment

| ตัวแปร | ตั้งที่ | คำอธิบาย |
| --- | --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | `.env` (หน้าเว็บ) | ค่าสาธารณะของ Supabase ถูกฝังในไฟล์ JS ของหน้าเว็บ ถ้าไม่ตั้งจะใช้ค่าของโปรเจกต์หลัก |
| `GEMINI_API_KEY` | secret ของ Worker | คีย์ Google Gemini ตั้งด้วย `npx wrangler secret put GEMINI_API_KEY` (ตอนพัฒนาใส่ใน `.dev.vars`) **ห้ามตั้งชื่อขึ้นต้นด้วย `VITE_`** เพราะตัวแปร `VITE_*` ทุกตัวจะถูกฝังลงในไฟล์ JS ที่ใครก็เปิดดูได้ |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | `wrangler.jsonc` (`vars`) | ใช้ตรวจ session ของผู้ใช้ก่อนเรียก Gemini เป็นค่าสาธารณะ |
| `ALLOWED_ORIGINS` | `wrangler.jsonc` (`vars`) | (ไม่บังคับ) โดเมนอื่นที่อนุญาตให้เรียก `/api/ocr` คั่นด้วยจุลภาค โดเมนเดียวกับแอปได้รับอนุญาตเสมอ |

ผู้ใช้หนึ่งคนเรียก Gemini ได้สูงสุด 5 ครั้งต่อนาที (Rate Limiting binding `OCR_LIMITER` ใน `wrangler.jsonc`) ผู้ที่ไม่ได้ล็อกอินจะใช้ OCR ในเครื่อง (Tesseract.js)

**หลังย้ายโดเมน:** เพิ่ม URL ใหม่ของแอปใน Supabase Dashboard > Authentication > URL Configuration (Site URL และ Redirect URLs) ไม่อย่างนั้นการล็อกอินด้วย Google จะเด้งกลับไปโดเมนเดิม

#### ฐานข้อมูล Supabase

- **โปรเจกต์ใหม่:** รัน `supabase/schema.sql` ใน Supabase Dashboard > SQL Editor ไฟล์นี้สร้างตารางพร้อม Row Level Security แบบจำกัดสิทธิ์ตามห้อง (owner / admin) ครบแล้ว ไม่ต้องรัน migration ซ้ำ
- **โปรเจกต์เดิมที่สร้างจาก schema เก่า:** รัน `supabase/migrations/20261016000000_room_access_control.sql` เพื่อแทนที่ policy แบบเปิดเดิม
