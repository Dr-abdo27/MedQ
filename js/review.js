// Wrong answers and favorites: the subject > lesson tree, the review cards and
// the shared question tools (favorite, note, report, book reference).

import { db } from "./config.js";
import { $, esc, isSubjectWidePastLecture, optionLabel, repairLigatures, state, t } from "./core.js";
import { currentUserId } from "./perf.js";

// The tree headers and the page total both show how many questions a group
// holds; the wording has to follow the page language, and Arabic needs its own
// plural forms.
const questionCountLabel = (n) =>
  t(
    n === 0 ? "لا أسئلة" : n === 1 ? "سؤال واحد" : n === 2 ? "سؤالان" : n <= 10 ? `${n} أسئلة` : `${n} سؤالًا`,
    n === 1 ? "1 question" : `${n} questions`,
  );

export function favoriteStorageKey() {
  return `medq-favorite-ids:${state.initializedForUser || "unknown"}`;
}

export function saveFavoriteIdsLocally() {
  try {
    localStorage.setItem(favoriteStorageKey(), JSON.stringify([...state.favoriteQuestionIds]));
  } catch (_) {}
}

export function restoreFavoriteIdsLocally() {
  try {
    const saved = JSON.parse(localStorage.getItem(favoriteStorageKey()) || "[]");
    if (Array.isArray(saved)) state.favoriteQuestionIds = new Set(saved.map(String));
  } catch (_) {}
}

export function setFavoriteButtonState(button, active) {
  button.dataset.favoriteActive = active ? "true" : "false";
  button.setAttribute("aria-pressed", active ? "true" : "false");
  const favoriteLabel = active ? t("إزالة من المفضلة", "Remove from favorites") : t("إضافة للمفضلة", "Add to favorites");
  button.setAttribute("aria-label", favoriteLabel);
  button.title = favoriteLabel;
  const icon = button.querySelector("span");
  if (icon) icon.textContent = active ? "♥" : "♡";
  button.classList.toggle("is-favorite", active);
}

export async function bindFavoriteButtons(root, afterChange = null) {
  if (!root) return;
  const buttons = [...root.querySelectorAll("[data-favorite]")];
  if (!buttons.length) return;
  if (!state.favoritesCacheReady) {
    const favoriteUserId = await currentUserId();
    if (favoriteUserId) {
      const { data: savedRows, error } = await db
        .from("favorites")
        .select("question_id")
        .eq("student_id", favoriteUserId);
      if (!error) {
        state.favoriteQuestionIds = new Set((savedRows || []).map((x) => String(x.question_id)));
        state.favoritesCacheReady = true;
        saveFavoriteIdsLocally();
      }
    }
  }
  buttons.forEach((button) => {
    setFavoriteButtonState(button, state.favoriteQuestionIds.has(String(button.dataset.favorite)));
    button.addEventListener("click", async () => {
      if (button.disabled) return;
      const questionId = button.dataset.favorite;
      const wasFavorite = button.dataset.favoriteActive === "true";
      button.disabled = true;
      const favoriteUserId = await currentUserId();
      if (!favoriteUserId) {
        button.disabled = false;
        return;
      }
      const result = wasFavorite
        ? await db.from("favorites").delete().eq("student_id", favoriteUserId).eq("question_id", questionId)
        : await db
            .from("favorites")
            .upsert(
              { student_id: favoriteUserId, question_id: questionId },
              { onConflict: "student_id,question_id" },
            );
      button.disabled = false;
      if (result.error) {
        console.error("Favorite toggle failed:", result.error);
        return;
      }
      if (wasFavorite) state.favoriteQuestionIds.delete(String(questionId));
      else state.favoriteQuestionIds.add(String(questionId));
      saveFavoriteIdsLocally();
      setFavoriteButtonState(button, !wasFavorite);
      if (state.favoriteRowsCache) {
        if (wasFavorite)
          state.favoriteRowsCache = state.favoriteRowsCache.filter(
            (row) => String(row.question_id) !== String(questionId),
          );
        else state.favoriteRowsCache = null;
      }
      if (afterChange) await afterChange(questionId, !wasFavorite);
    });
  });
}

