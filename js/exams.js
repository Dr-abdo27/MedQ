// Custom exams: building, running with a timer, grading and the exam history.

import { db } from "./config.js";
import { $, esc, optionLabel, say, state } from "./core.js";
import { bindBookReferences, cleanBookExplanation, loadMistakes } from "./review.js";
import { loadStats } from "./profile.js";

export async function startExam() {
  const ids = [...document.querySelectorAll(".exam-lesson-check:checked")].map((x) => x.value);
  if (!ids.length) {
    say("examBuilderMessage", "اختر درسًا واحدًا على الأقل.", true);
    return;
  }
  const src = $("examSource").value,
    sources = src === "both" ? ["practice", "previous_year"] : [src];
  const count = Number($("examCount").value),
    time = $("examTime").value ? Number($("examTime").value) : null;
  if (!Number.isInteger(count) || count < 1) {
    say("examBuilderMessage", "اكتب عددًا صحيحًا أكبر من صفر.", true);
    return;
  }
  const { data: available, error: countError } = await db.rpc("count_available_exam_questions", {
    p_lecture_ids: ids,
    p_source_types: sources,
    p_difficulty: $("examDifficulty").value || null,
  });
  if (countError) {
    say("examBuilderMessage", countError.message, true);
    return;
  }
  if (count > Number(available || 0)) {
    say(
      "examBuilderMessage",
      `العدد المطلوب أكبر من المتاح. عدد الأسئلة المتاحة هو ${available || 0}.`,
      true,
    );
    return;
  }
  say("examBuilderMessage", "جارٍ تجهيز الامتحان...");
  $("startCustomExam").disabled = true;
  const { data, error } = await db.rpc("create_custom_exam", {
    p_lecture_ids: ids,
    p_source_types: sources,
    p_question_count: count,
    p_distribution: $("examDistribution").value,
    p_difficulty: $("examDifficulty").value || null,
    p_time_limit_minutes: time,
  });
  $("startCustomExam").disabled = false;
  if (error) {
    say("examBuilderMessage", error.message, true);
    return;
  }
  state.examId = data;
  const q = await db.rpc("get_custom_exam_questions", { p_exam_id: state.examId });
  if (q.error) {
    say("examBuilderMessage", q.error.message, true);
    return;
  }
  state.examQuestions = q.data || [];
  state.examAnswers = {};
  $("examRunner").hidden = false;
  $("examResult").innerHTML = "";
  $("examQuestions").innerHTML = state.examQuestions
    .map(
      (item, i) =>
        `<article class="live-question-card" data-exam-q="${item.question_id}"><div class="question-meta">QUESTION ${i + 1} / ${state.examQuestions.length}</div><h3>${esc(item.question_text)}</h3><div class="live-options">${item.options.map((o, j) => `<button type="button" data-exam-answer="${item.question_id}" data-option="${j}">${esc(optionLabel(j, o))}</button>`).join("")}</div><small class="muted answer-state">لم تتم الإجابة بعد</small><button type="button" class="reference-toggle" data-mark-review="${item.question_id}">⚑ وضع علامة للمراجعة</button></article>`,
    )
    .join("");
  $("examProgress").textContent = `0 / ${state.examQuestions.length}`;
  $("submitCustomExam").hidden = false;
  $("examQuestions")
    .querySelectorAll("[data-exam-answer]")
    .forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.examAnswer;
        state.examAnswers[id] = Number(b.dataset.option);
        const card = b.closest(".live-question-card");
        card.querySelectorAll("[data-exam-answer]").forEach((x) => {
          x.classList.toggle("selected", x === b);
          x.setAttribute("aria-pressed", x === b ? "true" : "false");
        });
        card.querySelector(".answer-state").textContent = "تم تحديد إجابة";
        $("examProgress").textContent =
          `${Object.keys(state.examAnswers).length} / ${state.examQuestions.length}`;
      }),
    );
  $("examQuestions")
    .querySelectorAll("[data-mark-review]")
    .forEach((b) =>
      b.addEventListener("click", () => {
        b.classList.toggle("marked-review");
        b.textContent = b.classList.contains("marked-review")
          ? "⚑ تم وضع علامة للمراجعة"
          : "⚑ وضع علامة للمراجعة";
      }),
    );
  if (time) startTimer(time * 60);
  else $("examRunnerSub").textContent = "بدون مؤقت · لن تظهر الإجابات أو التفسيرات قبل التسليم.";
  $("examRunner").scrollIntoView({ behavior: "smooth", block: "start" });
}

