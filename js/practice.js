// Lesson practice, past-year questions and the spaced-review queue.

import { db } from "./config.js";
import { $, esc, optionLabel, repairLigatures, state, t } from "./core.js";
import { mountQuestionNav } from "./qnav.js";
import { currentUserId } from "./perf.js";
import { getPersistentLesson, savePersistentLesson } from "./cache.js";
import { bindFavoriteButtons } from "./review.js";

// Wires the answer buttons, the favorite toggle and the note/report editors of
// every question card inside a container.
async function bindQuestionTools(root) {
  root
    .querySelectorAll("[data-practice-answer]")
    .forEach((btn) =>
      btn.addEventListener("click", () =>
        answerPractice(btn.dataset.question, Number(btn.dataset.option), btn.closest(".live-question-card")),
      ),
    );
  await bindFavoriteButtons(root);
  root.querySelectorAll("[data-note-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const editor = btn.closest(".question-tools").querySelector("[data-note-editor]");
      editor.hidden = !editor.hidden;
      btn.setAttribute("aria-expanded", String(!editor.hidden));
    }),
  );
  root.querySelectorAll("[data-report-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const editor = btn.closest(".question-tools").querySelector("[data-report-editor]");
      editor.hidden = !editor.hidden;
      btn.setAttribute("aria-expanded", String(!editor.hidden));
    }),
  );
  root.querySelectorAll("[data-save-note]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const note = btn.closest("[data-note-editor]").querySelector("textarea").value.trim();
      if (!note) {
        btn.textContent = "اكتب ملاحظة أولًا";
        return;
      }
      const noteUserId = await currentUserId();
      const { error } = await db
        .from("student_question_notes")
        .upsert(
          { student_id: noteUserId, question_id: btn.dataset.saveNote, note },
          { onConflict: "student_id,question_id" },
        );
      btn.textContent = error ? "تعذر الحفظ" : "تم حفظ الملاحظة";
    }),
  );
  root.querySelectorAll("[data-report]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const details = btn.closest("[data-report-editor]").querySelector("textarea").value.trim();
      if (!details) {
        btn.textContent = "اكتب تفاصيل المشكلة";
        return;
      }
      const reportUserId = await currentUserId();
      const { error } = await db
        .from("question_reports")
        .insert({ student_id: reportUserId, question_id: btn.dataset.report, report_text: details });
      btn.textContent = error ? "تعذر الإرسال" : "تم إرسال البلاغ";
    }),
  );
}

export async function loadSmartReview() {
  const root = $("practiceQuestions");
  root.innerHTML = '<p class="muted">جارٍ تحميل الأسئلة المستحقة للمراجعة...</p>';
  const { data, error } = await db.rpc("get_due_review_questions", { p_limit: 40 });
  if (error) {
    root.textContent = error.message;
    return;
  }
  if (!data?.length) {
    root.innerHTML =
      '<div class="empty-state"><h3>لا توجد مراجعات مستحقة الآن</h3><p>ستظهر هنا الأسئلة التي حان موعد مراجعتها.</p></div>';
    return;
  }
  root.innerHTML = data.map((q, i) => questionCard(q, i, "practice")).join("");
  await bindQuestionTools(root);
}

let lastLessonView = null;