export function renderQuestionTree(rows, cardRenderer, allowWrongDeletion = false) {
  const subjectsMap = new Map();
  (rows || []).forEach((row) => {
    const subjectKey = String(row.subject_id ?? row.subject_name ?? "unknown");
    if (!subjectsMap.has(subjectKey))
      subjectsMap.set(subjectKey, { name: row.subject_name || t("مادة غير محددة", "Unspecified subject"), rows: [] });
    subjectsMap.get(subjectKey).rows.push(row);
  });
  return [...subjectsMap.values()]
    .map((subject) => {
      const lecturesMap = new Map();
      subject.rows.forEach((row) => {
        const lectureKey = String(row.lecture_id ?? row.lecture_title ?? "unknown");
        if (!lecturesMap.has(lectureKey))
          lecturesMap.set(lectureKey, {
            title: isSubjectWidePastLecture({ title: row.lecture_title })
              ? t("كل أسئلة السنين السابقة للمادة", "All past-year questions for this subject")
              : row.lecture_title || t("درس غير محدد", "Unspecified lesson"),
            rows: [],
          });
        lecturesMap.get(lectureKey).rows.push(row);
      });
      const lessonMarkup = [...lecturesMap.entries()]
        .map(
          ([lessonId, lesson]) =>
            `<details class="medq-tree-group medq-tree-lesson" open><summary><span>${esc(lesson.title)}</span><small>${esc(questionCountLabel(lesson.rows.length))}</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-lesson="${esc(lessonId)}" title="${esc(t("حذف أخطاء هذا الدرس", "Delete the mistakes of this lesson"))}" aria-label="${esc(t("حذف أخطاء هذا الدرس", "Delete the mistakes of this lesson"))}"><svg class="ico"><use href="#i-trash"/></svg></button>` : ""}</summary><div class="medq-tree-content">${lesson.rows.map(cardRenderer).join("")}</div></details>`,
        )
        .join("");
      const count = subject.rows.length;
      return `<details class="medq-tree-group medq-tree-subject" open><summary><span>${esc(subject.name)}</span><small>${esc(questionCountLabel(count))}</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-subject="${esc(subject.rows[0].subject_id)}" title="${esc(t("حذف أخطاء هذه المادة", "Delete the mistakes of this subject"))}" aria-label="${esc(t("حذف أخطاء هذه المادة", "Delete the mistakes of this subject"))}"><svg class="ico"><use href="#i-trash"/></svg></button>` : ""}</summary><div class="medq-tree-content">${lessonMarkup}</div></details>`;
    })
    .join("");
}

export function renderQuestionTreeSection(title, rows, cardRenderer) {
  if (!rows?.length) return "";
  return `<section class="medq-question-section"><h2>${esc(title)}</h2>${renderQuestionTree(rows, cardRenderer)}</section>`;
}

export function renderWrongQuestionCard(q) {
  const repairedOptions = (q.options || []).map(repairLigatures);
  const options = repairedOptions
    .map((option, i) => {
      const isWrong = i === Number(q.your_answer),
        isCorrect = i === Number(q.correct_option);
      const cls = isWrong
        ? "mistake-option wrong-text"
        : isCorrect
          ? "mistake-option correct-text"
          : "mistake-option";
      const mark = isWrong ? " ✕" : isCorrect ? " ✓" : "";
      return `<div class="${cls}"><span>${"ABCD"[i]}. ${esc(option)}</span><strong>${mark}</strong></div>`;
    })
    .join("");
  const lectureTitle = isSubjectWidePastLecture({ title: q.lecture_title })
    ? t("كل أسئلة السنين السابقة للمادة", "All past-year questions for this subject")
    : q.lecture_title || t("درس غير محدد", "Unspecified lesson");
  return `<article class="mistake-item favorite-question-card" data-wrong-card="${q.question_id}"><div class="favorite-question-head"><div class="mistake-head"><span>${esc(q.subject_name || t("مادة غير محددة", "Unspecified subject"))} · ${esc(lectureTitle)}</span><span class="wrong-tag">${esc(t("إجابة خاطئة", "Wrong answer"))}</span></div><div class="wrong-question-actions"><button type="button" class="heart-btn" data-favorite="${q.question_id}" aria-pressed="false" aria-label="${esc(t("إضافة للمفضلة", "Add to favorites"))}" title="${esc(t("إضافة للمفضلة", "Add to favorites"))}"><span>♡</span></button><button type="button" class="single-delete-btn" data-delete-wrong-question="${q.question_id}" title="${esc(t("حذف من الإجابات الخاطئة", "Remove from wrong answers"))}" aria-label="${esc(t("حذف السؤال من الإجابات الخاطئة", "Remove this question from wrong answers"))}"><svg class="ico"><use href="#i-trash"/></svg></button></div></div><h3 class="medical-question">${esc(repairLigatures(q.question_text))}</h3><div class="mistake-options">${options}</div><div class="answer-review"><p>${esc(t("إجابتك: ", "Your answer: "))}<b class="wrong-text">${optionLabel(q.your_answer, repairedOptions[q.your_answer])}</b></p><p>${esc(t("الإجابة الصحيحة: ", "Correct answer: "))}<b class="correct-text">${optionLabel(q.correct_option, repairedOptions[q.correct_option])}</b></p></div></article>`;
}

