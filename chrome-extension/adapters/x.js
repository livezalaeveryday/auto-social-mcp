// X (Twitter) adapter — requires adapters/common.js
(() => {
  const { register, waitFor, typeViaCDP, typeSmart, randomDelay, finish, markUploadInput, parseScheduleTime, setNativeValue } = window.__AS;

  async function applySchedule(scheduleTime) {
    const dt = parseScheduleTime(scheduleTime);
    const schedBtn = await waitFor(
      () => document.querySelector('[data-testid="scheduleOption"]'),
      10000,
      "ไม่พบปุ่มตั้งเวลาบน X (scheduleOption)"
    );
    schedBtn.click();
    await randomDelay(800, 1400);

    const dialog = await waitFor(
      () => document.querySelector('[data-testid="scheduledConfirmationPrimaryAction"]')?.closest('div[role="dialog"]') || document.querySelector('div[role="dialog"]'),
      10000,
      "ไม่พบหน้าต่างตั้งเวลาของ X"
    );

    const selects = [...dialog.querySelectorAll("select")];
    // X เรียง select: [Month (1-12), Day (1-31), Year, Hour, Minute, (AM/PM ถ้ามี)]
    const setByLabelOrIndex = (re, idx, val) => {
      const sel = selects.find((s) => re.test(s.getAttribute("aria-label") || "")) || selects[idx];
      if (!sel) return;
      const opt = [...sel.options].find((o) => o.value === String(val) || o.value === String(val).padStart(2, "0"));
      if (opt) setNativeValue(sel, opt.value);
    };

    const hasAmPm = selects.some((s) => /AM|PM/i.test(s.textContent || ""));
    const hour12 = dt.hour % 12 || 12;
    const amPm = dt.hour >= 12 ? "pm" : "am";

    setByLabelOrIndex(/month|เดือน/i, 0, dt.month);
    await randomDelay(250, 450);
    setByLabelOrIndex(/day|วัน/i, 1, dt.day);
    await randomDelay(250, 450);
    setByLabelOrIndex(/year|ปี/i, 2, dt.year);
    await randomDelay(250, 450);
    setByLabelOrIndex(/hour|ชั่วโมง/i, 3, hasAmPm ? hour12 : dt.hour);
    await randomDelay(250, 450);
    setByLabelOrIndex(/minute|นาที/i, 4, dt.minute);
    if (hasAmPm) {
      await randomDelay(250, 450);
      setByLabelOrIndex(/am|pm/i, 5, amPm);
    }

    await randomDelay(600, 1000);
    const confirmBtn = await waitFor(
      () => document.querySelector('[data-testid="scheduledConfirmationPrimaryAction"]'),
      8000,
      "ไม่พบปุ่มยืนยันเวลาบน X"
    );
    confirmBtn.click();
    await randomDelay(800, 1400);
  }

  register("x", {
    async prepareUpload() {
      const input = await waitFor(
        () => document.querySelector('input[data-testid="fileInput"]') || document.querySelector('input[type="file"]'),
        15000,
        "ไม่พบช่องแนบไฟล์บน X (อาจยังไม่ได้ล็อกอิน)"
      );
      return markUploadInput(input);
    },

    async fillAndPost(req) {
      // รอให้สื่ออัปโหลด/แสดงตัวอย่างเสร็จก่อนพิมพ์
      if (req.has_media) {
        await waitFor(
          () => document.querySelector('[data-testid="attachments"]'),
          60000,
          "ไฟล์แนบไม่ปรากฏบน X ภายใน 60 วินาที"
        );
        await randomDelay(1000, 1800);
      }

      const textbox = await waitFor(
        () => document.querySelector('[data-testid="tweetTextarea_0"]'),
        15000,
        "ไม่พบกล่องข้อความ X (อาจยังไม่ได้ล็อกอิน)"
      );
      await typeSmart(textbox, req.content);

      if (req.publish_type === "schedule" && req.schedule_time) {
        await applySchedule(req.schedule_time);
      }

      const postBtn = await waitFor(
        () => document.querySelector('[data-testid="tweetButton"]'),
        15000,
        "ไม่พบปุ่ม Post บน X"
      );
      const label = req.publish_type === "schedule" ? `X (ตั้งเวลา ${req.schedule_time})` : "X";
      return finish(postBtn, req.mode, label, 180000, !!req.has_media);
    },
  });
})();
