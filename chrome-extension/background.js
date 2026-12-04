const WS_URL = "ws://localhost:8765";
let ws = null;
let isConnected = false;

const PLATFORM_CONFIG = {
  x: { url: "https://x.com/compose/post", adapter: "adapters/x.js" },
  facebook: { url: "https://www.facebook.com/", adapter: "adapters/facebook.js" },
  tiktok: { url: "https://www.tiktok.com/tiktokstudio/upload", adapter: "adapters/tiktok.js" },
  youtube: { url: "https://studio.youtube.com/", adapter: "adapters/youtube.js" },
  youtube_post: { url: "https://www.youtube.com/", adapter: "adapters/youtube_post.js" },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomDelay = (min = 600, max = 1800) =>
  sleep(Math.floor(Math.random() * (max - min + 1)) + min);

// เปิด Side Panel เมื่อคลิกไอคอน Extension
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// ปลุก Service Worker และเช็กการเชื่อมต่อทุก 30 วินาที
chrome.alarms.create("keepAlive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "keepAlive" && !isConnected) connectWebSocket();
});

// Live Logs แบบเก็บประวัติ: ทุก log ถูกเก็บลง chrome.storage.local (วงแหวน 200 บรรทัดล่าสุด)
// พาเนลหน้าต่างไหนเปิดเมื่อไรก็อ่านประวัติเดียวกันได้ครบ ไม่หายเมื่อปิด/เปิดพาเนลใหม่
const LOG_MAX = 200;
let logHistory = [];
chrome.storage.local.get("asLogs").then((r) => {
  if (Array.isArray(r.asLogs)) logHistory = r.asLogs.slice(-LOG_MAX);
}).catch(() => {});

function broadcastToUI(type, data) {
  if (type === "LOG" && typeof data === "string") {
    const time = new Date().toLocaleTimeString("th-TH", { hour12: false });
    logHistory.push({ time, text: data });
    if (logHistory.length > LOG_MAX) logHistory = logHistory.slice(-LOG_MAX);
    chrome.storage.local.set({ asLogs: logHistory }).catch(() => {});
  }
  chrome.runtime.sendMessage({ type, data }).catch(() => {});
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    isConnected = true;
    broadcastToUI("STATUS_UPDATE", { connected: true });
    broadcastToUI("LOG", "✅ เชื่อมต่อ MCP Server สำเร็จ");
  };

  ws.onmessage = async (event) => {
    const msg = JSON.parse(event.data);
    if (msg.action === "list_channels" || msg.action === "switch_channel") {
      try {
        const result = msg.action === "list_channels" ? await listYouTubeChannels() : await switchYouTubeChannel(msg.payload?.channel);
        ws.send(JSON.stringify({ type: "job_result", jobId: msg.jobId, payload: result }));
      } catch (err) {
        ws.send(JSON.stringify({ type: "job_result", jobId: msg.jobId, payload: { success: false, message: err.message || String(err) } }));
      }
      return;
    }
    if (msg.action === "execute_post") {
      const p = msg.payload;
      const schedTag = p.publish_type === "schedule" ? ` [ตั้งเวลา ${p.schedule_time}]` : "";
      broadcastToUI("LOG", `📩 คำสั่งโพสต์ [${p.platform}] (${p.mode})${p.media_path ? " + ไฟล์แนบ" : ""}${schedTag}`);
      const result = await handleExecutePost(p);
      ws.send(JSON.stringify({ type: "job_result", jobId: msg.jobId, payload: result }));
    }
  };

  ws.onclose = () => {
    isConnected = false;
    broadcastToUI("STATUS_UPDATE", { connected: false });
  };
  ws.onerror = () => { isConnected = false; };
}