export function renderFavoriteQuestionCard(q) {
  const repairedOptions = (q.options || []).map(repairLigatures);
  const options = repairedOptions
    .map((o, i) => {
      let cls = "favorite-option",
        mark = "";
      if (q.selected_option !== null && q.selected_option !== undefined) {
        if (i === Number(q.selected_option)) {
          cls += q.is_correct ? " correct" : " incorrect";
          mark = q.is_correct ? " ✓" : " ✕";
        }
        if (!q.is_correct && i === Number(q.correct_option)) {
          cls += " correct";
          mark = " ✓";
        }
      }
      return `<li class="${cls}"><span>${String.fromCharCode(65 + i)}. ${esc(o)}</span><strong>${mark}</strong></li>`;
    })
    .join("");
  return (
    `<article class="favorite-sample favorite-question-card"><div class="favorite-question-head"><h3 class="medical-question">${esc(repairLigatures(q.question_text))}</h3><button type="button" class="heart-btn is-favorite" data-favorite="${q.question_id}" aria-pressed="true" aria-label="${esc(t("إزالة من المفضلة", "Remove from favorites"))}" title="${esc(t("إزالة من المفضلة", "Remove from favorites"))}"><span>♥</span></button></div><ul class="favorite-options">${options}</ul>${q.selected_option !== null && q.selected_option !== undefined ? `<small class="muted">${esc(q.is_correct ? t("إجابتك السابقة صحيحة", "Your previous answer was correct") : t("إجابتك السابقة غير صحيحة", "Your previous answer was wrong"))}</small>` : `<small class="muted">${esc(t("لم يسبق لك حل هذا السؤال.", "You have not answered this question yet."))}</small>`}` +
    `</article>`
  );
}

export async function loadMistakesImplementation() {
  const root = $("mistakeQuestions");
  if (!root) return;
  let rows = state.wrongRowsCache;
  // Fetch full question records only on opening/refreshing this page—not per answer.
  // The page always renders question text and options, never an IDs-only list.
  if (!rows || state.wrongRowsCacheDirty) {
    const { data, error } = await db.rpc("get_my_wrong_questions", { p_subject_id: null });
    if (error) {
      root.textContent = error.message;
      return;
    }
    rows = data || [];
    state.wrongRowsCache = rows;
    state.wrongRowsCacheDirty = false;
    // The dashboard card and the notification bell read the same list, so they
    // always show the number of rows this page is holding.
    if ($("dashboardMistakes")) $("dashboardMistakes").textContent = String(rows.length);
    if ($("reviewCount")) $("reviewCount").textContent = String(rows.length);
  }
  renderMistakes(rows);
}

// Draws the wrong-answer list from rows already in memory, so the language
// switch can redraw it without reading anything again.
function renderMistakes(rows) {
  const root = $("mistakeQuestions");
  if (!root) return;
  rows = rows || [];
  const practiceRows = rows.filter((r) => r.source_type !== "previous_year");
  const pastRows = rows.filter((r) => r.source_type === "previous_year");
  $("mistakeCount") && ($("mistakeCount").textContent = questionCountLabel(rows.length));
  root.innerHTML =
    (practiceRows.length
      ? `<section class="medq-question-section"><h2>${esc(t("المواد", "Subjects"))}</h2>${renderQuestionTree(practiceRows, renderWrongQuestionCard, true)}</section>`
      : "") +
      (pastRows.length
        ? `<section class="medq-question-section"><h2>${esc(t("أسئلة السنين السابقة", "Past-year questions"))}</h2>${renderQuestionTree(pastRows, renderWrongQuestionCard, true)}</section>`
        : "") ||
    `<div class="empty-state"><h3>${esc(t("لا توجد إجابات خاطئة حتى الآن", "No wrong answers yet"))}</h3><p>${esc(t("بعد حل الأسئلة ستظهر أخطاؤك هنا.", "Your mistakes will appear here once you answer questions."))}</p></div>`;
  void bindFavoriteButtons(root);
  bindWrongAnswerDeleteButtons(root);
}