export function startTimer(seconds) {
  clearInterval(state.timerId);
  let left = seconds;
  const sub = $("examRunnerSub");
  const tick = () => {
    const m = Math.floor(left / 60),
      s = left % 60;
    sub.textContent = `الوقت المتبقي: ${m}:${String(s).padStart(2, "0")} · لن تظهر الإجابات قبل التسليم.`;
    if (left <= 0) {
      clearInterval(state.timerId);
      submitExam(true);
      return;
    }
    left--;
  };
  tick();
  state.timerId = setInterval(tick, 1000);
}

export async function submitExam(auto = false) {
  $("submitCustomExam").disabled = true;
  clearInterval(state.timerId);
  const answers = Object.entries(state.examAnswers).map(([question_id, selected_option]) => ({
    question_id,
    selected_option,
  }));
  const { data, error } = await db.rpc("submit_custom_exam", { p_exam_id: state.examId, p_answers: answers });
  if (error) {
    say("examResult", error.message, true);
    $("submitCustomExam").disabled = false;
    return;
  }
  const r = Array.isArray(data) ? data[0] : data;
  $("examResult").innerHTML =
    `<div class="exam-result-summary"><strong>${r.accuracy}%</strong><p>النتيجة: ${r.correct_answers} إجابة صحيحة من ${r.total_questions} · ${r.incorrect_answers} إجابة خاطئة</p>${auto ? "<p>انتهى الوقت وتم تسليم الامتحان.</p>" : ""}</div><h3>مراجعة إجابات الامتحان</h3>`;
  const review = await db.rpc("get_custom_exam_review", { p_exam_id: state.examId });
  if (review.error) {
    $("examResult").innerHTML += `<p>${esc(review.error.message)}</p>`;
    return;
  }
  $("examResult").innerHTML += review.data
    .map(
      (q, i) =>
        `<article class="live-question-card"><div class="question-meta">QUESTION ${i + 1} · ${q.is_correct ? "CORRECT" : "INCORRECT"}</div><h3>${esc(q.question_text)}</h3><div class="exam-review-options">${(q.options || []).map((option, j) => `<div class="exam-review-option ${j === Number(q.correct_option) ? "is-correct-review" : ""} ${q.selected_option !== null && j === Number(q.selected_option) && !q.is_correct ? "is-wrong-review" : ""}"><span>${esc(optionLabel(j, option))}</span><strong>${j === Number(q.correct_option) ? "✓" : q.selected_option !== null && j === Number(q.selected_option) ? "✕" : ""}</strong></div>`).join("")}</div>${q.explanation_excerpt ? `<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب · View Book Reference</button>` : ""}<div class="book-reference" hidden></div></article>`,
    )
    .join("");
  $("examResult")
    .querySelectorAll("[data-reference]")
    .forEach((btn) =>
      btn.addEventListener("click", async () => {
        const box = btn.nextElementSibling;
        if (!box.hidden) {
          box.hidden = true;
          btn.textContent = "عرض التفسير من الكتاب · View Book Reference";
          return;
        }
        if (!box.dataset.loaded) {
          btn.disabled = true;
          const { data, error } = await db.rpc("get_question_book_reference", {
            p_question_id: btn.dataset.reference,
          });
          btn.disabled = false;
          const x = Array.isArray(data) ? data[0] : data;
          const explanation = cleanBookExplanation(x?.source_paragraph);
          if (!error && !explanation) {
            btn.hidden = true;
            box.dataset.loaded = "1";
            return;
          }
          box.textContent = error
            ? error.message
            : `${x.book_title || "Book reference"}${x.source_page ? ` · Page ${x.source_page}` : ""}\n\n${explanation}`;
          box.dataset.loaded = "1";
        }
        box.hidden = false;
        btn.textContent = "إخفاء المرجع";
      }),
    );
  $("submitCustomExam").hidden = true;
  $("examRunnerSub").textContent = "تم تسليم الامتحان. يمكنك مراجعة إجاباتك أدناه.";
  await Promise.all([loadStats(), loadMistakes(), loadExamHistory()]);
}