function waitForTabComplete(tabId) {
  return new Promise((resolve) => {
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// --- ฉีดไฟล์จากเครื่องเข้า <input type="file"> ผ่าน Chrome DevTools Protocol ---
async function injectFileViaCDP(tabId, selector, filePath) {
  const target = { tabId };
  const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);

  await chrome.debugger.attach(target, "1.3");
  try {
    const { root } = await send("DOM.getDocument", { depth: -1, pierce: true });
    let { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });

    // Fallback: input อยู่ใน Shadow DOM (เช่น YouTube Studio) ใช้ performSearch ที่ทะลุ shadow root ได้
    if (!nodeId) {
      const { searchId, resultCount } = await send("DOM.performSearch", { query: selector, includeUserAgentShadowDOM: false });
      if (resultCount > 0) {
        const { nodeIds } = await send("DOM.getSearchResults", { searchId, fromIndex: 0, toIndex: 1 });
        nodeId = nodeIds[0];
      }
      await send("DOM.discardSearchResults", { searchId }).catch(() => {});
    }
    if (!nodeId) throw new Error(`ไม่พบช่องอัปโหลดไฟล์ (${selector})`);

    await send("DOM.setFileInputFiles", { files: [filePath], nodeId });
  } finally {
    // ถอด debugger ทันทีหลังฉีดไฟล์เสร็จ
    await chrome.debugger.detach(target).catch(() => {});
  }
}

// --- พิมพ์ข้อความแบบ trusted input ผ่าน CDP (สำหรับ editor ที่พังง่าย เช่น Draft.js ของ TikTok) ---
async function typeViaCDP(tabId, text, { clear = true } = {}) {
  const target = { tabId };
  const send = (method, params = {}) => chrome.debugger.sendCommand(target, method, params);
  const key = async (k, code, vk, modifiers = 0, commands) => {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(commands ? { commands } : {}) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };

  await chrome.debugger.attach(target, "1.3");
  try {
    if (clear) {
      await key("a", "KeyA", 65, 2, ["selectAll"]); // Ctrl+A
      await sleep(250);
      await key("Backspace", "Backspace", 8);
      await sleep(400);
    }
    const tokens = text.split(/(\s+)/).filter((t) => t.length);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (/^[#@]/.test(tok)) {
        for (const ch of tok) {
          await send("Input.insertText", { text: ch });
          await sleep(80 + Math.random() * 120);
        }
        await sleep(700 + Math.random() * 400);
        if (!/^\s/.test(tokens[i + 1] || "")) await send("Input.insertText", { text: " " }); // ปิด popup แนะนำ
      } else if (/^\n+$/.test(tok.replace(/[^\S\n]/g, "")) && tok.includes("\n")) {
        for (let n = 0; n < (tok.match(/\n/g) || []).length; n++) await key("Enter", "Enter", 13);
      } else {
        await send("Input.insertText", { text: tok });
      }
      await sleep(120 + Math.random() * 200);
    }
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}

// จัดการคำสั่งโพสต์ครบทั้ง 4 แพลตฟอร์ม
async function handleExecutePost({ platform, title, content, mode = "semi_auto", media_path, publish_type = "immediate", schedule_time, channel }) {
  const config = PLATFORM_CONFIG[platform];
  if (!config) return { success: false, message: `ไม่รองรับแพลตฟอร์ม: ${platform}` };

  try {
    if (channel && (platform === "youtube" || platform === "youtube_post")) {
      broadcastToUI("LOG", `📺 สลับช่อง YouTube เป็น ${channel} ก่อนโพสต์...`);
      const sw = await switchYouTubeChannel(channel);
      if (!sw.success) return { success: false, message: `สลับช่องไม่สำเร็จ: ${sw.message}` };
      broadcastToUI("LOG", `📺 ช่องปัจจุบัน: ${sw.channel?.name || channel}`);
      await randomDelay(1500, 2500);
    }
    let tab;
    const wins = await chrome.windows.getAll({ windowTypes: ["normal"] });
    if (wins.length > 0) {
      tab = await chrome.tabs.create({ url: config.url, active: true, windowId: wins[0].id });
    } else {
      const win = await chrome.windows.create({ url: config.url, focused: true });
      tab = win.tabs[0];
    }
    await waitForTabComplete(tab.id);
    await randomDelay(1200, 2000);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["adapters/common.js", config.adapter],
    });

    const hasMedia = !!media_path;
    if (hasMedia) {
      broadcastToUI("LOG", `📎 เตรียมช่องอัปโหลดบน [${platform}]...`);
      const prep = await chrome.tabs.sendMessage(tab.id, { action: "PREPARE_UPLOAD" });
      if (!prep?.success) throw new Error(prep?.message || "เตรียมช่องอัปโหลดไม่สำเร็จ");

      await randomDelay(600, 1200);
      await injectFileViaCDP(tab.id, prep.selector, media_path);
      broadcastToUI("LOG", `📤 แนบไฟล์แล้ว: ${media_path.split(/[\\/]/).pop()}`);
      await randomDelay(1500, 2500);
    }

    const response = await chrome.tabs.sendMessage(tab.id, {
      action: "FILL_AND_POST",
      title,
      content,
      mode,
      has_media: hasMedia,
      publish_type,
      schedule_time,
    });

    broadcastToUI("LOG", `🚀 ผลลัพธ์ [${platform}]: ${response?.message}`);
    return response || { success: false, message: "Adapter ไม่ตอบกลับ" };
  } catch (err) {
    const errorMsg = err.message || String(err);
    broadcastToUI("LOG", `❌ ผิดพลาด [${platform}]: ${errorMsg}`);
    return { success: false, message: errorMsg };
  }
}


