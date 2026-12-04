// Auto-Social MCP — ตัวเปิดโปรแกรมสำหรับผู้ใช้ทั่วไป (EXE)
// หน้าที่: เปิด MCP Server (HTTP) + เปิดอุโมงค์ Quick Tunnel ฟรี (ไม่ต้องมีโดเมน)
// และ "คอยหมุนลิงก์ให้อัตโนมัติ": ถ้าอุโมงค์หลุด/ลิงก์ตาย จะปิดเปิดใหม่จนได้ลิงก์ใหม่
// พร้อมเขียนลิงก์ปัจจุบันลงไฟล์ auto-social-link.txt ข้างตัวโปรแกรมเสมอ
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const crypto = require("crypto");

const APP_DIR = path.dirname(process.execPath);
const LINK_FILE = path.join(APP_DIR, "auto-social-link.txt");
const TOKEN_FILE = path.join(APP_DIR, "auto-social-token.txt");
const EXT_DIR = path.join(APP_DIR, "extension");
const CF_EXE = path.join(APP_DIR, "cloudflared.exe");
const HTTP_PORT = 8766;

function log(msg) {
  console.log(`[Auto-Social] ${msg}`);
}

// --- โทเค็นประจำเครื่อง: สร้างครั้งเดียว ใช้ซ้ำทุกครั้งที่เปิด ---
function loadOrCreateToken() {
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (t) return t;
  } catch {}
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t);
  return t;
}

// --- แตกไฟล์ที่ฝังมากับ EXE (Extension + cloudflared) ลงข้างตัวโปรแกรม ---
function extractAssets() {
  let sea = null;
  try { sea = require("node:sea"); } catch {}
  const isSea = sea && typeof sea.isSea === "function" && sea.isSea();
  if (!isSea) { log("โหมดพัฒนา: ข้ามการแตกไฟล์ (ไม่ใช่ SEA)"); return; }
  const keys = [
    "extension/manifest.json", "extension/background.js", "extension/sidepanel.html", "extension/sidepanel.js",
    "extension/adapters/common.js", "extension/adapters/facebook.js", "extension/adapters/x.js",
    "extension/adapters/tiktok.js", "extension/adapters/youtube.js", "extension/adapters/youtube_post.js",
    "cloudflared.exe",
  ];
  for (const key of keys) {
    const dest = path.join(APP_DIR, key);
    if (fs.existsSync(dest)) continue;
    try {
      const buf = sea.getAsset(key);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(buf));
      log(`แตกไฟล์ ${key} แล้ว`);
    } catch (e) { log(`แตกไฟล์ ${key} ไม่สำเร็จ: ${e.message}`); }
  }
}

// --- เขียนลิงก์ปัจจุบันลงไฟล์ + แสดงบนจอ ---
let currentUrl = null;
function publishLink(url, token) {
  currentUrl = url;
  const lines = [
    "Auto-Social MCP — ลิงก์สำหรับให้ Agent เชื่อมต่อ (อัปเดตอัตโนมัติเมื่อลิงก์เปลี่ยน)",
    "",
    `MCP Endpoint : ${url}/mcp`,
    `Bearer Token : ${token}`,
    "",
    "วิธีใช้: นำ Endpoint + Token ไปใส่ในการตั้งค่า MCP ของ Agent (Muse / ChatGPT / Gemini ฯลฯ)",
    `อัปเดตล่าสุด: ${new Date().toLocaleString("th-TH")}`,
  ].join("\r\n");
  fs.writeFileSync(LINK_FILE, lines);
  console.log("\n==================================================");
  console.log(`  ลิงก์ปัจจุบัน: ${url}/mcp`);
  console.log(`  Token อยู่ในไฟล์ auto-social-token.txt และ auto-social-link.txt`);
  console.log("==================================================\n");
}

// --- อุโมงค์ Quick Tunnel + ตัวเฝ้าหมุนลิงก์อัตโนมัติ ---
let cfProc = null;
let failCount = 0;
let restarting = false;

