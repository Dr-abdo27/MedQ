// Custom exams: building, running with a timer, grading and the exam history.

import { db } from "./config.js";
import { $, esc, optionLabel, repairLigatures, say, state, t } from "./core.js";
import { mountQuestionNav } from "./qnav.js";
import { COUNT_TTL, cacheGet, cacheKey, cachePut, currentUserId, singleFlight } from "./perf.js";
import { loadMistakes } from "./review.js";
import { loadStats } from "./profile.js";

// Tracks whether the running exam uses a timer, so a language switch can redraw
// the runner's labels without touching a live countdown.
let examHasTimer = false;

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
  // The same count for the same selection inside a minute is the same answer.
  const difficulty = $("examDifficulty").value || null;
  const countKey = cacheKey(
    "exam-count",
    await currentUserId(),
    ids.slice().sort().join(","),
    sources.slice().sort().join(","),
    difficulty || "any",
  );
  let available = cacheGet(countKey, COUNT_TTL);
  let countError = null;
  if (available === null) {
    const counted = await singleFlight("exam-count:" + countKey, () =>
      db.rpc("count_available_exam_questions", {
        p_lecture_ids: ids,
        p_source_types: sources,
        p_difficulty: difficulty,
      }),
    );
    available = counted.data;
    countError = counted.error;
    if (!countError) cachePut(countKey, available);
  }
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
  say("examBuilderMessage", t("جارٍ تجهيز الامتحان...", "Preparing the exam..."));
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
  setExamRunning(true);
  say("examBuilderMessage", "");
  $("examResult").innerHTML = "";
  $("examQuestions").innerHTML = state.examQuestions
    .map(
      (item, i) =>
        `<article class="live-question-card" data-exam-q="${item.question_id}"><div class="question-meta">${t(`سؤال ${i + 1} / ${state.examQuestions.length}`, `QUESTION ${i + 1} / ${state.examQuestions.length}`)}</div><h3>${esc(repairLigatures(item.question_text))}</h3><div class="live-options">${item.options.map((o, j) => `<button type="button" data-exam-answer="${item.question_id}" data-option="${j}">${optionLabel(j, repairLigatures(o))}</button>`).join("")}</div><small class="muted answer-state">${t("لم تتم الإجابة بعد", "Not answered yet")}</small><button type="button" class="reference-toggle" data-mark-review="${item.question_id}">${t("⚑ وضع علامة للمراجعة", "⚑ Flag for review")}</button></article>`,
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
        const chosen = "ABCD"[Number(b.dataset.option)];
        card.querySelector(".answer-state").textContent = t(
          `تم تحديد الإجابة: ${chosen}`,
          `Answer selected: ${chosen}`,
        );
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
          ? t("⚑ تم وضع علامة للمراجعة", "⚑ Flagged for review")
          : t("⚑ وضع علامة للمراجعة", "⚑ Flag for review");
      }),
    );
  mountQuestionNav($("examQuestions"), { mode: "exam", cardSelector: "[data-exam-q]" });
  examHasTimer = Boolean(time);
  if (time) startTimer(time * 60);
  else
    $("examRunnerSub").textContent = t(
      "بدون مؤقت · لن تظهر الإجابات أو التفسيرات قبل التسليم.",
      "No timer · answers and explanations stay hidden until you submit.",
    );
  $("examRunner").scrollIntoView({ behavior: "smooth", block: "start" });
}