export async function loadQuestions(source, lectureId, targetId) {
  const root = $(targetId);
  if (!root) return;
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل الأسئلة...", "Loading questions..."))}</p>`;
  // The practice and past-year screens are the student's view, so an admin who
  // opens a lesson from a subject card sees exactly the same published
  // questions a student does instead of the review list.
  // A student's rows come from the safe view, which the database scopes to the
  // student's own semester. An admin is not tied to a semester: the top-bar
  // semester selector is the scope, so the admin path reads the admin-only
  // review view for that semester and never depends on profiles.semester_id.
  const questionSource = "student_questions";
  const cacheKey = `${state.initializedForUser || "guest"}:${state.currentUserIsAdmin ? "admin:" + state.activeAdminSemesterId : "student"}:${source}:${lectureId}`;
  let data = state.lessonQuestionCache.get(cacheKey);
  if (!data && !state.currentUserIsAdmin) data = await getPersistentLesson(cacheKey);
  if (!data || state.currentUserIsAdmin) {
    const columns = "id,lecture_id,question_text,options,source_type,difficulty";
    let questionQuery;
    if (state.currentUserIsAdmin) {
      // The admin view also returns the answer key, so the admin preview can
      // grade a click without the student answer RPC.
      questionQuery = db
        .from("admin_question_review")
        .select(`${columns},correct_option`)
        .eq("lecture_id", lectureId)
        .eq("source_type", source)
        .eq("review_status", "approved")
        .order("created_at");
      if (state.activeAdminSemesterId)
        questionQuery = questionQuery.eq("semester_id", state.activeAdminSemesterId);
    } else {
      questionQuery = db
        .from(questionSource)
        .select(columns)
        .eq("lecture_id", lectureId)
        .eq("source_type", source)
        .order("created_at");
    }
    const result = await questionQuery;
    if (result.error) {
      root.innerHTML = `<p class="error-text">${esc(result.error.message)}</p>`;
      return;
    }
    data = result.data || [];
    if (!state.currentUserIsAdmin) {
      state.lessonQuestionCache.set(cacheKey, data);
      await savePersistentLesson(cacheKey, data);
    }
  } else if (!state.currentUserIsAdmin) state.lessonQuestionCache.set(cacheKey, data);
  lastLessonView = { source, lectureId, targetId, rows: data || [] };
  await renderLessonCards({ fetchProgress: true });
}

// Draws the cards from the rows already in memory. A language switch or a saved
// edit calls it again without asking the server for anything.
async function renderLessonCards({ fetchProgress = false } = {}) {
  if (!lastLessonView) return;
  const { source, lectureId, targetId, rows } = lastLessonView;
  const root = $(targetId);
  if (!root) return;
  if (!rows.length) {
    root.innerHTML = `<div class="empty-state"><h3>${esc(t("لا توجد أسئلة منشورة لهذا الدرس حاليًا", "No published questions for this lesson yet"))}</h3><p>${esc(t("ستظهر الأسئلة بعد إضافتها واعتمادها من الإدارة.", "Questions appear once the admin adds and approves them."))}</p></div>`;
    return;
  }
  root.innerHTML = rows.map((q, i) => questionCard(q, i, source)).join("");
  await bindQuestionTools(root);
  mountQuestionNav(root, { mode: "practice" });
  if (!state.currentUserIsAdmin) {
    const progressKey = `${state.initializedForUser}:${source}:${lectureId}`;
    let savedProgress = state.lessonProgressCache.get(progressKey);
    if (!savedProgress && fetchProgress) {
      const progressResult = await db.rpc("get_my_lesson_progress", {
        p_lecture_id: Number(lectureId),
        p_source_type: source,
      });
      if (!progressResult.error) {
        savedProgress = progressResult.data || [];
        state.lessonProgressCache.set(progressKey, savedProgress);
      }
    }
    if (savedProgress?.length) {
      const savedMap = new Map(savedProgress.map((row) => [String(row.question_id), row]));
      root.querySelectorAll("[data-question-card]").forEach((card) => {
        const saved = savedMap.get(String(card.dataset.questionCard));
        if (!saved) return;
        const buttons = [...card.querySelectorAll("[data-practice-answer]")];
        buttons.forEach((b, i) => {
          b.disabled = true;
          if (i === Number(saved.correct_option)) b.classList.add("is-correct");
          if (i === Number(saved.selected_option) && !saved.is_correct) b.classList.add("is-wrong");
        });
        const feedback = card.querySelector(".live-feedback");
        feedback.hidden = false;
        feedback.innerHTML = `<strong>${saved.is_correct ? t("تمت الإجابة بشكل صحيح سابقًا", "Answered correctly before") : t("إجابتك السابقة كانت غير صحيحة", "Your previous answer was wrong")}</strong><p>${t("إجابتك", "Your answer")}: <span class="ans-value" dir="ltr">${"ABCD"[Number(saved.selected_option)]}</span> · ${t("الإجابة الصحيحة", "Correct answer")}: <span class="ans-value" dir="ltr">${"ABCD"[Number(saved.correct_option)]}</span></p><small class="saved-answer-label">${t("تم حفظ إجابتك السابقة", "Your previous answer is saved")}</small>`;
      });
    }
  }
  if (state.currentUserIsAdmin) {
    root.querySelectorAll("[data-admin-delete-question]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        if (
          !confirm(
            t(
              "تأكيد حذف السؤال نهائيًا؟ سيتم حذف ارتباطاته التابعة وفق إعدادات قاعدة البيانات.",
              "Delete the question permanently? Its related records are removed according to the database settings.",
            ),
          )
        )
          return;
        const { error } = await db.from("questions").delete().eq("id", btn.dataset.adminDeleteQuestion);
        if (error) {
          alert(error.message);
          return;
        }
        btn.closest("[data-question-card]")?.remove();
      }),
    );
    root.querySelectorAll("[data-admin-edit-question]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const row = lastLessonView?.rows.find(
          (x) => String(x.id) === String(btn.dataset.adminEditQuestion),
        );
        if (!row) return;
        const { openQuestionEditor } = await import("./admin.js");
        openQuestionEditor(row);
      }),
    );
  }
}

