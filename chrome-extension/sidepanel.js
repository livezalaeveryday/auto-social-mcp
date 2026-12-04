const statusBadge = document.getElementById("statusBadge");
const logsEl = document.getElementById("logs");
const platformSelect = document.getElementById("platformSelect");
const modeSelect = document.getElementById("modeSelect");
const titleGroup = document.getElementById("titleGroup");
const postTitle = document.getElementById("postTitle");
const postContent = document.getElementById("postContent");
const videoHint = document.getElementById("videoHint");

function setStatus(connected) {
  statusBadge.textContent = connected ? "MCP Online" : "Offline";
  statusBadge.className = `badge ${connected ? "online" : "offline"}`;
}

function addLog(text, time) {
  const t = time || new Date().toLocaleTimeString("th-TH", { hour12: false });
  const line = document.createElement("div");
  line.textContent = `[${t}] ${text}`;
  logsEl.prepend(line);
}

// โหลดประวัติ Log จาก background (storage) ทุกครั้งที่เปิดพาเนล — ใหม่สุดอยู่บน
chrome.runtime.sendMessage({ type: "GET_LOGS" }, (res) => {
  if (res?.logs?.length) {
    logsEl.textContent = "";
    res.logs.forEach((entry) => addLog(entry.text, entry.time));
  }
});

// แสดง/ซ่อน ช่อง Title และคำแนะนำตามแพลตฟอร์มที่เลือก
function updatePlatformUI() {
  const p = platformSelect.value;
  titleGroup.style.display = p === "youtube" ? "block" : "none";
  videoHint.style.display = (p === "tiktok" || p === "youtube") ? "block" : "none";
}
platformSelect.addEventListener("change", updatePlatformUI);
updatePlatformUI();

// เช็กสถานะเริ่มต้น
chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
  if (res) setStatus(res.connected);
});

// ฟังข้อความจาก background.js
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "STATUS_UPDATE") setStatus(msg.data.connected);
  if (msg.type === "LOG") addLog(msg.data);
});

// ปุ่ม Reconnect
document.getElementById("reconnectBtn").addEventListener("click", () => {
  addLog("🔄 กำลังเชื่อมต่อ MCP Server...");
  chrome.runtime.sendMessage({ type: "RECONNECT" });
});

// ปุ่มทดสอบโพสต์ตรงจาก UI
document.getElementById("testPostBtn").addEventListener("click", () => {
  const platform = platformSelect.value;
  const content = postContent.value.trim();
  const title = postTitle.value.trim();

  if (!content) return addLog("⚠️ กรุณาพิมพ์ข้อความก่อนส่ง");

  addLog(`⏳ กำลังเปิดหน้า [${platform}] และเตรียมกรอกข้อมูล...`);
  chrome.runtime.sendMessage(
    {
      type: "TEST_POST",
      payload: {
        platform,
        title: title || undefined,
        content,
        mode: modeSelect.value,
      },
    },
    (res) => {
      if (res?.success) addLog(`✅ ${res.message}`);
      else addLog(`❌ ${res?.message || "ไม่ทราบสาเหตุ"}`);
    }
  );
});