export function startTimer(seconds) {
  clearInterval(state.timerId);
  let left = seconds;
  const sub = $("examRunnerSub");
  const tick = () => {
    const m = Math.floor(left / 60),
      s = left % 60;
    sub.textContent = t(
      `الوقت المتبقي: ${m}:${String(s).padStart(2, "0")} · لن تظهر الإجابات قبل التسليم.`,
      `Time left: ${m}:${String(s).padStart(2, "0")} · answers stay hidden until you submit.`,
    );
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

// The result block is redrawn from what was submitted, so it follows a language
// switch instead of keeping the words it was built with.
let lastExamResult = null;
let lastExamReview = null;

function renderExamResult() {
  const root = $("examResult");
  if (!root) return;
  if (!lastExamResult) {
    root.innerHTML = "";
    return;
  }
  const r = lastExamResult;
  root.innerHTML =
    `<div class="exam-result-summary"><strong>${r.accuracy}%</strong><p>${t(
      `النتيجة: ${r.correct_answers} إجابة صحيحة من ${r.total_questions} · ${r.incorrect_answers} إجابة خاطئة`,
      `Score: ${r.correct_answers} correct out of ${r.total_questions} · ${r.incorrect_answers} incorrect`,
    )}</p>${r.auto ? `<p>${t("انتهى الوقت وتم تسليم الامتحان.", "Time is up and the exam was submitted.")}</p>` : ""}</div><h3>${t("مراجعة إجابات الامتحان", "Exam answer review")}</h3>` +
    (lastExamReview || [])
      .map(
        (q, i) =>
          `<article class="live-question-card" data-qnav-state="${q.is_correct ? "correct" : "wrong"}"><div class="question-meta">${t(`سؤال ${i + 1}`, `QUESTION ${i + 1}`)} · ${q.is_correct ? t("صحيحة", "CORRECT") : t("خاطئة", "INCORRECT")}</div><h3>${esc(repairLigatures(q.question_text))}</h3><div class="exam-review-options">${(q.options || []).map((option, j) => `<div class="exam-review-option ${j === Number(q.correct_option) ? "is-correct-review" : ""} ${q.selected_option !== null && j === Number(q.selected_option) && !q.is_correct ? "is-wrong-review" : ""}"><span>${optionLabel(j, repairLigatures(option))}</span><strong>${j === Number(q.correct_option) ? "✓" : q.selected_option !== null && j === Number(q.selected_option) ? "✕" : ""}</strong></div>`).join("")}</div></article>`,
      )
      .join("");
  // one grid at a time: the runner's numbers step aside for the review's
  $("examQuestions")?.querySelectorAll("[data-qnav]").forEach((nav) => nav.remove());
  mountQuestionNav(root, { mode: "review", cardSelector: "[data-qnav-state]" });
  if ($("examRunnerSub"))
    $("examRunnerSub").textContent = t(
      "تم تسليم الامتحان. يمكنك مراجعة إجاباتك أدناه.",
      "Exam submitted. Review your answers below.",
    );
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
  lastExamResult = { ...r, auto, examId: state.examId };
  const review = await db.rpc("get_custom_exam_review", { p_exam_id: state.examId });
  if (review.error) {
    $("examResult").innerHTML = `<p>${esc(review.error.message)}</p>`;
    return;
  }
  lastExamReview = review.data || [];
  renderExamResult();
  $("submitCustomExam").hidden = true;
  setExamRunning(false);
  await Promise.all([loadStats(), loadMistakes(), loadExamHistory()]);
}

// While an exam is running the builder is hidden, so a second exam cannot be
// started in the middle of the first one. Submitting brings it back.
function setExamRunning(running) {
  const builder = document.querySelector(".custom-test");
  if (builder) builder.classList.toggle("is-hidden-while-exam", running);
}

function examHistoryDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const en = document.documentElement.lang === "en";
  return date.toLocaleString(en ? "en-GB" : "ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
}

export async function loadExamHistory() {
  const root = $("examHistoryList");
  if (!root) return;
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل سجل الاختبارات...", "Loading exam history..."))}</p>`;
  const { data, error } = await db.rpc("get_my_custom_exam_history");
  if (error) {
    root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
    return;
  }
  const rows = data || [];
  if (!rows.length) {
    root.innerHTML = `<div class="empty-state"><p>${esc(t("لم تسلّم أي اختبارات حتى الآن.", "You have not submitted any exam yet."))}</p></div>`;
    return;
  }
  root.innerHTML = rows
    .map(
      (exam, i) =>
        `<article class="exam-history-row" data-history-exam="${exam.exam_id}"><div class="exam-history-info"><strong>${esc(exam.lesson_names || t("دروس متعددة", "Multiple lessons"))}</strong><small>${exam.submitted_at ? esc(examHistoryDate(exam.submitted_at)) : ""}</small><b class="exam-history-score">${Number(exam.total_questions) ? Math.round((Number(exam.score || 0) * 100) / Number(exam.total_questions)) : 0}% · ${exam.score || 0}/${exam.total_questions || 0}</b></div><div class="exam-history-actions"><button type="button" class="history-view-btn" data-view-exam="${exam.exam_id}" title="عرض نتيجة الاختبار" aria-label="عرض نتيجة الاختبار"><svg class="ico"><use href="#i-eye"/></svg></button><button type="button" class="history-delete-btn" data-delete-exam="${exam.exam_id}" title="حذف الاختبار من السجل" aria-label="حذف الاختبار"><svg class="ico"><use href="#i-trash"/></svg></button></div></article>`,
    )
    .join("");
  root.querySelectorAll("[data-view-exam]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const id = btn.dataset.viewExam;
      const panel = $("examHistoryReview");
      panel.hidden = false;
      panel.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل نتيجة الاختبار...", "Loading the exam result..."))}</p>`;
      const { data, error } = await db.rpc("get_custom_exam_review", { p_exam_id: id });
      if (error) {
        panel.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
        return;
      }
      const exam = rows.find((x) => String(x.exam_id) === String(id));
      panel.innerHTML = `<div class="panel-heading"><h3>${esc(t("نتيجة", "Result"))} ${esc(btn.closest(".exam-history-row").querySelector(".exam-history-info strong").textContent)}</h3><button type="button" class="text-button" id="closeExamHistoryReview">${esc(t("إغلاق", "Close"))}</button></div>${(data || []).map((q, j) => `<article class="live-question-card"><div class="question-meta">${t(`سؤال ${j + 1}`, `QUESTION ${j + 1}`)} · ${q.is_correct ? t("صحيحة", "CORRECT") : t("خاطئة", "INCORRECT")}</div><h3>${esc(repairLigatures(q.question_text))}</h3><div class="exam-review-options">${(q.options || []).map((option, k) => `<div class="exam-review-option ${k === Number(q.correct_option) ? "is-correct-review" : ""} ${q.selected_option !== null && k === Number(q.selected_option) && !q.is_correct ? "is-wrong-review" : ""}"><span>${optionLabel(k, repairLigatures(option))}</span><strong>${k === Number(q.correct_option) ? "✓" : q.selected_option !== null && k === Number(q.selected_option) ? "✕" : ""}</strong></div>`).join("")}</div></article>`).join("")}`;
      $("closeExamHistoryReview")?.addEventListener("click", () => {
        panel.hidden = true;
        panel.innerHTML = "";
      });
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }),
  );
  root.querySelectorAll("[data-delete-exam]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (
        !confirm(
          t(
            "هل تريد حذف هذا الاختبار ونتيجته من سجل الاختبارات؟ ستظل محاولاته ضمن إحصائيات التعلم وقائمة الإجابات الخاطئة.",
            "Delete this exam and its result from the history? Its attempts stay in your learning stats and wrong-answer list.",
          ),
        )
      )
        return;
      btn.disabled = true;
      const { error } = await db.rpc("delete_my_custom_exam", { p_exam_id: btn.dataset.deleteExam });
      if (error) {
        btn.disabled = false;
        alert(t("تعذر حذف الاختبار: ", "Could not delete the exam: ") + error.message);
        return;
      }
      if (lastExamResult && String(lastExamResult.examId) === String(btn.dataset.deleteExam)) {
        lastExamResult = null;
        lastExamReview = null;
        renderExamResult();
        if ($("submitCustomExam")) $("submitCustomExam").hidden = true;
      }
      if (!$("examHistoryReview").hidden) {
        $("examHistoryReview").hidden = true;
        $("examHistoryReview").innerHTML = "";
      }
      await loadExamHistory();
    }),
  );
}

