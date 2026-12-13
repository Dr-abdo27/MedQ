// Student profile page and the dashboard/progress numbers.

import { db } from "./config.js";
import { $, esc, say, state, t } from "./core.js";
import { setLanguage } from "./ui.js";
import { forgetProfile, getMyProfile } from "./perf.js";

export async function initProfile() {
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user;
  if (!user) return;
  // The shell already read this row; the shared read hands it over instead of
  // asking Supabase a second time for the same profile.
  const p = await getMyProfile();
  let avatarPath = p?.avatar_path || null;
  if ($("removeAvatar")) $("removeAvatar").hidden = !avatarPath;
  if (p?.preferred_language) setLanguage(p.preferred_language);
  if ($("profileFullName")) $("profileFullName").value = p?.full_name || user.user_metadata?.full_name || "";
  if ($("profileEmailInput")) $("profileEmailInput").value = user.email || "";
  const semesterLabel =
    state.semesters.find((x) => x.id === p?.semester_id)?.name || t("غير محدد", "Not set");
  if ($("profileSemester")) $("profileSemester").value = semesterLabel;
  if ($("studentSemesterLabel")) $("studentSemesterLabel").textContent = semesterLabel;
  const avatar = $("profileAvatarLarge");
  if (avatar) {
    avatar.textContent = (p?.full_name || "S").slice(0, 1).toUpperCase();
    if (p?.avatar_path) {
      const { data } = await db.storage.from("medq-avatars").createSignedUrl(p.avatar_path, 3600);
      if (data?.signedUrl) {
        avatar.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
        const top = document.querySelector(".top-actions .avatar.small");
        if (top) top.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
        const mini = $("profileAvatar");
        if (mini) mini.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
      }
    }
  }
  $("saveProfile")?.addEventListener("click", async () => {
    const full_name = $("profileFullName").value.trim();
    if (!full_name) {
      say("profileMessage", "اكتب الاسم.", true);
      return;
    }
    const { error } = await db.from("profiles").update({ full_name }).eq("id", user.id);
    if (error) {
      say("profileMessage", error.message, true);
      return;
    }
    forgetProfile();
    document.getElementById("profileName").textContent = full_name;
    if (!avatarPath) {
      document.getElementById("profileAvatar").textContent = full_name[0].toUpperCase();
      const topAvatar = document.querySelector(".top-actions .avatar.small");
      if (topAvatar) topAvatar.textContent = full_name[0].toUpperCase();
      if (avatar) avatar.textContent = full_name[0].toUpperCase();
    }
    say("profileMessage", "تم حفظ الاسم.");
  });
  $("changePassword")?.addEventListener("click", async () => {
    const a = $("profileNewPassword").value,
      b = $("profileConfirmPassword").value;
    if (a.length < 8 || a !== b) {
      say(
        "profileMessage",
        a.length < 8 ? "كلمة المرور يجب أن تكون 8 أحرف على الأقل." : "كلمتا المرور غير متطابقتين.",
        true,
      );
      return;
    }
    const { error } = await db.auth.updateUser({ password: a });
    say("profileMessage", error ? error.message : "تم تحديث كلمة المرور.", !!error);
    if (!error) {
      $("profileNewPassword").value = "";
      $("profileConfirmPassword").value = "";
    }
  });
  $("avatarUpload")?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      say("profileMessage", "اختر صورة PNG أو JPG أو WEBP بحجم أقل من 5MB.", true);
      return;
    }
    const path = `${user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const up = await db.storage.from("medq-avatars").upload(path, file, { upsert: false });
    if (up.error) {
      say("profileMessage", up.error.message, true);
      return;
    }
    const old = avatarPath;
    if (old) await db.storage.from("medq-avatars").remove([old]);
    const { error } = await db.from("profiles").update({ avatar_path: path }).eq("id", user.id);
    if (error) {
      say("profileMessage", error.message, true);
      return;
    }
    avatarPath = path;
    if ($("removeAvatar")) $("removeAvatar").hidden = false;
    const { data } = await db.storage.from("medq-avatars").createSignedUrl(path, 3600);
    if (data?.signedUrl) {
      avatar.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
      const top = document.querySelector(".top-actions .avatar.small");
      if (top) top.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
      const mini = $("profileAvatar");
      if (mini) mini.innerHTML = `<img src="${data.signedUrl}" alt="Profile avatar">`;
    }
    say("profileMessage", "تم تحديث الصورة.");
  });
  $("removeAvatar")?.addEventListener("click", async () => {
    if (!avatarPath) {
      say("profileMessage", "لا توجد صورة لحذفها.");
      return;
    }
    const { error } = await db.storage.from("medq-avatars").remove([avatarPath]);
    if (error) {
      say("profileMessage", error.message, true);
      return;
    }
    await db.from("profiles").update({ avatar_path: null }).eq("id", user.id);
    avatarPath = null;
    if ($("removeAvatar")) $("removeAvatar").hidden = true;
    const initial = ($("profileFullName")?.value || p?.full_name || "S")[0].toUpperCase();
    avatar.textContent = initial;
    const top = document.querySelector(".top-actions .avatar.small");
    if (top) top.textContent = initial;
    const mini = $("profileAvatar");
    if (mini) mini.textContent = initial;
    say("profileMessage", "تم حذف الصورة.");
  });
}

export async function loadStatsImplementation() {
  const { data, error } = await db.rpc("get_my_learning_stats");
  if (error) {
    console.warn("Stats:", error.message);
    return;
  }
  const d = data || {};
  [
    ["dashboardAttempts", d.total_attempts || 0],
    ["dashboardAccuracy", `${d.accuracy || 0}%`],
    // The dashboard number has to be the list the student can actually open,
    // so it follows the wrong-answer rows when they are already loaded.
    ["dashboardMistakes", Array.isArray(state.wrongRowsCache) ? state.wrongRowsCache.length : d.incorrect_answers || 0],
    ["dashboardSubjects", state.subjects.length],
    ["progressAttempts", d.total_attempts || 0],
    ["progressCorrect", d.correct_answers || 0],
    ["progressWrong", d.incorrect_answers || 0],
    ["progressAccuracy", `${d.accuracy || 0}%`],
  ].forEach(([id, val]) => {
    if ($(id)) $(id).textContent = val;
  });
  state.learningStatsDirty = false;
  state.statsLoadedForUser = state.initializedForUser;
  if (state.wrongRowsCache && $("reviewCount"))
    $("reviewCount").textContent = String(state.wrongRowsCache.length);
  const rows = d.subjects || [];
  const renderRows = (rootId) => {
    const root = $(rootId);
    if (!root) return;
    root.innerHTML = rows.length
      ? rows
          .map(
            (row) =>
              `<div class="performance-row"><b>${esc(row.subject)}</b><div class="track"><i style="width:${Math.max(0, Math.min(100, Number(row.accuracy) || 0))}%"></i></div><strong>${esc(row.accuracy)}%</strong></div>`,
          )
          .join("")
      : `<p class="muted">${esc(t("لا توجد محاولات مسجلة حتى الآن.", "No recorded attempts yet."))}</p>`;
  };
  renderRows("progressSubjectRows");
  renderRows("dashboardSubjectProgress");
  lastStatsRows = rows;
  renderContinueLearning(rows);
}

let lastStatsRows = [];

document.addEventListener("medq:language", () => {
  renderContinueLearning(lastStatsRows);
});

// "Continue learning" was a fixed empty state even with subjects on the
// account; it now lists the subjects the student actually has.
function renderContinueLearning(rows) {
  const root = $("continueLearningBody");
  if (!root) return;
  const subjects = state.subjects || [];
  if (!subjects.length) {
    root.innerHTML = `<div class="empty-state"><p>${esc(t("ابدأ الدراسة بعد إضافة المواد والدروس إلى سمسترك.", "Start studying once subjects and lessons are added to your semester."))}</p></div>`;
    return;
  }
  const byName = new Map((rows || []).map((row) => [String(row.subject), row]));
  root.innerHTML = subjects
    .slice(0, 4)
    .map((sub) => {
      const row = byName.get(String(sub.name));
      const percent = Math.max(0, Math.min(100, Number(row?.accuracy) || 0));
      const label = row ? `${Math.round(percent)}%` : t("لم تبدأ بعد", "Not started");
      return `<div class="performance-row"><b>${esc(sub.name)}</b><div class="track"><i style="width:${percent}%"></i></div><strong>${esc(label)}</strong><button type="button" class="text-btn" data-continue-subject="${esc(sub.id)}">${esc(t("تابع", "Continue"))}</button></div>`;
    })
    .join("");
  root.querySelectorAll("[data-continue-subject]").forEach((button) =>
    button.addEventListener("click", async () => {
      const { showPage } = await import("./ui.js");
      const select = $("practiceSubject");
      if (select) {
        select.value = String(button.dataset.continueSubject);
        select.dispatchEvent(new Event("change"));
      }
      showPage("practice");
    }),
  );
}

export async function loadStats() {
  if (!state.learningStatsDirty && state.statsLoadedForUser === state.initializedForUser) return;
  if (state.statsReadInFlight) return state.statsReadInFlight;
  state.statsReadInFlight = loadStatsImplementation();
  try {
    return await state.statsReadInFlight;
  } finally {
    state.statsReadInFlight = null;
  }
}