export function questionCard(q, i, source) {
  const options = Array.isArray(q.options) ? q.options : [];
  return `<article class="live-question-card" data-question-card="${q.id}" data-lecture-id="${q.lecture_id || ""}" data-source-type="${source}"><div class="question-meta">${source === "practice" ? t("تدريب الدرس", "LESSON PRACTICE") : t("السنوات السابقة", "PREVIOUS YEARS")} · ${i + 1}${state.currentUserIsAdmin && q.review_status ? ` · ${esc(q.review_status)}` : ""}</div><h3>${esc(repairLigatures(q.question_text))}</h3><div class="live-options">${options.map((o, j) => `<button type="button" data-practice-answer data-question="${q.id}" data-option="${j}">${optionLabel(j, repairLigatures(o))}</button>`).join("")}</div><div class="live-feedback" hidden></div>${state.currentUserIsAdmin ? `<div class="admin-row-actions"><button type="button" data-admin-edit-question="${q.id}">${esc(t("تعديل السؤال", "Edit question"))}</button><button type="button" data-admin-delete-question="${q.id}">${esc(t("حذف السؤال", "Delete question"))}</button></div>` : ""}<div class="question-tools"><button type="button" class="tool-icon favorite-toggle" data-favorite="${q.id}" aria-pressed="false" aria-label="إضافة للمفضلة" title="إضافة للمفضلة"><span>♡</span></button><button type="button" class="tool-icon" data-note-toggle="${q.id}" aria-expanded="false" aria-label="إضافة ملاحظة" title="إضافة ملاحظة"><span>✎</span></button><button type="button" class="tool-icon" data-report-toggle="${q.id}" aria-expanded="false" aria-label="الإبلاغ عن مشكلة" title="الإبلاغ عن مشكلة"><span>⚑</span></button><div class="tool-editor note-editor" data-note-editor hidden><textarea rows="2" placeholder="اكتب ملاحظتك على السؤال..."></textarea><button type="button" class="outline-btn" data-save-note="${q.id}">حفظ الملاحظة</button></div><div class="tool-editor report-editor" data-report-editor hidden><textarea rows="2" placeholder="اشرح المشكلة في السؤال..."></textarea><button type="button" class="outline-btn" data-report="${q.id}">إرسال البلاغ</button></div></div></article>`;
}

// A saved edit or a language switch redraws the cards from memory only.
document.addEventListener("medq:question-saved", (event) => {
  const updated = event.detail;
  if (!lastLessonView || !updated) return;
  const index = lastLessonView.rows.findIndex((x) => String(x.id) === String(updated.id));
  if (index < 0) return;
  lastLessonView.rows[index] = { ...lastLessonView.rows[index], ...updated };
  renderLessonCards();
});

document.addEventListener("medq:language", () => {
  if (lastLessonView) renderLessonCards();
});

