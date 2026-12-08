// Lesson practice, past-year questions and the spaced-review queue.

import { db } from "./config.js";
import { $, esc, optionLabel, state } from "./core.js";
import { getPersistentLesson, savePersistentLesson } from "./cache.js";
import { bindFavoriteButtons, cleanBookExplanation } from "./review.js";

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
      const {
        data: { user },
      } = await db.auth.getUser();
      const { error } = await db
        .from("student_question_notes")
        .upsert(
          { student_id: user.id, question_id: btn.dataset.saveNote, note },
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
      const {
        data: { user },
      } = await db.auth.getUser();
      const { error } = await db
        .from("question_reports")
        .insert({ student_id: user.id, question_id: btn.dataset.report, report_text: details });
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

export async function loadQuestions(source, lectureId, targetId) {
  const root = $(targetId);
  if (!root) return;
  root.innerHTML = '<p class="muted">جارٍ تحميل الأسئلة...</p>';
  const questionSource = state.currentUserIsAdmin ? "admin_question_review" : "student_questions";
  const cacheKey = `${state.initializedForUser || "guest"}:${state.currentUserIsAdmin ? "admin:" + state.activeAdminSemesterId : "student"}:${source}:${lectureId}`;
  let data = state.lessonQuestionCache.get(cacheKey);
  if (!data && !state.currentUserIsAdmin) data = await getPersistentLesson(cacheKey);
  if (!data || state.currentUserIsAdmin) {
    let questionQuery = db
      .from(questionSource)
      .select(
        state.currentUserIsAdmin
          ? "id,lecture_id,question_text,options,source_type,difficulty,review_status,created_at"
          : "id,lecture_id,question_text,options,source_type,difficulty",
      )
      .eq("lecture_id", lectureId)
      .eq("source_type", source)
      .order("created_at");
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
  if (!data?.length) {
    root.innerHTML =
      '<div class="empty-state"><h3>لا توجد أسئلة منشورة لهذا الدرس حاليًا</h3><p>ستظهر الأسئلة بعد إضافتها واعتمادها من الإدارة.</p></div>';
    return;
  }
  root.innerHTML = data.map((q, i) => questionCard(q, i, source)).join("");
  await bindQuestionTools(root);
  if (!state.currentUserIsAdmin) {
    const progressKey = `${state.initializedForUser}:${source}:${lectureId}`;
    let savedProgress = state.lessonProgressCache.get(progressKey);
    if (!savedProgress) {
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
        feedback.innerHTML = `<strong>${saved.is_correct ? "تمت الإجابة بشكل صحيح سابقًا" : "إجابتك السابقة كانت غير صحيحة"}</strong><p>إجابتك: ${"ABCD"[Number(saved.selected_option)]} · الإجابة الصحيحة: ${"ABCD"[Number(saved.correct_option)]}</p>${saved.explanation_excerpt ? `<button type="button" class="reference-toggle" data-reference="${saved.question_id}">عرض التفسير من الكتاب</button>` : ""}<div class="book-reference" hidden></div><small class="saved-answer-label">تم حفظ إجابتك السابقة</small>`;
        const refBtn = feedback.querySelector("[data-reference]");
        if (refBtn)
          refBtn.addEventListener("click", async () => {
            const box = feedback.querySelector(".book-reference");
            if (!box.hidden) {
              box.hidden = true;
              refBtn.textContent = "عرض التفسير من الكتاب";
              return;
            }
            if (!box.dataset.loaded) {
              refBtn.disabled = true;
              const { data, error } = await db.rpc("get_question_book_reference", {
                p_question_id: saved.question_id,
              });
              const r = Array.isArray(data) ? data[0] : data;
              const explanation = cleanBookExplanation(r?.source_paragraph);
              if (!error && !explanation) {
                refBtn.hidden = true;
                box.dataset.loaded = "1";
                refBtn.disabled = false;
                return;
              }
              box.textContent = error
                ? error.message
                : `${r.book_title || "Book"}${r.source_page ? ` · Page ${r.source_page}` : ""}\n\n${explanation}`;
              box.dataset.loaded = "1";
              refBtn.disabled = false;
            }
            box.hidden = false;
            refBtn.textContent = "إخفاء المرجع";
          });
      });
    }
  }
  if (state.currentUserIsAdmin) {
    root.querySelectorAll("[data-admin-delete-question]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        if (!confirm("تأكيد حذف السؤال نهائيًا؟ سيتم حذف ارتباطاته التابعة وفق إعدادات قاعدة البيانات."))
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
        const card = btn.closest("[data-question-card]");
        const current = card?.querySelector("h3")?.textContent || "";
        const question_text = prompt("نص السؤال:", current);
        if (question_text === null || !question_text.trim()) return;
        const options = [...card.querySelectorAll("[data-practice-answer]")].map((x, i) =>
          prompt(`نص الاختيار ${"ABCD"[i]}:`, x.textContent.slice(3)),
        );
        if (options.some((x) => x === null)) return;
        if (options.some((x) => !x.trim())) {
          alert("يجب إدخال الاختيارات الأربعة.");
          return;
        }
        const answer = prompt("رقم الإجابة الصحيحة (A أو B أو C أو D):", "A");
        if (answer === null) return;
        const correct = answer.trim().toUpperCase();
        if (!["A", "B", "C", "D"].includes(correct)) {
          alert("اكتب A أو B أو C أو D.");
          return;
        }
        const { error } = await db
          .from("questions")
          .update({ question_text: question_text.trim(), options: options.map((x) => x.trim()) })
          .eq("id", btn.dataset.adminEditQuestion);
        if (error) {
          alert(error.message);
          return;
        }
        const keyUpdate = await db
          .from("question_keys")
          .update({ correct_option: correct })
          .eq("question_id", btn.dataset.adminEditQuestion);
        if (keyUpdate.error) {
          alert("تم تعديل نص السؤال والاختيارات، لكن تعذر تحديث الإجابة الصحيحة: " + keyUpdate.error.message);
          return;
        }
        card.querySelector("h3").textContent = question_text.trim();
        card
          .querySelectorAll("[data-practice-answer]")
          .forEach((x, i) => (x.textContent = `${"ABCD"[i]}. ${options[i].trim()}`));
      }),
    );
  }
}