// --- YouTube: อ่านรายการช่อง + สลับช่องใต้บัญชี Google ปัจจุบัน (ไม่เกี่ยวกับ Vault — ใช้เมนูบัญชีของ YouTube เอง) ---
async function youtubeTab() {
  const wins = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const tab = await chrome.tabs.create({ url: "https://www.youtube.com/", active: true, windowId: wins[0]?.id });
  await waitForTabComplete(tab.id);
  await randomDelay(1200, 1800);
  return tab;
}
// ฟังก์ชันที่รันในหน้า YouTube: เปิดเมนูบัญชี -> เข้าหน้าสลับบัญชี -> อ่าน/คลิกช่อง
async function ytMenuAction(target) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 12000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const v = fn(); if (v) return v; await sleep(300); }
    return null;
  };
  const avatar = await waitFor(() => document.querySelector("#avatar-btn, ytd-masthead #avatar-btn"));
  if (!avatar) return { success: false, message: "ไม่พบปุ่มบัญชี YouTube (อาจยังไม่ได้ล็อกอิน)" };
  avatar.click();
  // ช่องที่กำลังใช้งานอยู่ อ่านจากหัวเมนูบัญชี (ytd-active-account-header-renderer)
  const header = await waitFor(() => document.querySelector("ytd-active-account-header-renderer"));
  const currentName = (header?.querySelector("#channel-title")?.textContent || "").trim();
  const currentHandle = (header?.querySelector("#channel-handle")?.textContent || "").trim();
  const switchItem = await waitFor(() => {
    const items = [...document.querySelectorAll("ytd-multi-page-menu-renderer ytd-compact-link-renderer, ytd-multi-page-menu-renderer tp-yt-paper-item")];
    return items.find((el) => /switch account|สลับบัญชี/i.test(el.textContent || ""));
  });
  if (!switchItem) return { success: false, message: "ไม่พบเมนูสลับบัญชี" };
  switchItem.click();
  const items = await waitFor(() => {
    const list = [...document.querySelectorAll("ytd-account-item-renderer")];
    return list.length ? list : null;
  });
  if (!items) return { success: false, message: "ไม่พบรายการช่องในเมนูสลับบัญชี" };
  const read = (el) => {
    const name = (el.querySelector("#channel-title")?.textContent || "").trim();
    // handle อยู่ใน yt-formatted-string ตัวที่ขึ้นต้นด้วย @ (DOM จริงจาก DevTools)
    const texts = [...el.querySelectorAll("yt-formatted-string")].map((n) => (n.textContent || "").trim());
    const handle = texts.find((t) => t.startsWith("@")) || "";
    // ช่องที่ถูกเลือก: yt-icon#selected ไม่มี attribute hidden (ตัวอื่นมี hidden)
    const icon = el.querySelector("yt-icon#selected");
    const selected = !!icon && !icon.hasAttribute("hidden");
    return { name, handle, selected };
  };
  const channels = items.map(read).filter((c) => c.name);
  if (!target) return { success: true, current: { name: currentName, handle: currentHandle }, channels };
  const want = String(target).trim().toLowerCase();
  const match = items.find((el) => { const c = read(el); return c.name.toLowerCase() === want || c.handle.toLowerCase() === want || c.name.toLowerCase().includes(want); });
  if (!match) return { success: false, message: `ไม่พบช่อง "${target}"`, channels };
  const info = read(match);
  if (info.selected) return { success: true, already: true, channel: info, channels };
  // คลิกแล้วคืนค่าทันที ห้าม sleep ต่อในหน้านี้ — การสลับช่องทำให้หน้า reload และทำลาย script context
  (match.querySelector("tp-yt-paper-item") || match).click();
  return { success: true, switched: true, channel: info, channels };
}
async function listYouTubeChannels() {
  const tab = await youtubeTab();
  let res;
  try { [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: ytMenuAction, args: [null] }); }
  catch (e) { return { success: false, message: `ฝังสคริปต์ในหน้า YouTube ไม่สำเร็จ: ${e.message}` }; }
  const out = res?.result || { success: false, message: "อ่านรายการช่องไม่สำเร็จ" };
  // เจ้าของสั่ง: เสร็จแล้วเปิดแท็บค้างไว้เลย ไม่ปิดอัตโนมัติ
  return out;
}
async function switchYouTubeChannel(target) {
  const tab = await youtubeTab();
  let res;
  try { [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: ytMenuAction, args: [target] }); }
  catch (e) { return { success: false, message: `ฝังสคริปต์ในหน้า YouTube ไม่สำเร็จ: ${e.message}` }; }
  // ถ้าคลิกสลับไปแล้ว หน้า reload จะทำลาย context ทำให้ result หาย (undefined) — ไม่ใช่ความล้มเหลว ให้ไปตัดสินที่ขั้นตรวจยืนยันแทน
  const out = res?.result || { success: true, switched: true, channel: { name: target, handle: target }, note: "result หายเพราะหน้า reload (คาดว่าสลับแล้ว) — ตัดสินจากขั้นตรวจยืนยัน" };
  if (out.already) return out;
  if (!out.success) return out;
  // ตรวจยืนยันหลังสลับ: รอหน้าโหลดใหม่ แล้วอ่านช่องปัจจุบันซ้ำจากเมนูบัญชี — ไม่ปิดแท็บ ปล่อยค้างไว้ให้เจ้าของเห็นผล
  await waitForTabComplete(tab.id).catch(() => {});
  await randomDelay(2000, 3000);
  try {
    const [verify] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: ytMenuAction, args: [null] });
    const now = verify?.result?.channels?.find((c) => c.selected);
    out.verified_current = now?.name || null;
    out.verified = !!now && (now.name === out.channel?.name || now.handle === out.channel?.handle);
    if (!out.verified) out.message = `คลิกสลับแล้วแต่ช่องปัจจุบันที่ตรวจซ้ำคือ ${now?.name || "ไม่ทราบ"}`;
  } catch (e) { out.verified = false; out.message = `ตรวจยืนยันหลังสลับไม่สำเร็จ: ${e.message}`; }
  return out;
}

// รับคำสั่งจาก Side Panel UI
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (req.type === "GET_STATUS") {
    sendResponse({ connected: isConnected });
  } else if (req.type === "GET_LOGS") {
    sendResponse({ logs: logHistory });
  } else if (req.type === "RECONNECT") {
    connectWebSocket();
    sendResponse({ ok: true });
  } else if (req.type === "CDP_TYPE" && sender.tab?.id) {
    typeViaCDP(sender.tab.id, req.text, { clear: req.clear !== false })
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, message: err.message || String(err) }));
    return true;
    } else if (req.type === "TEST_POST") {
    handleExecutePost(req.payload).then(sendResponse);
    return true;
  }
});

connectWebSocket();
