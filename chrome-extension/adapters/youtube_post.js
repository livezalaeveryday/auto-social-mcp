// YouTube Community Post adapter — requires adapters/common.js
(() => {
  const {
    register, waitFor, typeViaCDP, typeSmart, randomDelay, finish, markUploadInput,
    deepQuery, deepQueryAll, isVisible, findButtonByText, parseScheduleTime, setNativeValue,
  } = window.__AS;

  const TEXTBOX_SEL = [
    'ytd-backstage-post-dialog-renderer #contenteditable-root',
    'ytd-backstage-post-dialog-renderer [contenteditable="true"]',
    'ytd-backstage-post-dialog-renderer textarea',
    'ytd-commentbox #contenteditable-root',
    '#contenteditable-root[contenteditable="true"]',
    'tp-yt-iron-autogrow-textarea textarea',
  ].join(", ");

  const findTextbox = () =>
    deepQueryAll(TEXTBOX_SEL).find((el) => isVisible(el)) ||
    deepQueryAll('[contenteditable="true"], textarea').find(
      (el) => isVisible(el) && !el.closest("ytd-searchbox, #search-form") && (el.getBoundingClientRect().height >= 24)
    ) ||
    null;

  async function openPostComposer() {
    if (findTextbox()) return findTextbox();

    // คลิกปุ่ม "+ สร้าง" / "Create" มุมขวาบนของ YouTube
    const createBtn = await waitFor(
      () =>
        deepQuery('button[aria-label="สร้าง"], button[aria-label="Create"]') ||
        deepQuery('ytd-topbar-menu-button-renderer button[aria-label*="สร้าง"], ytd-topbar-menu-button-renderer button[aria-label*="Create"]'),
      15000,
      "ไม่พบปุ่ม '+ สร้าง' บน YouTube (อาจยังไม่ได้ล็อกอิน)"
    );
    createBtn.click();
    await randomDelay(800, 1300);

    // คลิกเมนู "สร้างโพสต์" / "Create post"
    const postItem = await waitFor(
      () =>
        deepQueryAll('a, ytd-compact-link-renderer, tp-yt-paper-item').find(
          (el) => isVisible(el) && /^(สร้างโพสต์|Create post)$/i.test((el.innerText || el.textContent || "").trim())
        ),
      8000,
      "ไม่พบเมนู 'สร้างโพสต์' บน YouTube (ช่องอาจยังไม่เปิดฟีเจอร์โพสต์ชุมชน)"
    );
    const link = postItem.tagName === "A" ? postItem : postItem.querySelector("a");
    (link || postItem).click();
    await randomDelay(2500, 3500);

    // ถ้ายังไม่ย้ายไปหน้า /posts ให้ลองคลิกกล่อง placeholder เพื่อเปิดช่องพิมพ์ (หรือแจ้ง URL ปัจจุบัน)
    return waitFor(findTextbox, 20000, `ไม่พบกล่องเขียนโพสต์บน YouTube Community (URL: ${location.href})`);
  }

  async function applySchedule(scheduleTime) {
    const dt = parseScheduleTime(scheduleTime);
    // ปุ่มลูกศร ⌄ ข้างปุ่ม "โพสต์" ใน ytd-backstage-post-dialog-renderer
    const postBtn =
      deepQuery('ytd-backstage-post-dialog-renderer #submit-button button') ||
      findButtonByText(["โพสต์", "Post"], document, "button");
    const submitRow = postBtn?.closest('#buttons, #submit-button-container, ytd-backstage-post-dialog-renderer') || document;
    const arrowBtn =
      deepQuery('ytd-backstage-post-dialog-renderer #schedule-button button, ytd-backstage-post-dialog-renderer #schedule-button') ||
      deepQuery('ytd-backstage-post-dialog-renderer ytd-menu-renderer button') ||
      deepQuery('button[aria-label*="กำหนดเวลา"], button[aria-label*="ตั้งเวลา"], button[aria-label*="Schedule"], button[aria-label*="ตัวเลือกเพิ่มเติม"], button[aria-label*="More options"]') ||
      [...submitRow.querySelectorAll("button")].find((b) => isVisible(b) && b !== postBtn && !(b.innerText || "").trim());

    if (!arrowBtn) throw new Error("ไม่พบปุ่มตั้งเวลาใน YouTube Community Post");
    arrowBtn.click();
    await randomDelay(800, 1200);

    const schedItem = await waitFor(
      () =>
        deepQueryAll('tp-yt-paper-item[role="menuitem"], tp-yt-paper-item, [role="menuitem"]').find(
          (el) => isVisible(el) && /(ตั้งเวลาโพสต์|กำหนดเวลาโพสต์|Schedule post)/i.test((el.innerText || el.textContent || "").trim())
        ),
      6000,
      "ไม่พบเมนู 'ตั้งเวลาโพสต์'"
    );
    schedItem.click();
    await randomDelay(900, 1400);

    // หาตัวเลือกเวลา (เช่น "12:00 AM" หรือ "00:00") — ไม่จำกัดแค่ <input> เพราะ YouTube ใช้ dropdown/button
    const timeRe = /^\d{1,2}:\d{2}(\s*(AM|PM))?$/i;
    const findTimeControl = () => {
      const inputs = deepQueryAll("input").filter((i) => isVisible(i) && i.type !== "file");
      const inp = inputs.find((i) => timeRe.test((i.value || "").trim()));
      if (inp) return inp.closest("tp-yt-paper-dropdown-menu, yt-dropdown-menu, ytcp-text-dropdown-trigger, [role='combobox']") || inp;

      const els = deepQueryAll("tp-yt-paper-dropdown-menu, yt-dropdown-menu, ytcp-dropdown-trigger, [role='combobox'], tp-yt-paper-button, button, [role='button']");
      // หาตัวที่ข้อความตรงกับรูปแบบเวลา (ความยาวสั้น เพื่อไม่ให้ไปจับ container ใหญ่)
      const exact = els.find((el) => {
        if (!isVisible(el)) return false;
        const t = (el.innerText || el.textContent || "").trim();
        return t.length > 0 && t.length <= 20 && timeRe.test(t);
      });
      if (exact) return exact;

      // Fallback: leaf element ที่มีข้อความ 12:00 AM แล้วขึ้นไปหาตัวที่คลิกได้
      const leaf = deepQueryAll("yt-formatted-string, span, div").find((el) => {
        if (!isVisible(el) || el.children.length > 0) return false;
        const t = (el.innerText || el.textContent || "").trim();
        return timeRe.test(t);
      });
      return leaf?.closest("button, [role='button'], tp-yt-paper-dropdown-menu, yt-dropdown-menu, tp-yt-paper-button") || leaf || null;
    };

    const timeCtrl = findTimeControl();
    if (!timeCtrl) {
      throw new Error("ไม่พบช่องเลือกเวลา (Time Dropdown) ใน YouTube Community Post");
    }

    timeCtrl.scrollIntoView({ block: "center" });
    const clickTarget =
      timeCtrl.querySelector?.("#trigger, .dropdown-trigger, button, tp-yt-paper-icon-button, yt-icon") ||
      timeCtrl.shadowRoot?.querySelector?.("#trigger, .dropdown-trigger, button, tp-yt-paper-icon-button") ||
      timeCtrl;
    clickTarget.click();
    await randomDelay(800, 1200);

    const parseTimeText = (txt) => {
      const m = txt.trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
      if (!m) return null;
      let h = parseInt(m[1], 10);
      const min = parseInt(m[2], 10);
      const ap = m[3]?.toUpperCase();
      if (ap === "PM" && h < 12) h += 12;
      if (ap === "AM" && h === 12) h = 0;
      return h * 60 + min;
    };

    const getTimeOptions = () =>
      deepQueryAll('tp-yt-paper-item, ytd-menu-service-item-renderer, [role="option"], [role="menuitem"]')
        .filter((el) => isVisible(el))
        .map((el) => ({ el, text: (el.innerText || el.textContent || "").trim(), mins: parseTimeText(el.innerText || el.textContent || "") }))
        .filter((o) => o.mins !== null);

    const options = await waitFor(
      () => {
        const list = getTimeOptions();
        return list.length > 1 ? list : null;
      },
      5000,
      `เปิด Dropdown เวลาไม่สำเร็จ (ctrl=${timeCtrl.tagName})`
    );

    const targetMins = dt.hour * 60 + dt.minute;
    options.sort((a, b) => Math.abs(a.mins - targetMins) - Math.abs(b.mins - targetMins));
    const best = options[0];

    best.el.scrollIntoView({ block: "center" });
    best.el.click();
    await randomDelay(600, 900);
  }

  register("youtube_post", {
    async prepareUpload() {
      await openPostComposer();
      const findInput = () =>
        deepQuery('ytd-backstage-post-dialog-renderer input[type="file"]') ||
        deepQuery('input[type="file"]');

      if (!findInput()) {
        const imgBtn =
          deepQuery('button[aria-label*="รูปภาพ"], button[aria-label*="Image"]') ||
          findButtonByText(["รูปภาพ", "Image"], document, "button, yt-button-renderer");
        if (imgBtn) {
          imgBtn.click();
          await randomDelay(800, 1300);
        }
      }
      const input = await waitFor(findInput, 10000, "ไม่พบช่องแนบรูปภาพใน YouTube Community Post");
      return markUploadInput(input);
    },

    async fillAndPost(req) {
      const textbox = await openPostComposer();
      if (req.has_media) await randomDelay(2000, 3000);
      await typeSmart(textbox, req.content);

      const isSchedule = req.publish_type === "schedule" && !!req.schedule_time;
      if (isSchedule) await applySchedule(req.schedule_time);

      const postBtn = await waitFor(
        () =>
          deepQuery('ytd-backstage-post-dialog-renderer #submit-button button') ||
          findButtonByText(["โพสต์", "Post", "กำหนดเวลา", "Schedule"], document, "button"),
        15000,
        "ไม่พบปุ่มโพสต์ใน YouTube Community Post"
      );
      const label = isSchedule ? `YouTube Post (ตั้งเวลา ${req.schedule_time})` : "YouTube Post";
      return finish(postBtn, req.mode, label);
    },
  });
})();