export async function loadExamHistory() {
  const root = $("examHistoryList");
  if (!root) return;
  root.innerHTML = '<p class="muted">جارٍ تحميل سجل الاختبارات...</p>';
  const { data, error } = await db.rpc("get_my_custom_exam_history");
  if (error) {
    root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
    return;
  }
  const rows = data || [];
  if (!rows.length) {
    root.innerHTML = '<div class="empty-state"><p>لم تسلّم أي اختبارات حتى الآن.</p></div>';
    return;
  }
  root.innerHTML = rows
    .map(
      (exam, i) =>
        `<article class="exam-history-row" data-history-exam="${exam.exam_id}"><div class="exam-history-info"><strong>اختبار ${i + 1}</strong><small>${esc(exam.lesson_names || "دروس متعددة")}</small><small>${exam.submitted_at ? new Date(exam.submitted_at).toLocaleString("ar-EG") : ""}</small><b class="exam-history-score">${Number(exam.total_questions) ? Math.round((Number(exam.score || 0) * 100) / Number(exam.total_questions)) : 0}% · ${exam.score || 0}/${exam.total_questions || 0}</b></div><div class="exam-history-actions"><button type="button" class="history-view-btn" data-view-exam="${exam.exam_id}" title="عرض نتيجة الاختبار" aria-label="عرض نتيجة الاختبار">◉</button><button type="button" class="history-delete-btn" data-delete-exam="${exam.exam_id}" title="حذف الاختبار من السجل" aria-label="حذف الاختبار">⌫</button></div></article>`,
    )
    .join("");
  root.querySelectorAll("[data-view-exam]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const id = btn.dataset.viewExam;
      const panel = $("examHistoryReview");
      panel.hidden = false;
      panel.innerHTML = '<p class="muted">جارٍ تحميل نتيجة الاختبار...</p>';
      const { data, error } = await db.rpc("get_custom_exam_review", { p_exam_id: id });
      if (error) {
        panel.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
        return;
      }
      const exam = rows.find((x) => String(x.exam_id) === String(id));
      panel.innerHTML = `<div class="panel-heading"><h3>نتيجة ${esc(btn.closest(".exam-history-row").querySelector(".exam-history-info strong").textContent)}</h3><button type="button" class="text-button" id="closeExamHistoryReview">إغلاق</button></div>${(data || []).map((q, j) => `<article class="live-question-card"><div class="question-meta">QUESTION ${j + 1} · ${q.is_correct ? "CORRECT" : "INCORRECT"}</div><h3>${esc(q.question_text)}</h3><div class="exam-review-options">${(q.options || []).map((option, k) => `<div class="exam-review-option ${k === Number(q.correct_option) ? "is-correct-review" : ""} ${q.selected_option !== null && k === Number(q.selected_option) && !q.is_correct ? "is-wrong-review" : ""}"><span>${esc(optionLabel(k, option))}</span><strong>${k === Number(q.correct_option) ? "✓" : q.selected_option !== null && k === Number(q.selected_option) ? "✕" : ""}</strong></div>`).join("")}</div>${q.explanation_excerpt ? `<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button>` : ""}<div class="book-reference" hidden></div></article>`).join("")}`;
      $("closeExamHistoryReview")?.addEventListener("click", () => {
        panel.hidden = true;
        panel.innerHTML = "";
      });
      await bindBookReferences(panel);
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }),
  );
  root.querySelectorAll("[data-delete-exam]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (
        !confirm(
          "هل تريد حذف هذا الاختبار ونتيجته من سجل الاختبارات؟ ستظل محاولاته ضمن إحصائيات التعلم وقائمة الإجابات الخاطئة.",
        )
      )
        return;
      btn.disabled = true;
      const { error } = await db.rpc("delete_my_custom_exam", { p_exam_id: btn.dataset.deleteExam });
      if (error) {
        btn.disabled = false;
        alert("تعذر حذف الاختبار: " + error.message);
        return;
      }
      if (!$("examHistoryReview").hidden) {
        $("examHistoryReview").hidden = true;
        $("examHistoryReview").innerHTML = "";
      }
      await loadExamHistory();
    }),
  );
}
