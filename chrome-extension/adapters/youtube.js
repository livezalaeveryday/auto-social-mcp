// YouTube Studio adapter — requires adapters/common.js
(() => {
  const {
    register, waitFor, typeViaCDP, randomDelay, markUploadInput,
    deepQuery, deepQueryAll, isVisible, isEnabled, highlight, parseScheduleTime, setNativeValue,
  } = window.__AS;

  async function openUploadDialog() {
    if (deepQuery("ytcp-uploads-dialog input[type='file']") || deepQuery("#title-textarea")) return;
    const createBtn = await waitFor(
      () => deepQuery("ytcp-button#create-icon") || deepQuery("#create-icon") || deepQuery("#upload-icon"),
      20000,
      "ไม่พบปุ่ม 'สร้าง' บน YouTube Studio (อาจยังไม่ได้ล็อกอิน)"
    );
    createBtn.click();
    await randomDelay(900, 1400);

    const dialogOpen = () => deepQuery("ytcp-uploads-dialog input[type='file']") || deepQuery("#title-textarea");
    if (dialogOpen()) return;

    const UPLOAD_RE = /อัปโหลดวิดีโอ|อัปโหลดวีดิโอ|Upload videos?/i;
    const uploadItem = await waitFor(
      () =>
        dialogOpen() ||
        deepQuery('tp-yt-paper-item[test-id="upload-beta"]') ||
        deepQuery('[test-id="upload-beta"]') ||
        deepQueryAll('tp-yt-paper-item, [role="menuitem"], ytcp-text-menu [role="option"]')
          .find((el) => isVisible(el) && UPLOAD_RE.test((el.innerText || el.textContent || "").trim())) ||
        deepQuery("tp-yt-paper-item#text-item-0"),
      8000,
      "ไม่พบเมนู 'อัปโหลดวิดีโอ'"
    );
    if (uploadItem.tagName !== "INPUT" && uploadItem.id !== "title-textarea") uploadItem.click();
    await randomDelay(1000, 1600);
  }

  async function handleMonetizationIfNeeded() {
    // ปุ่มลูกศรในหน้า "การสร้างรายได้": ytcp-icon-button[aria-label*="การสร้างรายได้"] / monetization
    const trigger =
      deepQuery('ytcp-icon-button[aria-label*="การสร้างรายได้"]') ||
      deepQuery('ytcp-icon-button[aria-label*="monetization" i]') ||
      deepQuery("ytcp-video-monetization ytcp-icon-button") ||
      deepQuery("ytcp-video-monetization ytcp-dropdown-trigger");
    if (!trigger || !isVisible(trigger)) return;

    trigger.scrollIntoView({ block: "center" });
    trigger.click();
    await randomDelay(800, 1300);

    // เลือก "ปิด" / "Off" เป็นค่าเริ่มต้น
    const offRadio =
      deepQuery('tp-yt-paper-radio-button#radio-off') ||
      deepQueryAll('tp-yt-paper-radio-button, [role="radio"]').find(
        (r) => isVisible(r) && /^(ปิด|Off)$/i.test((r.innerText || r.textContent || "").trim())
      );
    if (offRadio) {
      offRadio.click();
      await randomDelay(600, 900);
    }

    const saveBtn =
      deepQuery('ytcp-video-monetization-edit-dialog #save-button') ||
      deepQueryAll('ytcp-button, button').find(
        (b) => isVisible(b) && /^(เสร็จสิ้น|Done)$/i.test((b.innerText || b.textContent || "").trim())
      );
    if (saveBtn) {
      saveBtn.click();
      await randomDelay(900, 1400);
    }
  }

  async function goToVisibilityStep() {
    for (let i = 0; i < 6; i++) {
      const done = deepQuery("#done-button");
      const pub = deepQuery('tp-yt-paper-radio-button[name="PUBLIC"]');
      if (done && isVisible(done) && pub && isVisible(pub)) break;
      await handleMonetizationIfNeeded();
      const nb = deepQuery("#next-button");
      if (!nb || !isVisible(nb)) break;
      await waitFor(() => isEnabled(nb), 30000, "ปุ่มถัดไปบน YouTube กดไม่ได้");
      nb.click();
      await randomDelay(1000, 1600);
    }
  }

  async function applySchedule(scheduleTime) {
    const dt = parseScheduleTime(scheduleTime);
    await goToVisibilityStep();

    const schedRadio = await waitFor(
      () => deepQuery("#second-container-expand-button") || deepQuery('tp-yt-paper-radio-button[name="SCHEDULE"]'),
      15000,
      "ไม่พบตัวเลือก 'ตั้งเวลา' บน YouTube Studio"
    );
    schedRadio.click();
    await randomDelay(800, 1400);

    const timeInput = deepQuery('ytcp-form-input-container#time-of-day-container input') ||
      deepQueryAll("input").find((i) => isVisible(i) && /^\d{1,2}:\d{2}/.test(i.value || ""));
    if (timeInput) {
      setNativeValue(timeInput, dt.hhMm);
      await randomDelay(500, 900);
    }
  }

  register("youtube", {
    async prepareUpload() {
      await openUploadDialog();
      const input = await waitFor(
        () => deepQuery("ytcp-uploads-dialog input[type='file']") || deepQuery("input[type='file']"),
        15000,
        "ไม่พบช่องอัปโหลดไฟล์ YouTube"
      );
      return markUploadInput(input);
    },

    async fillAndPost(req) {
      if (!req.has_media) await openUploadDialog();

      const titleBox = await waitFor(
        () => deepQuery('#title-textarea #textbox[contenteditable="true"]'),
        req.has_media ? 120000 : 90000,
        "ไม่พบช่อง Title (ส่ง media_path หรือเลือกไฟล์วิดีโอเอง)"
      );
      const descBox = await waitFor(
        () => deepQuery('#description-textarea #textbox[contenteditable="true"]'),
        15000,
        "ไม่พบช่อง Description"
      );
      await randomDelay(1000, 1600);

      const titleText = (req.title || req.content.split("\n")[0]).slice(0, 100);
      await typeViaCDP(titleBox, titleText, true);
      await randomDelay(600, 1000);
      await typeViaCDP(descBox, req.content, true);
      await randomDelay(600, 1000);

      // "ไม่ได้สร้างมาเพื่อเด็ก" (จำเป็นก่อนกดถัดไป)
      const notForKids = deepQuery('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]');
      if (notForKids && notForKids.getAttribute("aria-checked") !== "true") {
        notForKids.click();
        await randomDelay(600, 1000);
      }

      const isSchedule = req.publish_type === "schedule" && !!req.schedule_time;
      if (isSchedule) {
        await applySchedule(req.schedule_time);
        const doneBtn = await waitFor(() => deepQuery("#done-button"), 10000, "ไม่พบปุ่มตั้งเวลาบน YouTube");
        if (req.mode !== "full_auto") {
          highlight(doneBtn);
          return {
            success: true,
            status: "ready_for_review",
            message: `ตั้งเวลาโพสต์ YouTube (${req.schedule_time}) แล้ว (Semi-Auto) รอคุณตรวจวันเวลาและกดตั้งเวลา`,
          };
        }
        await waitFor(() => isEnabled(doneBtn), 300000, "ปุ่มตั้งเวลา YouTube ยังกดไม่ได้");
        doneBtn.click();
        return { success: true, status: "scheduled", message: `ตั้งเวลาเผยแพร่ YouTube (${req.schedule_time}) เรียบร้อยแล้ว (Full Auto)` };
      }

      const nextBtn = deepQuery("#next-button");
      if (req.mode !== "full_auto") {
        if (nextBtn) highlight(nextBtn);
        return {
          success: true,
          status: "ready_for_review",
          message: "กรอก Title/Description บน YouTube Studio แล้ว (Semi-Auto) รอคุณตรวจและกดถัดไป/เผยแพร่",
        };
      }

      await goToVisibilityStep();
      const publicRadio = await waitFor(() => deepQuery('tp-yt-paper-radio-button[name="PUBLIC"]'), 15000, "ไม่พบตัวเลือก 'สาธารณะ'");
      publicRadio.click();
      await randomDelay(800, 1400);
      const doneBtn = await waitFor(() => deepQuery("#done-button"), 10000, "ไม่พบปุ่มเผยแพร่");
      await waitFor(() => isEnabled(doneBtn), 300000, "ปุ่มเผยแพร่ YouTube ยังกดไม่ได้ (อาจกำลังประมวลผลวิดีโอ)");
      doneBtn.click();
      return { success: true, status: "posted", message: "กดเผยแพร่ลง YouTube เรียบร้อยแล้ว (Full Auto)" };
    },
  });
})();