export async function loadMistakes() {
  if (state.mistakesReadInFlight) return state.mistakesReadInFlight;
  state.mistakesReadInFlight = loadMistakesImplementation();
  try {
    return await state.mistakesReadInFlight;
  } finally {
    state.mistakesReadInFlight = null;
  }
}

export function bindWrongAnswerDeleteButtons(root) {
  if (!root) return;
  root
    .querySelectorAll("[data-delete-wrong-question],[data-delete-wrong-lesson],[data-delete-wrong-subject]")
    .forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const questionId = btn.dataset.deleteWrongQuestion || null;
        const lectureId = btn.dataset.deleteWrongLesson || null;
        const subjectId = btn.dataset.deleteWrongSubject || null;
        if (
          !confirm(
            questionId
              ? t(
                  "هل تريد حذف هذا السؤال من قائمة الإجابات الخاطئة؟ لن تُحذف الأسئلة أو المفضلة أو نتائج الاختبارات.",
                  "Remove this question from the wrong-answers list? Questions, favorites and exam results are not deleted.",
                )
              : lectureId
                ? t(
                    "هل تريد حذف كل الإجابات الخاطئة في هذا الدرس؟ لن تُحذف الأسئلة أو المفضلة أو نتائج الاختبارات.",
                    "Remove all the wrong answers of this lesson? Questions, favorites and exam results are not deleted.",
                  )
                : t(
                    "هل تريد حذف كل الإجابات الخاطئة في هذه المادة؟ لن تُحذف الأسئلة أو المفضلة أو نتائج الاختبارات.",
                    "Remove all the wrong answers of this subject? Questions, favorites and exam results are not deleted.",
                  ),
          )
        )
          return;
        btn.disabled = true;
        const { data, error } = await db.rpc("dismiss_my_wrong_questions", {
          p_subject_id: subjectId ? Number(subjectId) : null,
          p_lecture_id: lectureId ? Number(lectureId) : null,
          p_question_id: questionId ? Number(questionId) : null,
        });
        if (error) {
          btn.disabled = false;
          alert(t("تعذر الحذف: ", "Could not delete: ") + error.message);
          return;
        }
        state.wrongRowsCacheDirty = true;
        await loadMistakes();
      }),
    );
}

export async function loadFavoritesImplementation() {
  const root = $("favoritesPanel");
  if (!root) return;
  let rows = state.favoriteRowsCache;
  if (!rows) {
    const { data, error } = await db.rpc("get_my_favorites_review");
    if (error) {
      root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
      return;
    }
    rows = data || [];
    state.favoriteRowsCache = rows;
    state.favoriteQuestionIds = new Set(rows.map((x) => String(x.question_id)));
    state.favoritesCacheReady = true;
    saveFavoriteIdsLocally();
  }
  renderFavorites(rows);
}

// Same as the wrong-answer list: drawn from memory so a language switch redraws
// it without a request.
function renderFavorites(rows) {
  const root = $("favoritesPanel");
  if (!root) return;
  rows = rows || [];
  if (!rows.length) {
    root.innerHTML = `<div class="empty-state"><h3>${esc(t("لم تحفظ أسئلة بعد", "No saved questions yet"))}</h3><p>${esc(t("يمكنك حفظ أي سؤال للمراجعة لاحقًا.", "You can save any question to review later."))}</p></div>`;
    return;
  }
  const practiceRows = rows.filter((q) => q.source_type !== "previous_year");
  const pastRows = rows.filter((q) => q.source_type === "previous_year");
  root.innerHTML =
    renderQuestionTreeSection(t("المواد", "Subjects"), practiceRows, renderFavoriteQuestionCard) +
    renderQuestionTreeSection(t("أسئلة السنين السابقة", "Past-year questions"), pastRows, renderFavoriteQuestionCard);
  void bindFavoriteButtons(root, async () => {
    await loadFavorites();
  });
}

// A language switch redraws these two lists from the rows already held; nothing
// is fetched again.
document.addEventListener("medq:language", () => {
  if ($("mistakeQuestions") && state.wrongRowsCache) renderMistakes(state.wrongRowsCache);
  if ($("favoritesPanel") && state.favoriteRowsCache) renderFavorites(state.favoriteRowsCache);
});

export async function loadFavorites() {
  if (state.favoritesReadInFlight) return state.favoritesReadInFlight;
  state.favoritesReadInFlight = loadFavoritesImplementation();
  try {
    return await state.favoritesReadInFlight;
  } finally {
    state.favoritesReadInFlight = null;
  }
}
