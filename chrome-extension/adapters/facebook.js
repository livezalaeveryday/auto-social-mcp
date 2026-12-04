// Facebook adapter — requires adapters/common.js
(() => {
  const {
    register, waitFor, typeViaCDP, typeSmart, randomDelay, finish, markUploadInput,
    isVisible, findButtonByText, parseScheduleTime, setNativeValue,
  } = window.__AS;

  const TEXTBOX_SEL = 'div[role="dialog"] div[contenteditable="true"][role="textbox"], div[contenteditable="true"][role="textbox"]';
  const TRIGGER_RE = /คิดอะไรอยู่|on your mind|เขียนอะไรบางอย่าง|Write something/i;
  const MEDIA_BTN_RE = /รูปภาพ\/วิดีโอ|Photo\/video|เพิ่มรูปภาพหรือวิดีโอ/i;

  const composerDialog = () =>
    [...document.querySelectorAll('div[role="dialog"]')].find((d) => d.querySelector('div[contenteditable="true"][role="textbox"]')) || null;

  const findTrigger = () => {
    const byLabel = [...document.querySelectorAll('[role="button"][aria-label]')]
      .find((el) => TRIGGER_RE.test(el.getAttribute("aria-label")));
    if (byLabel) return byLabel;
    return [...document.querySelectorAll('[role="button"]')]
      .find((el) => TRIGGER_RE.test(el.textContent || "") && (el.textContent || "").length < 120);
  };

  async function openComposer() {
    for (let i = 0; i < 3 && !document.querySelector(TEXTBOX_SEL); i++) {
      const trigger = await waitFor(findTrigger, 10000, "ไม่พบปุ่ม 'คุณคิดอะไรอยู่' (อาจยังไม่ได้ล็อกอิน Facebook)");
      trigger.click();
      await randomDelay(1500, 2200);
    }
    return waitFor(() => document.querySelector(TEXTBOX_SEL), 15000, "เปิดกล่องสร้างโพสต์ Facebook ไม่สำเร็จ");
  }

  function findPostButton(isSchedule) {
    const dialog = composerDialog() || document;
    if (isSchedule) {
      return (
        findButtonByText(["กำหนดเวลา", "Schedule", "บันทึก", "Save"], dialog, '[role="button"], button') ||
        findButtonByText(["โพสต์", "Post"], dialog, '[role="button"], button')
      );
    }
    return (
      findButtonByText(["โพสต์", "Post"], dialog, '[role="button"], button') ||
      findButtonByText(["ถัดไป", "Next"], dialog, '[role="button"], button')
    );
  }

  async function applySchedule(scheduleTime) {
    const dt = parseScheduleTime(scheduleTime);
    const dialog = composerDialog() || document;
    const schedBtn = findButtonByText(["กำหนดเวลา", "Schedule"], dialog, '[role="button"], button');
    if (!schedBtn) {
      throw new Error("ไม่พบปุ่ม 'กำหนดเวลา' บนหน้าสร้างโพสต์ Facebook");
    }
    schedBtn.click();
    await randomDelay(1000, 1600);

    // กรอก input วันที่/เวลา ในหน้าตั้งเวลาของ Facebook (ถ้ามี)
    const inputs = [...document.querySelectorAll('input')].filter(isVisible);
    const dateInput = inputs.find((i) => i.type === "date" || /date|วันที่/i.test(i.getAttribute("aria-label") || i.placeholder || ""));
    const timeInput = inputs.find((i) => i.type === "time" || /time|เวลา/i.test(i.getAttribute("aria-label") || i.placeholder || ""));

    if (dateInput) {
      setNativeValue(dateInput, dateInput.type === "date" ? dt.yyyyMmDd : dt.ddMmYyyy);
      await randomDelay(400, 700);
    }
    if (timeInput) {
      setNativeValue(timeInput, dt.hhMm);
      await randomDelay(400, 700);
    }
  }

  register("facebook", {
    async prepareUpload() {
      await openComposer();
      const dialog = composerDialog() || document;
      const findInput = () => dialog.querySelector('input[type="file"]');

      if (!findInput()) {
        const mediaBtn = [...dialog.querySelectorAll('[role="button"], [aria-label]')]
          .find((el) => isVisible(el) && MEDIA_BTN_RE.test(el.getAttribute("aria-label") || el.textContent || ""));
        if (mediaBtn) {
          await randomDelay(600, 1200);
          mediaBtn.click();
        }
      }
      const input = await waitFor(findInput, 10000, "ไม่พบช่องแนบรูป/วิดีโอใน Facebook");
      return markUploadInput(input);
    },

    async fillAndPost(req) {
      const textbox = await openComposer();

      // รอให้สื่อโหลดตัวอย่างเสร็จก่อนพิมพ์
      if (req.has_media) {
        await randomDelay(2500, 3500);
      }

      await typeSmart(textbox, req.content);

      const isSchedule = req.publish_type === "schedule" && !!req.schedule_time;
      if (isSchedule) {
        await applySchedule(req.schedule_time);
      }

      const postBtn = await waitFor(() => findPostButton(isSchedule), 15000, "ไม่พบปุ่มโพสต์ Facebook");
      const label = isSchedule ? `Facebook (ตั้งเวลา ${req.schedule_time})` : "Facebook";
      return finish(postBtn, req.mode, label, 180000, !!req.has_media);
    },
  });
})();
