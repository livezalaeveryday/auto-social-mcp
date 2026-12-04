// Shared helpers for every platform adapter (injected before each adapter file)
if (!window.__AS) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const randomDelay = (min = 600, max = 1800) =>
    sleep(Math.floor(Math.random() * (max - min + 1)) + min);

  // querySelectorAll that also walks into open shadow roots
  function deepQueryAll(selector, root = document) {
    const out = [...root.querySelectorAll(selector)];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;
    while (node) {
      if (node.shadowRoot) out.push(...deepQueryAll(selector, node.shadowRoot));
      node = walker.nextNode();
    }
    return out;
  }
  const deepQuery = (selector, root = document) => deepQueryAll(selector, root)[0] || null;

  const isVisible = (el) => !!el && el.getClientRects().length > 0;
  const isEnabled = (el) =>
    !!el && !el.disabled && el.getAttribute("aria-disabled") !== "true" &&
    el.getAttribute("data-disabled") !== "true";

  async function waitFor(fn, timeout, errMsg) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(400);
    }
    throw new Error(errMsg);
  }

  // ล้างข้อความใน contenteditable ผ่าน execCommand ให้ editor (Draft.js ฯลฯ) รับรู้
  async function clearEditable(el) {
    el.focus();
    await sleep(150);
    for (let i = 0; i < 4 && (el.innerText || el.value || "").trim(); i++) {
      document.execCommand("selectAll", false, null);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(200);
      document.execCommand("delete", false, null);
      await sleep(250);
    }
  }

  // พิมพ์ข้อความแบบ trusted input ผ่าน CDP (background.js) — ปลอดภัยกับทุก editor (Draft.js, Lexical, Polymer ฯลฯ)
  async function typeViaCDP(el, text, clear = true) {
    el.scrollIntoView({ block: "center" });
    el.click();
    el.focus();
    await randomDelay(500, 900);
    const res = await chrome.runtime.sendMessage({ type: "CDP_TYPE", text, clear });
    if (!res?.success) throw new Error(`พิมพ์ข้อความผ่าน CDP ไม่สำเร็จ: ${res?.message || "ไม่มีการตอบกลับ"}`);
    await randomDelay(500, 900);
  }

  // แปลง ISO 8601 (เช่น "2026-12-05T18:00:00+07:00") เป็นค่าวัน/เวลาท้องถิ่นที่ใช้งานง่าย
  function parseScheduleTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) throw new Error(`รูปแบบ schedule_time ไม่ถูกต้อง: ${iso}`);
    const pad = (n) => String(n).padStart(2, "0");
    return {
      date: d,
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      yyyyMmDd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      hhMm: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      ddMmYyyy: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
    };
  }

  // ตั้งค่า <input> หรือ <select> ให้ React/Polymer รับรู้
  function setNativeValue(el, value) {
    const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Paste via ClipboardEvent (avoids Thai/emoji duplication), fallback to insertText
  async function fillText(el, text) {
    el.focus();
    await sleep(150);

    // ล้างข้อความเดิม (เช่นชื่อไฟล์ที่ TikTok/YouTube ใส่ให้) ก่อนวาง
    // ต้องลบผ่าน execCommand("delete") เพื่อให้ Draft.js / editor รับรู้ ไม่ใช่แค่ selectAll
    for (let i = 0; i < 3 && (el.innerText || el.value || "").trim(); i++) {
      document.execCommand("selectAll", false, null);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(200);
      document.execCommand("delete", false, null);
      await sleep(250);
    }

    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await randomDelay(800, 1400);

    // ตรวจผลลัพธ์: ถ้าข้อความไม่ครบ/ไม่ตรง (เช่น Draft.js ของ TikTok รับ paste ไม่หมด) ล้างแล้วใช้ insertText แทน
    const norm = (s) => (s || "").replace(/\s+/g, "");
    const current = () => el.innerText || el.value || "";
    if (norm(current()) !== norm(text)) {
      for (let i = 0; i < 3 && current().trim(); i++) {
        document.execCommand("selectAll", false, null);
        await sleep(200);
        document.execCommand("delete", false, null);
        await sleep(250);
      }
      el.focus();
      document.execCommand("insertText", false, text);
      await randomDelay(500, 800);
    }
  }

  // พิมพ์แบบ Extension ล้วนก่อน (ไม่มีแถบแจ้งเตือน debugger) ถ้าข้อความเข้าไม่ครบจึงค่อย fallback ไป CDP
  async function typeSmart(el, text) {
    await fillText(el, text);
    const norm = (s) => (s || "").replace(/\s+/g, "");
    const current = el.innerText || el.value || "";
    if (norm(current) !== norm(text)) {
      await typeViaCDP(el, text, true);
    }
  }

  function highlight(el) {
    el.style.outline = "4px solid #22c55e";
    el.style.outlineOffset = "3px";
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // Last visible button whose visible text is exactly one of `texts`
  function findButtonByText(texts, root = document, sel = '[role="button"], button') {
    const list = [...root.querySelectorAll(sel)].filter(
      (b) => isVisible(b) && texts.includes((b.innerText || b.textContent || "").trim())
    );
    return list[list.length - 1] || null;
  }

  // Mark a file input so background.js can locate it through CDP
  function markUploadInput(input) {
    document.querySelectorAll('[data-as-upload="1"]').forEach((el) => el.removeAttribute("data-as-upload"));
    input.setAttribute("data-as-upload", "1");
    return { success: true, selector: 'input[data-as-upload="1"]' };
  }

  // semi_auto: highlight & stop. full_auto: wait until enabled then click.
  async function finish(postBtn, mode, label, enableTimeout = 180000, hasMedia = false) {
    if (mode === "full_auto") {
      await waitFor(() => isEnabled(postBtn), enableTimeout, `ปุ่มโพสต์ ${label} ยังกดไม่ได้ (อาจกำลังอัปโหลดไฟล์)`);
      // เจ้าของสั่ง: ช้าลงหน่อย — ห้ามกดโพสต์ขณะที่สื่อยังโหลดไม่เสร็จ (เฉพาะงานมีสื่อแนบเท่านั้น)
      // หมายเหตุ: วงแหวนนับตัวอักษรของ X ก็เป็น role=progressbar แต่ขนาดเล็ก ~20px และอยู่ถาวร ห้ามนับรวม ไม่งั้นจะรอไม่มีวันจบ
      if (hasMedia) {
        const uploadStart = Date.now();
        while (Date.now() - uploadStart < 90000) {
          const uploading = deepQueryAll('[role="progressbar"], progress').some((el) => {
            if (!isVisible(el)) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 60 || r.height >= 60;
          });
          if (!uploading) break;
          await sleep(800);
        }
      }
      // เว้นจังหวะให้ภาพตัวอย่าง/พรีวิวลิงก์เรนเดอร์นิ่งก่อนกดจริง
      await randomDelay(3000, 5000);
      if (!isEnabled(postBtn)) await waitFor(() => isEnabled(postBtn), 30000, `ปุ่มโพสต์ ${label} กลับไปกดไม่ได้ก่อนโพสต์`);
      postBtn.click();
      return { success: true, status: "posted", message: `กดโพสต์ลง ${label} เรียบร้อยแล้ว (Full Auto)` };
    }
    highlight(postBtn);
    return {
      success: true,
      status: "ready_for_review",
      message: `กรอกโพสต์ ${label} เรียบร้อยแล้ว (Semi-Auto) รอคุณตรวจและกดโพสต์`,
    };
  }

  // Register message handlers once per adapter per tab
  function register(name, handlers) {
    const flag = "__as_registered_" + name;
    if (window[flag]) return;
    window[flag] = true;
    let busy = false;
    chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
      const h =
        req.action === "PREPARE_UPLOAD" ? handlers.prepareUpload :
        req.action === "FILL_AND_POST" ? handlers.fillAndPost : null;
      if (!h) return;
      if (busy) {
        sendResponse({ success: false, message: "กำลังประมวลผลคำสั่งก่อนหน้าอยู่" });
        return;
      }
      busy = true;
      Promise.resolve()
        .then(() => h(req))
        .then(sendResponse, (err) => sendResponse({ success: false, message: err?.message || String(err) }))
        .finally(() => { busy = false; });
      return true;
    });
  }

  window.__AS = {
    sleep, randomDelay, deepQuery, deepQueryAll, isVisible, isEnabled, waitFor, clearEditable,
    typeViaCDP, parseScheduleTime, setNativeValue,
    fillText, typeSmart, highlight, findButtonByText, markUploadInput, finish, register,
  };
}
