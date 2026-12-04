// TikTok Studio adapter — requires adapters/common.js
(() => {
  const {
    register, waitFor, typeViaCDP, randomDelay, finish, markUploadInput,
    deepQuery, deepQueryAll, isVisible, parseScheduleTime, setNativeValue,
  } = window.__AS;

  const CAPTION_SEL = [
    '[data-e2e="caption_container"] [contenteditable="true"]',
    '.caption-editor [contenteditable="true"]',
    'div.public-DraftEditor-content[contenteditable="true"]',
  ].join(", ");

  const ERROR_RE = /เกิดข้อผิดพลาด|Something went wrong/i;
  const UPLOADED_RE = /อัปโหลดแล้ว|Uploaded/i;
  const pageErrored = () =>
    [...document.querySelectorAll("h1, h2, h3, div, p")].some(
      (el) => isVisible(el) && el.children.length === 0 && ERROR_RE.test(el.textContent || "")
    ) && !deepQuery(CAPTION_SEL);

  const isUploadComplete = () =>
    [...document.querySelectorAll("span, div, p")].some(
      (el) => isVisible(el) && el.children.length === 0 && UPLOADED_RE.test((el.textContent || "").trim())
    );

  function findPostButton(isSchedule) {
    const byE2E = deepQuery('button[data-e2e="post_video_button"]');
    if (byE2E && isVisible(byE2E)) return byE2E;
    const targets = isSchedule ? ["ตั้งเวลา", "Schedule", "โพสต์", "Post"] : ["โพสต์", "Post"];
    const list = deepQueryAll("button").filter((b) => {
      const t = (b.innerText || b.textContent || "").trim();
      return isVisible(b) && targets.includes(t) && !b.closest("nav, aside, a, [class*='sidebar' i], [class*='SideNav' i]");
    });
    return list[list.length - 1] || null;
  }

  async function applySchedule(scheduleTime) {
    const dt = parseScheduleTime(scheduleTime);
    // คลิก radio "ตั้งเวลา" / "Schedule"
    const schedLabel = await waitFor(
      () =>
        deepQueryAll('label, input[type="radio"], [role="radio"]').find((el) =>
          isVisible(el) && /^(ตั้งเวลา|Schedule)$/i.test((el.innerText || el.textContent || "").trim())
        ),
      10000,
      "ไม่พบตัวเลือก 'ตั้งเวลา' บน TikTok Studio"
    );
    schedLabel.scrollIntoView({ block: "center" });
    schedLabel.click();
    await randomDelay(800, 1400);

    // กรอกช่องวัน/เวลาที่ปรากฏขึ้นมา
    const inputs = deepQueryAll("input").filter((i) => isVisible(i) && i.type !== "file" && i.type !== "radio" && i.type !== "checkbox");
    const dateInput = inputs.find((i) => i.type === "date" || /^\d{4}-\d{2}-\d{2}$/.test(i.value || ""));
    const timeInput = inputs.find((i) => i.type === "time" || /^\d{2}:\d{2}/.test(i.value || ""));

    if (dateInput) {
      setNativeValue(dateInput, dt.yyyyMmDd);
      await randomDelay(400, 700);
    }
    if (timeInput) {
      setNativeValue(timeInput, dt.hhMm);
      await randomDelay(400, 700);
    }
  }

  register("tiktok", {
    async prepareUpload() {
      if (pageErrored()) throw new Error("TikTok Studio แสดงหน้า 'เกิดข้อผิดพลาด' (ลองรีเฟรช หรือรอสักครู่ก่อนอัปโหลดซ้ำ)");
      const input = await waitFor(
        () => deepQuery('input[type="file"][accept*="video"]') || deepQuery('input[type="file"]'),
        20000,
        "ไม่พบช่องอัปโหลดวิดีโอ TikTok (อาจยังไม่ได้ล็อกอิน)"
      );
      return markUploadInput(input);
    },

    async fillAndPost(req) {
      const timeout = req.has_media ? 180000 : 90000;

      if (req.has_media) {
        await waitFor(
          () => {
            if (pageErrored()) throw new Error("TikTok Studio แสดงหน้า 'เกิดข้อผิดพลาด' ระหว่างอัปโหลด (รอสักครู่แล้วลองใหม่)");
            return isUploadComplete();
          },
          300000,
          "รอ TikTok อัปโหลดวิดีโอไม่เสร็จภายใน 5 นาที"
        );
      }

      const captionBox = await waitFor(
        () => {
          if (pageErrored()) throw new Error("TikTok Studio แสดงหน้า 'เกิดข้อผิดพลาด' ระหว่างอัปโหลด (รอสักครู่แล้วลองใหม่)");
          return deepQuery(CAPTION_SEL);
        },
        timeout,
        req.has_media
          ? "ไม่พบช่องแคปชัน TikTok หลังอัปโหลดไฟล์"
          : "ไม่พบช่องแคปชัน TikTok (ส่ง media_path หรือลากไฟล์วิดีโอลงหน้าเว็บ)"
      );
      await randomDelay(800, 1400);
      await typeViaCDP(captionBox, req.content, true);

      const got = (captionBox.innerText || "").replace(/\s+/g, "");
      if (!got.includes(req.content.replace(/\s+/g, "").slice(0, 10))) {
        throw new Error(`กรอกแคปชัน TikTok ไม่ครบ (ได้: "${(captionBox.innerText || "").trim().slice(0, 60)}")`);
      }

      const isSchedule = req.publish_type === "schedule" && !!req.schedule_time;
      if (isSchedule) {
        await applySchedule(req.schedule_time);
      }

      const postBtn = await waitFor(() => findPostButton(isSchedule), 30000, "ไม่พบปุ่มโพสต์ในฟอร์ม TikTok");
      const label = isSchedule ? `TikTok (ตั้งเวลา ${req.schedule_time})` : "TikTok";
      return finish(postBtn, req.mode, label, 300000);
    },
  });
})();