function startTunnel(token) {
  if (!fs.existsSync(CF_EXE)) { log("ไม่พบ cloudflared.exe — ข้ามการเปิดอุโมงค์ (ใช้แบบ Local ได้ตามปกติ)"); return; }
  log("กำลังเปิดอุโมงค์ Quick Tunnel (ฟรี ไม่ต้องมีโดเมน)...");
  cfProc = spawn(CF_EXE, ["tunnel", "--url", `http://localhost:${HTTP_PORT}`, "--no-autoupdate"], { windowsHide: true });
  const onData = (buf) => {
    const text = buf.toString();
    const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && m[0] !== currentUrl) { failCount = 0; publishLink(m[0], token); }
  };
  cfProc.stdout.on("data", onData);
  cfProc.stderr.on("data", onData);
  cfProc.on("exit", (code) => {
    log(`อุโมงค์ปิดตัว (code ${code}) — กำลังเปิดใหม่เพื่อหมุนลิงก์...`);
    currentUrl = null;
    setTimeout(() => startTunnel(token), 3000);
  });
}

async function watchdog(token) {
  // เช็กสุขภาพลิงก์ทุก 30 วิ — ตายติดกัน 3 ครั้ง = ฆ่าอุโมงค์ทิ้งแล้วเปิดใหม่ (ได้ลิงก์ใหม่)
  if (!currentUrl || !cfProc) return;
  try {
    const r = await fetch(`${currentUrl}/health`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) { failCount = 0; return; }
    throw new Error(`HTTP ${r.status}`);
  } catch {
    failCount++;
    log(`เช็กลิงก์ไม่ผ่าน (${failCount}/3)`);
    if (failCount >= 3 && !restarting) {
      restarting = true;
      log("ลิงก์ตาย — หมุนลิงก์ใหม่ให้อัตโนมัติ...");
      try { cfProc.kill(); } catch {}
      failCount = 0;
      setTimeout(() => { restarting = false; }, 5000);
      // cfProc exit handler จะ startTunnel ให้เอง
    }
  }
}

// --- หน้าเว็บสถานะ (Interface) — เปิดในเบราว์เซอร์อัตโนมัติ เห็นสถานะสด + กดคัดลอกพรอมต์ให้ Agent ได้ทันที ---
const UI_PORT = 8799;
let serverOk = false;
let extensionState = null; // true/false/null=ยังไม่ทราบ

function agentPrompt(url, token) {
  return [
    "เชื่อมต่อกับ MCP Server ของฉันชื่อ \"Auto-Social MCP\" ด้วยข้อมูลนี้:",
    `Endpoint: ${url}/mcp`,
    `Transport: Streamable HTTP`,
    `Header: Authorization: Bearer ${token}`,
    "",
    "เมื่อเชื่อมต่อแล้ว คุณจะมีเครื่องมือเหล่านี้:",
    "- check_extension_status: เช็กว่า Chrome Extension พร้อมใช้หรือไม่",
    "- get_queue_status: ดูคิวงานโพสต์",
    "- create_social_post: โพสต์หรือตั้งเวลาโพสต์ลง X / Facebook / TikTok / YouTube (แนบรูป/วิดีโอได้) — mode \"semi_auto\" = กรอกให้แล้วรอฉันกดโพสต์เอง, mode \"full_auto\" = โพสต์ทันที",
    "- list_youtube_channels: ดูช่อง YouTube ทั้งหมดใต้บัญชีของฉัน และช่องที่กำลังใช้งาน",
    "- switch_youtube_channel: สลับช่อง YouTube ให้ฉัน",
    "",
    "ใช้เครื่องมือเหล่านี้ช่วยฉันโพสต์โซเชียลตามที่ฉันสั่งได้เลย",
  ].join("\n");
}

