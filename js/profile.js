// Student profile page and the dashboard/progress numbers.

import { db } from "./config.js";
import { $, esc, say, state, t } from "./core.js";
import { setLanguage } from "./ui.js";

export async function initProfile() {
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return;
  const { data: p } = await db
    .from("profiles")
    .select("full_name,preferred_language,semester_id,avatar_path")
    .eq("id", user.id)
    .maybeSingle();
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
    ["dashboardMistakes", d.incorrect_answers || 0],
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
      : '<p class="muted">لا توجد محاولات مسجلة حتى الآن.</p>';
  };
  renderRows("progressSubjectRows");
  renderRows("dashboardSubjectProgress");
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
