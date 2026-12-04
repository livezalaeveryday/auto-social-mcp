# Auto-Social MCP (Milestone 1 + Milestone 2)

โปรเจกต์เชื่อมต่อ **Chrome Extension (Manifest V3 + Side Panel + CDP)** กับ **Local MCP Server (TypeScript)** ผ่าน WebSocket เพื่อสั่งโพสต์และตั้งเวลาโพสต์ลง Social Media อัตโนมัติ

## สถานะและฟีเจอร์ (Milestone 1 + Milestone 2)
- **รองรับครบ 5 ช่องทาง:**
  - **X (Twitter)** (`x`): ข้อความ, รูป/วิดีโอ, และตั้งเวลาโพสต์ (Native Scheduler)
  - **Facebook** (`facebook`): ข้อความ, รูป/วิดีโอ, และตั้งเวลาโพสต์ (พร้อมตัวจับปุ่มโพสต์ตัวสุดท้าย)
  - **TikTok Studio** (`tiktok`): แคปชัน, วิดีโอ (รออัปโหลดเสร็จก่อนพิมพ์), และตั้งเวลาโพสต์
  - **YouTube Studio** (`youtube`): อัปโหลดวิดีโอ, Title/Description, ข้ามหน้าการสร้างรายได้อัตโนมัติ, และตั้งเวลาเผยแพร่
  - **YouTube Community Post** (`youtube_post`): โพสต์ข้อความ/รูปภาพ และตั้งเวลาโพสต์ผ่าน Dropdown
- **แนบไฟล์จากเครื่องอัตโนมัติ (`media_path`):** ใช้ Chrome DevTools Protocol (`chrome.debugger`) ฉีดไฟล์เข้า `input[type="file"]` โดยตรง ไม่ต้องส่งไฟล์ผ่าน WebSocket
- **พิมพ์ข้อความผ่าน CDP Trusted Input:** ป้องกันบั๊กภาษาไทย/Emoji ซ้ำซ้อน และรองรับ Editor แบบ Draft.js / Lexical / Polymer
- **Native Scheduler & Sequential Queue:**
  - รองรับ `publish_type` (`"immediate"` | `"schedule"`) และ `schedule_time` (ISO 8601)
  - โพสต์แบบ `immediate` ทยอยเข้าคิวตามลำดับพร้อม Random Delay 1–3 นาทีระหว่างโพสต์ + `get_queue_status`
- **Safety First:** ค่าเริ่มต้นเป็น `semi_auto` (ไฮไลต์กรอบสีเขียวที่ปุ่มโพสต์รอผู้ใช้ตรวจและกดเอง) และรองรับ `full_auto`

## โครงสร้างไฟล์
- `mcp-server/` : Local MCP Server + WebSocket Bridge (Port 8765) + Sequential Queue Manager
- `chrome-extension/` : ส่วนเสริม Chrome (Side Panel + `background.js` + Adapters สำหรับ X, Facebook, TikTok, YouTube Studio, YouTube Community)
- `setup.bat` : สคริปต์ติดตั้งและ Build อัตโนมัติสำหรับ Windows

---

## วิธีติดตั้งและเริ่มต้นใช้งาน

### 1. Build MCP Server
- **สำหรับ Windows:** ดับเบิลคลิกไฟล์ `setup.bat` (ต้องมี Node.js ติดตั้งไว้ในเครื่อง)
- **หรือรันผ่าน Terminal:**
  ```bash
  cd mcp-server
  npm install
  npm run build
  ```

### 2. โหลด Chrome Extension
1. เปิด Chrome ไปที่ `chrome://extensions/`
2. เปิดสวิตช์ **Developer mode** (มุมขวาบน)
3. กด **Load unpacked** เลือกโฟลเดอร์ `chrome-extension`
4. ล็อกอินแพลตฟอร์มที่ต้องการ (X, Facebook, TikTok Studio, YouTube) ค้างไว้ใน Chrome

### 3. เชื่อมต่อกับ MCP Agent / Client
นำการตั้งค่านี้ไปใส่ในไฟล์ config ของ MCP Client ที่ใช้งาน (แก้ path ให้ตรงกับโฟลเดอร์จริงในเครื่อง):

```json
{
  "mcpServers": {
    "auto-social": {
      "command": "node",
      "args": ["D:/auto-social-mcp/mcp-server/dist/index.js"]
    }
  }
}
```
*หมายเหตุ: รีสตาร์ท/Refresh MCP Client 1 ครั้งหลัง Build ใหม่ เพื่อให้โหลดเซิร์ฟเวอร์เวอร์ชันล่าสุด*

---

## สัญญาอนุญาต (License)
**ทั้งรีโพซิทอรีนี้ (ทุกเวอร์ชัน ทุกไฟล์): ใช้ฟรี ห้ามหารายได้ (Non-Commercial Only)** — ใช้งาน/ดัดแปลง/เผยแพร่ต่อได้ฟรีเฉพาะวัตถุประสงค์ที่ไม่ใช่เชิงพาณิชย์เท่านั้น ห้ามนำไปสร้างรายได้ทุกรูปแบบโดยไม่ได้รับอนุญาตเป็นลายลักษณ์อักษรจาก LIVEZALA ENTERPRISE (ดูไฟล์ [LICENSE](./LICENSE))