// The exam runner redraws its own labels from the questions already loaded, so
// switching language never sends another request.
function refreshExamLabels() {
  const root = $("examQuestions");
  if (!root || !state.examQuestions.length) return;
  root.querySelectorAll("[data-exam-q]").forEach((card, i) => {
    const meta = card.querySelector(".question-meta");
    if (meta)
      meta.textContent = t(
        `سؤال ${i + 1} / ${state.examQuestions.length}`,
        `QUESTION ${i + 1} / ${state.examQuestions.length}`,
      );
    const chosen = state.examAnswers[card.dataset.examQ];
    const answerState = card.querySelector(".answer-state");
    if (answerState)
      answerState.textContent =
        chosen === undefined || chosen === null
          ? t("لم تتم الإجابة بعد", "Not answered yet")
          : t(`تم تحديد الإجابة: ⁦${"ABCD"[chosen]}⁩`, `Answer selected: ${"ABCD"[chosen]}`);
    const flag = card.querySelector("[data-mark-review]");
    if (flag)
      flag.textContent = flag.classList.contains("marked-review")
        ? t("⚑ تم وضع علامة للمراجعة", "⚑ Flagged for review")
        : t("⚑ وضع علامة للمراجعة", "⚑ Flag for review");
  });
  if (!examHasTimer && $("examRunnerSub") && !$("submitCustomExam")?.hidden)
    $("examRunnerSub").textContent = t(
      "بدون مؤقت · لن تظهر الإجابات أو التفسيرات قبل التسليم.",
      "No timer · answers and explanations stay hidden until you submit.",
    );
}

document.addEventListener("medq:language", () => {
  refreshExamLabels();
  if (lastExamResult) renderExamResult();
});
