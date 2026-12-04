# Remote Access — เชื่อม Agent แบบ Subscribe / Cloud หลายประเภท

> ฟีเจอร์นี้พัฒนาหลัง Milestone 2 อยู่ภายใต้เงื่อนไข **ใช้ฟรี ห้ามสร้างรายได้ (Non-Commercial)** เช่นเดียวกับ Milestone 3+ และ **ห้าม push ขึ้น Public MIT Repository เดิม**

## ปัญหาเดิม
MCP Server เดิมคุยได้เฉพาะทาง **stdio** — Agent ต้องรันบนเครื่องเดียวกับเซิร์ฟเวอร์ (Local Agent เช่น Antigravity / Gemini CLI ในเครื่อง) ส่วน Agent แบบ Subscribe ที่เป็น Cloud (Muse, ChatGPT ฯลฯ) เรียก MCP ได้เฉพาะผ่าน **URL แบบ HTTPS (Streamable HTTP)** จึงเชื่อมเข้ามาไม่ได้

## สิ่งที่เพิ่ม (v1.4.0, branch `feat/remote-agents`)
- MCP Server เปิด **Streamable HTTP Transport** ที่ `POST /mcp` เพิ่มจาก stdio เดิม (tools ชุดเดียวกันเป๊ะ ใช้ factory เดียวกัน)
- **บังคับ Bearer Token ทุกคำขอ** (`Authorization: Bearer <AUTO_SOCIAL_TOKEN>`) ไม่มี/ผิด token = `401`
- WebSocket ของ Extension ผูกเฉพาะ `127.0.0.1:8765` แล้ว (เดิมฟังทุก interface)
- Extension ตัดการเชื่อมต่อระหว่างรอผล = งาน fail ทันที ไม่ค้างรอ timeout
- โหมดรัน: ปกติ = stdio (Local Agent เดิมไม่กระทบ) | `--http` = stdio + HTTP | `--http-only` = HTTP อย่างเดียว (เหมาะกับเครื่องที่จะเปิดให้ Cloud Agent ใช้)

## วิธีเปิดใช้งานบนเครื่องผู้ใช้ (Windows)
```powershell
cd D:\auto-social-mcp\mcp-server
npm run build
$env:AUTO_SOCIAL_TOKEN = "<ตั้ง token ยาว ๆ สุ่มเอง เก็บเป็นความลับ>"
node dist/index.js --http-only
# เซิร์ฟเวอร์ฟังที่ http://127.0.0.1:8766/mcp และ WS สำหรับ Extension ที่ 127.0.0.1:8765
```

## เปิด HTTPS ให้ Cloud Agent เข้าถึง (เลือก 1 วิธี)
เครื่องผู้ใช้อยู่หลังบ้าน/ NAT — Cloud Agent เข้า `127.0.0.1` ตรง ๆ ไม่ได้ ต้องมี Tunnel:
- **Cloudflare Tunnel (เร็วสุดสำหรับทดสอบ):** `cloudflared tunnel --url http://127.0.0.1:8766` จะได้ URL `https://xxxx.trycloudflare.com` ใช้ URL นั้นต่อท้ายด้วย `/mcp`
- **Tailscale Funnel:** `tailscale funnel 8766` ได้ URL `https://<เครื่อง>.<tailnet>.ts.net/mcp`
- URL จาก Tunnel เปลี่ยนได้เมื่อปิด/เปิดใหม่ และ token คือด่านป้องกันชั้นเดียว — ห้ามเผยแพร่ URL+token สู่สาธารณะ

## ตั้งค่าฝั่ง Agent แต่ละประเภท
- **Muse (แบบ Subscribe/Cloud):** Settings → Connectors → Add custom connector → ใส่ URL `https://<tunnel>/mcp` (ระบบ connector ของ Muse เรียกผ่าน HTTPS; token ส่งเป็น header ผ่านการตั้งค่า connector/OAuth ตามที่ UI รองรับ หาก UI ไม่ให้ตั้ง header ให้ใช้ Tunnel ที่มี access control เพิ่ม)
- **ChatGPT:** Settings → Connectors → เปิด Developer mode → Create ใส่ MCP Server URL `https://<tunnel>/mcp`
- **Gemini CLI / Antigravity (Local หรือ Web ที่ผูก config เครื่อง):** ใน `mcp_config.json` เพิ่มเซิร์ฟเวอร์แบบ remote:
  ```json
  { "mcpServers": { "auto-social-remote": {
      "serverUrl": "http://127.0.0.1:8766/mcp",
      "headers": { "Authorization": "Bearer <AUTO_SOCIAL_TOKEN>" }
  } } }
  ```
- **MCP Client อื่น ๆ:** ใช้ Streamable HTTP transport ชี้ URL เดียวกัน + header เดียวกัน

## ข้อจำกัดที่ต้องรู้
- `media_path` เป็น path บน **เครื่องที่รันเซิร์ฟเวอร์ (เครื่องผู้ใช้)** เสมอ — Cloud Agent ส่งได้แค่ชื่อ path ไฟล์ต้องอยู่บนเครื่องผู้ใช้ก่อน
- โพสต์จริงยังต้องเปิด Chrome + Extension บนเครื่องผู้ใช้ค้างไว้ (ตัวโพสต์คือ Extension ไม่ใช่เซิร์ฟเวอร์)
- ค่าเริ่มต้นยังเป็น `semi_auto` เสมอตามกฎเดิม

## ผลทดสอบ (2026-12-04, บน VM ทดสอบ)
- Build ผ่าน, `console.log` ใน src = 0
- ไม่มี token → `401` / เชื่อมไม่ได้ ✅ | มี token → initialize + session สำเร็จ, tools ครบ 3 ตัว ✅
- End-to-End: Agent จำลอง (HTTP) → MCP Server → WebSocket → Extension จำลอง → ผล `ready_for_review` กลับครบ ✅
- Regression: stdio แบบเดิม (Local Agent) เรียก tools ได้ครบ ✅
- สคริปต์ทดสอบซ้ำได้: `AUTO_SOCIAL_TOKEN=<token> npm test` (ใน `mcp-server/`)