export function questionCard(q, i, source) {
  const options = Array.isArray(q.options) ? q.options : [];
  return `<article class="live-question-card" data-question-card="${q.id}" data-lecture-id="${q.lecture_id || ""}" data-source-type="${source}"><div class="question-meta">${source === "practice" ? "LESSON PRACTICE" : "PREVIOUS YEARS"} · ${i + 1}${state.currentUserIsAdmin && q.review_status ? ` · ${esc(q.review_status)}` : ""}</div><h3>${esc(q.question_text)}</h3><div class="live-options">${options.map((o, j) => `<button type="button" data-practice-answer data-question="${q.id}" data-option="${j}">${esc(optionLabel(j, o))}</button>`).join("")}</div><div class="live-feedback" hidden></div>${state.currentUserIsAdmin ? `<div class="admin-row-actions"><button type="button" data-admin-edit-question="${q.id}">تعديل السؤال</button><button type="button" data-admin-delete-question="${q.id}">حذف السؤال</button></div>` : ""}<div class="question-tools"><button type="button" class="tool-icon favorite-toggle" data-favorite="${q.id}" aria-pressed="false" aria-label="إضافة للمفضلة" title="إضافة للمفضلة"><span>♡</span></button><button type="button" class="tool-icon" data-note-toggle="${q.id}" aria-expanded="false" aria-label="إضافة ملاحظة" title="إضافة ملاحظة"><span>✎</span></button><button type="button" class="tool-icon" data-report-toggle="${q.id}" aria-expanded="false" aria-label="الإبلاغ عن مشكلة" title="الإبلاغ عن مشكلة"><span>⚑</span></button><div class="tool-editor note-editor" data-note-editor hidden><textarea rows="2" placeholder="اكتب ملاحظتك على السؤال..."></textarea><button type="button" class="outline-btn" data-save-note="${q.id}">حفظ الملاحظة</button></div><div class="tool-editor report-editor" data-report-editor hidden><textarea rows="2" placeholder="اشرح المشكلة في السؤال..."></textarea><button type="button" class="outline-btn" data-report="${q.id}">إرسال البلاغ</button></div></div></article>`;
}

export async function answerPractice(questionId, selected, card) {
  const buttons = [...card.querySelectorAll("[data-practice-answer]")];
  buttons.forEach((b) => (b.disabled = true));
  const { data, error } = await db.rpc("submit_question_answer", {
    p_question_id: questionId,
    p_selected_option: selected,
  });
  const feedback = card.querySelector(".live-feedback");
  feedback.hidden = false;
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
  feedback.innerHTML = `<strong>${result.is_correct ? "Correct answer" : "Incorrect answer"}</strong><p>Correct answer: ${"ABCD"[result.correct_option]}. ${esc(buttons[result.correct_option]?.textContent.slice(3) || "")}</p>${result.explanation_excerpt ? `<button type="button" class="reference-toggle" data-reference="${questionId}">عرض التفسير من الكتاب · View Book Reference</button>` : ""}<div class="book-reference" hidden></div>`;
  const refBtn = feedback.querySelector("[data-reference]");
  if (refBtn)
    refBtn.addEventListener("click", async () => {
      const box = feedback.querySelector(".book-reference");
      if (!box.hidden) {
        box.hidden = true;
        refBtn.textContent = "عرض التفسير من الكتاب · View Book Reference";
        return;
      }
      if (!box.dataset.loaded) {
        refBtn.disabled = true;
        refBtn.textContent = "جارٍ تحميل التفسير...";
        const { data, error } = await db.rpc("get_question_book_reference", { p_question_id: questionId });
        refBtn.disabled = false;
        const r = Array.isArray(data) ? data[0] : data;
        const explanation = cleanBookExplanation(r?.source_paragraph);
        if (!error && !explanation) {
          refBtn.hidden = true;
          box.dataset.loaded = "1";
          return;
        }
        box.textContent = error
          ? error.message
          : `${r.book_title || "Book reference"}${r.source_page ? ` · Page ${r.source_page}` : ""}\n\n${explanation}`;
        box.dataset.loaded = "1";
      }
      box.hidden = false;
      refBtn.textContent = "إخفاء التفسير";
    });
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