function uiPage(url, token) {
  const endpoint = url ? `${url}/mcp` : "(กำลังเปิดอุโมงค์...)";
  return `<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Auto-Social MCP</title>
<style>
  body{font-family:"Segoe UI",Tahoma,sans-serif;background:#0f1420;color:#e8ecf4;margin:0;padding:24px}
  .wrap{max-width:720px;margin:0 auto}
  h1{font-size:22px;margin:0 0 4px} .sub{color:#9aa7bd;margin:0 0 20px;font-size:13px}
  .card{background:#171e2e;border:1px solid #26314a;border-radius:14px;padding:16px 18px;margin-bottom:14px}
  .row{display:flex;align-items:center;gap:10px;margin:6px 0;font-size:15px}
  .dot{width:12px;height:12px;border-radius:50%;background:#666;flex:none}
  .ok{background:#2ecc71}.bad{background:#e74c3c}.wait{background:#f1c40f}
  .label{color:#9aa7bd;font-size:12px;margin:10px 0 4px}
  .val{background:#0b0f18;border:1px solid #26314a;border-radius:8px;padding:10px 12px;font-family:Consolas,monospace;font-size:13px;word-break:break-all}
  button{background:#2470db;color:#fff;border:0;border-radius:9px;padding:11px 16px;font-size:14px;cursor:pointer;width:100%;margin-top:10px}
  button:hover{background:#1f63c2} .big{background:#2ecc71;font-size:16px;padding:14px} .big:hover{background:#27ae60}
  .hint{color:#9aa7bd;font-size:12px;margin-top:8px;line-height:1.5}
</style></head><body><div class="wrap">
  <h1>🤖 Auto-Social MCP</h1>
  <p class="sub">โปรแกรมโพสต์โซเชียลอัตโนมัติ — ใช้ฟรี ห้ามหารายได้ (Non-Commercial) • LIVEZALA</p>

  <div class="card">
    <div class="row"><span class="dot" id="dServer"></span> เซิร์ฟเวอร์ MCP <span id="tServer">...</span></div>
    <div class="row"><span class="dot" id="dTunnel"></span> อุโมงค์ออนไลน์ (ลิงก์สาธารณะ) <span id="tTunnel">...</span></div>
    <div class="row"><span class="dot" id="dExt"></span> Chrome Extension <span id="tExt">...</span></div>
    <p class="hint">ลิงก์จะหมุนใหม่อัตโนมัติเมื่อหลุด — หน้านี้อัปเดตตามเอง ไม่ต้องรีเฟรช</p>
  </div>

  <div class="card">
    <div class="label">MCP Endpoint (ลิงก์สำหรับ Agent)</div>
    <div class="val" id="endpoint">${endpoint}</div>
    <div class="label">Bearer Token</div>
    <div class="val" id="token">${token}</div>
    <button class="big" id="copyPrompt">📋 คัดลอกพรอมต์สำหรับ Agent — กดแล้วเอาไปวางในแชต Agent ได้เลย</button>
    <button id="copyConn">คัดลอกเฉพาะ Endpoint + Token</button>
    <p class="hint">วิธีใช้: กดปุ่มเขียว แล้วนำไปวางในแชตของ Agent (Muse / ChatGPT / Gemini) — Agent จะรู้วิธีเชื่อมต่อและเครื่องมือที่มีทันที ส่วน Token คือกุญแจส่วนตัวของคุณ อย่าแชร์ให้คนอื่น</p>
  </div>

  <div class="card">
    <div class="label">โหลด Extension เข้า Chrome (ทำครั้งเดียว)</div>
    <p class="hint">เปิด chrome://extensions → เปิด Developer mode → กด Load unpacked → เลือกโฟลเดอร์ <b>extension</b> ที่อยู่ข้างไฟล์โปรแกรมนี้</p>
  </div>
</div>
<script>
  const token = ${JSON.stringify(token)};
  let link = ${JSON.stringify(url || "")};
  function setDot(id, state){ document.getElementById(id).className = "dot " + state; }
  async function refresh(){
    try{
      const s = await (await fetch("/status.json")).json();
      link = s.url || "";
      document.getElementById("endpoint").textContent = link ? link + "/mcp" : "(กำลังเปิดอุโมงค์...)";
      setDot("dServer", s.serverOk ? "ok" : "bad"); document.getElementById("tServer").textContent = s.serverOk ? "ทำงานอยู่" : "ยังไม่พร้อม";
      setDot("dTunnel", link ? "ok" : "wait"); document.getElementById("tTunnel").textContent = link ? "เชื่อมต่อแล้ว" : "กำลังเปิด...";
      setDot("dExt", s.extension === true ? "ok" : s.extension === false ? "bad" : "wait");
      document.getElementById("tExt").textContent = s.extension === true ? "เชื่อมต่อแล้ว" : s.extension === false ? "ยังไม่เชื่อมต่อ (เปิด Chrome และโหลด Extension ก่อน)" : "กำลังเช็ก...";
    }catch(e){}
  }
  function promptText(){
    return ["เชื่อมต่อกับ MCP Server ของฉันชื่อ \\"Auto-Social MCP\\" ด้วยข้อมูลนี้:",
      "Endpoint: " + link + "/mcp", "Transport: Streamable HTTP", "Header: Authorization: Bearer " + token, "",
      "เมื่อเชื่อมต่อแล้ว คุณจะมีเครื่องมือเหล่านี้:",
      "- check_extension_status: เช็กว่า Chrome Extension พร้อมใช้หรือไม่",
      "- get_queue_status: ดูคิวงานโพสต์",
      "- create_social_post: โพสต์หรือตั้งเวลาโพสต์ลง X / Facebook / TikTok / YouTube (แนบรูป/วิดีโอได้) — mode semi_auto = กรอกให้แล้วรอฉันกดโพสต์เอง, mode full_auto = โพสต์ทันที",
      "- list_youtube_channels: ดูช่อง YouTube ทั้งหมดใต้บัญชีของฉัน",
      "- switch_youtube_channel: สลับช่อง YouTube ให้ฉัน", "",
      "ใช้เครื่องมือเหล่านี้ช่วยฉันโพสต์โซเชียลตามที่ฉันสั่งได้เลย"].join("\\n");
  }
  document.getElementById("copyPrompt").onclick = async () => { await navigator.clipboard.writeText(promptText()); alert("คัดลอกพรอมต์แล้ว — เอาไปวางในแชต Agent ได้เลย"); };
  document.getElementById("copyConn").onclick = async () => { await navigator.clipboard.writeText("Endpoint: " + link + "/mcp\\nAuthorization: Bearer " + token); alert("คัดลอก Endpoint + Token แล้ว"); };
  refresh(); setInterval(refresh, 5000);
</script></body></html>`;
}

