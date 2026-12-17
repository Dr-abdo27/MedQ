// Entry point: starts the page shell, the sign-in gate and every screen handler.

import { db } from "./config.js";
import { $, esc, say, state, t } from "./core.js";
import { initShell, refreshNotifications } from "./ui.js";
import { initAuthGate } from "./auth-gate.js";
import { fillAdminSubjectSelects, loadCatalog } from "./catalog.js";
import { loadQuestions, loadSmartReview } from "./practice.js";
import { loadExamHistory, startExam, submitExam } from "./exams.js";
import { loadFavorites, loadMistakes, restoreFavoriteIdsLocally } from "./review.js";
import { initProfile, loadStats } from "./profile.js";
import { initAdmin, isAdmin } from "./admin.js";
import { clearUserCaches, currentUserId } from "./perf.js";
import { clearLessonCache } from "./cache.js";

export async function boot() {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) return;
  if (state.initializedForUser === session.user.id) return;
  state.initializedForUser = session.user.id;
  restoreFavoriteIdsLocally();
  try {
    state.currentUserIsAdmin = await isAdmin();
    if (state.currentUserIsAdmin) {
      const saved = localStorage.getItem("medq-admin-active-semester");
      state.activeAdminSemesterId = state.semesters.find((x) => x.id === saved)?.id || null;
    }
    await loadCatalog();
    fillAdminSubjectSelects();
    // The profile carries the language, so it lands first; the four reads that
    // only fill lists and counters then travel together instead of in a queue.
    await initProfile();
    await initAdmin();
    await Promise.all([loadStats(), loadMistakes(), loadFavorites(), loadExamHistory()]);
    refreshNotifications();
  } catch (e) {
    console.error("MedQ initialization:", e);
    const root = $("liveSubjects");
    if (root)
      root.innerHTML = `<div class="empty-state"><h3>تعذر تحميل بيانات المنصة</h3><p>${esc(e.message || "تحقق من إعداد Supabase وملف الترقية.")}</p></div>`;
  }
}

function start() {
  document.documentElement.dataset.medqBooted = "1";
  if (!db) return;
  initShell();
  initAuthGate();

  $("language")?.addEventListener("change", async (e) => {
    const userId = await currentUserId();
    if (userId)
      await db.from("profiles").update({ preferred_language: e.target.value }).eq("id", userId);
  });

  document.querySelector('[data-page="dashboard"]')?.addEventListener("click", () => {
    if (state.learningStatsDirty) loadStats();
  });

  document.querySelector('[data-page="favorites"]')?.addEventListener("click", loadFavorites);

  document.querySelector('[data-page="mistakes"]')?.addEventListener("click", loadMistakes);

  document.querySelector('[data-page="quiz"]')?.addEventListener("click", loadExamHistory);

  $("loadSmartReview")?.addEventListener("click", loadSmartReview);

  $("loadPractice")?.addEventListener("click", () => {
    if (!$("practiceLecture").value) {
      say("practiceQuestions", "اختر الدرس أولًا.", true);

      return;
    }

    if ($("redoLesson")) $("redoLesson").disabled = false;

    loadQuestions("practice", $("practiceLecture").value, "practiceQuestions");
  });

  $("redoLesson")?.addEventListener("click", async () => {
    const lectureId = $("practiceLecture")?.value;

    if (!lectureId) {
      say("practiceQuestions", "اختر الدرس أولًا.", true);

      return;
    }

    if (
      !confirm(
        "هل تريد مسح إجاباتك المحفوظة وتقدم المراجعة لهذا الدرس فقط؟ لن تتأثر المفضلة أو محاولات الامتحانات.",
      )
    )
      return;

    $("redoLesson").disabled = true;

    // An admin keeps no saved progress of their own and the reset RPC is scoped
    // to a student's semester, so it would refuse the call; reloading is enough.
    const { error } = state.currentUserIsAdmin
      ? { error: null }
      : await db.rpc("reset_my_lesson_progress", { p_lecture_id: Number(lectureId) });

    $("redoLesson").disabled = false;

    if (error) {
      say("practiceQuestions", error.message, true);

      return;
    }

    state.lessonProgressCache.delete(`${state.initializedForUser}:practice:${lectureId}`);

    await loadQuestions("practice", lectureId, "practiceQuestions");

    say("practiceQuestions", "تمت إعادة الدرس. يمكنك حل الأسئلة من جديد.");

    await loadStats();

    await loadMistakes();
  });

  $("loadPast")?.addEventListener("click", () => {
    if (!$("pastLecture").value) {
      say(
        "pastQuestions",
        t(
          "لا توجد أسئلة سنوات سابقة مضافة لهذه المادة بعد.",
          "No past-year questions have been added for this subject yet.",
        ),
        true,
      );

      return;
    }

    loadQuestions("previous_year", $("pastLecture").value, "pastQuestions");
  });

  $("startCustomExam")?.addEventListener("click", startExam);

  $("submitCustomExam")?.addEventListener("click", () => submitExam(false));

  db.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      // Nothing cached for one account may outlive it.
      clearUserCaches();
      clearLessonCache();
      state.initializedForUser = null;
      state.statsLoadedForUser = null;
      state.statsReadInFlight = null;
      state.mistakesReadInFlight = null;
      state.favoritesReadInFlight = null;
      state.lessonQuestionCache.clear();
      state.lessonProgressCache.clear();
      state.favoriteQuestionIds = new Set();
      state.favoritesCacheReady = false;
      state.favoriteRowsCache = null;
      state.wrongRowsCache = null;
      state.wrongRowsCacheDirty = true;
      state.learningStatsDirty = true;
    }
    if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) boot();
  });

  boot();
}

start();