export async function answerPractice(questionId, selected, card) {
  const buttons = [...card.querySelectorAll("[data-practice-answer]")];
  buttons.forEach((b) => (b.disabled = true));
  const feedback = card.querySelector(".live-feedback");
  feedback.hidden = false;
  // An admin previews the lesson instead of studying it: the answer RPC is
  // scoped to a student's semester and stores attempts, so the click is graded
  // here against the answer key the admin view already returned.
  if (state.currentUserIsAdmin) {
    const row = lastLessonView?.rows.find((x) => String(x.id) === String(questionId));
    const rawCorrect = row?.correct_option;
    const correct = rawCorrect === null || rawCorrect === undefined ? NaN : Number(rawCorrect);
    if (!Number.isInteger(correct) || correct < 0 || correct > 3) {
      feedback.textContent = t("لا يوجد مفتاح إجابة محفوظ لهذا السؤال.", "No answer key is saved for this question.");
      buttons.forEach((b) => (b.disabled = false));
      return;
    }
    buttons.forEach((b, i) => {
      if (i === correct) b.classList.add("is-correct");
      if (i === selected && selected !== correct) b.classList.add("is-wrong");
    });
    feedback.innerHTML = `<strong>${selected === correct ? t("إجابة صحيحة", "Correct answer") : t("إجابة غير صحيحة", "Incorrect answer")}</strong><p>${t("الإجابة الصحيحة", "Correct answer")}: <span class="ans-value" dir="ltr">${"ABCD"[correct]}. ${esc(buttons[correct]?.querySelector(".opt-text")?.textContent || "")}</span></p>`;
    return;
  }
  const { data, error } = await db.rpc("submit_question_answer", {
    p_question_id: questionId,
    p_selected_option: selected,
  });
  if (error) {
    feedback.textContent = error.message;
    buttons.forEach((b) => (b.disabled = false));
    return;
  }
  const result = Array.isArray(data) ? data[0] : data;
  buttons.forEach((b, i) => {
    if (i === result.correct_option) b.classList.add("is-correct");
    if (i === selected && !result.is_correct) b.classList.add("is-wrong");
  });
  feedback.innerHTML = `<strong>${result.is_correct ? t("إجابة صحيحة", "Correct answer") : t("إجابة غير صحيحة", "Incorrect answer")}</strong><p>${t("الإجابة الصحيحة", "Correct answer")}: <span class="ans-value" dir="ltr">${"ABCD"[result.correct_option]}. ${esc(buttons[result.correct_option]?.querySelector(".opt-text")?.textContent || "")}</span></p>`;
  state.learningStatsDirty = true;
  // Update the full mistake-question cache immediately. The answer RPC has already
  // persisted the attempt in Supabase; this local update avoids another list fetch.
  if (Array.isArray(state.wrongRowsCache)) {
    state.wrongRowsCache = state.wrongRowsCache.filter(
      (row) => String(row.question_id) !== String(questionId),
    );
    if (!result.is_correct) {
      let cachedQuestion = null;
      for (const rows of state.lessonQuestionCache.values()) {
        cachedQuestion = rows.find((q) => String(q.id) === String(questionId));
        if (cachedQuestion) break;
      }
      if (cachedQuestion) {
        const lectureId = cachedQuestion.lecture_id ?? card.dataset.lectureId;
        const lecture = state.lectures.find((x) => String(x.id) === String(lectureId));
        const subject = state.subjects.find((x) => String(x.id) === String(lecture?.subject_id));
        state.wrongRowsCache.unshift({
          question_id: questionId,
          question_text: cachedQuestion.question_text,
          options: cachedQuestion.options || [],
          your_answer: selected,
          correct_option: result.correct_option,
          explanation_excerpt: result.explanation_excerpt || null,
          lecture_id: lectureId,
          lecture_title: lecture?.title || "",
          subject_id: lecture?.subject_id ?? null,
          subject_name: subject?.name || "",
          source_type: card.dataset.sourceType || cachedQuestion.source_type || "practice",
        });
      } else {
        // If local question metadata is missing, refresh only when mistakes are opened.
        state.wrongRowsCacheDirty = true;
      }
    }
  }
  // Update cached lesson progress so reopening the lesson shows the submitted answer.
  for (const [key, rows] of state.lessonProgressCache) {
    const updated = rows.filter((r) => String(r.question_id) !== String(questionId));
    updated.push({
      question_id: questionId,
      selected_option: selected,
      correct_option: result.correct_option,
      is_correct: result.is_correct,
      explanation_excerpt: result.explanation_excerpt,
    });
    state.lessonProgressCache.set(key, updated);
  }
  // Stats and the complete wrong list are not refetched after each answer.
}