function startUiServer(token) {
  const http = require("http");
  const srv = http.createServer(async (req, res) => {
    if (req.url === "/status.json") {
      try { const r = await fetch(`http://localhost:${HTTP_PORT}/health`); serverOk = r.ok; } catch { serverOk = false; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ serverOk, url: currentUrl, extension: extensionState }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(uiPage(currentUrl, token));
  });
  srv.listen(UI_PORT, "127.0.0.1", () => {
    log(`หน้าเว็บสถานะ: http://localhost:${UI_PORT}`);
    if (process.platform === "win32") {
      try { spawn("cmd", ["/c", "start", "", `http://localhost:${UI_PORT}`], { detached: true, stdio: "ignore" }).unref(); } catch {}
    }
  });
  srv.on("error", () => log(`เปิดหน้าเว็บสถานะพอร์ต ${UI_PORT} ไม่สำเร็จ (อาจถูกใช้อยู่)`));
}

async function main() {
  console.log("==================================================");
  console.log("  Auto-Social MCP — โปรแกรมโพสต์โซเชียลอัตโนมัติ");
  console.log("  ใช้ฟรี ห้ามหารายได้ (Non-Commercial) — LIVEZALA");
  console.log("==================================================\n");
  extractAssets();
  const token = loadOrCreateToken();
  process.env.AUTO_SOCIAL_TOKEN = token;
  process.argv = [process.execPath, process.execPath, "--http-only"];
  log(`เริ่ม MCP Server ที่พอร์ต ${HTTP_PORT} ...`);
  require("./src/index.ts");
  // รอเซิร์ฟเวอร์พร้อมก่อนเปิดอุโมงค์
  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`http://localhost:${HTTP_PORT}/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  startTunnel(token);
  startUiServer(token);
  setInterval(() => watchdog(token), 30000);
  // เช็กสถานะ Extension เป็นระยะ (ผ่าน MCP tool check_extension_status ในเครื่องตัวเอง)
  const pollExt = async () => {
    try {
      const r = await fetch(`http://localhost:${HTTP_PORT}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_extension_status", arguments: {} } }),
        signal: AbortSignal.timeout(10000),
      });
      const text = await r.text();
      extensionState = text.includes("เชื่อมต่ออยู่และพร้อมรับคำสั่ง");
    } catch { extensionState = null; }
  };
  pollExt();
  setInterval(pollExt, 20000);
  log(`พร้อมใช้งาน — โฟลเดอร์ Extension สำหรับโหลดเข้า Chrome อยู่ที่: ${EXT_DIR}`);
  log("วิธีโหลด Extension: เปิด chrome://extensions > เปิด Developer mode > Load unpacked > เลือกโฟลเดอร์ extension");
}

main().catch((e) => { console.error("เริ่มโปรแกรมไม่สำเร็จ:", e); process.exit(1); });
