// Wrong answers and favorites: the subject > lesson tree, the review cards and
// the shared question tools (favorite, note, report, book reference).

import { db } from "./config.js";
import { $, esc, isSubjectWidePastLecture, optionLabel, state } from "./core.js";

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
  button.setAttribute("aria-label", active ? "إزالة من المفضلة" : "إضافة للمفضلة");
  button.title = active ? "إزالة من المفضلة" : "إضافة للمفضلة";
  const icon = button.querySelector("span");
  if (icon) icon.textContent = active ? "♥" : "♡";
  button.classList.toggle("is-favorite", active);
}

export async function bindFavoriteButtons(root, afterChange = null) {
  if (!root) return;
  const buttons = [...root.querySelectorAll("[data-favorite]")];
  if (!buttons.length) return;
  if (!state.favoritesCacheReady) {
    const { data: auth } = await db.auth.getUser();
    if (auth?.user) {
      const { data: savedRows, error } = await db
        .from("favorites")
        .select("question_id")
        .eq("student_id", auth.user.id);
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
      const { data: authData } = await db.auth.getUser();
      const user = authData?.user;
      if (!user) {
        button.disabled = false;
        return;
      }
      const result = wasFavorite
        ? await db.from("favorites").delete().eq("student_id", user.id).eq("question_id", questionId)
        : await db
            .from("favorites")
            .upsert(
              { student_id: user.id, question_id: questionId },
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
      subjectsMap.set(subjectKey, { name: row.subject_name || "مادة غير محددة", rows: [] });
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
              ? "كل أسئلة السنين السابقة للمادة"
              : row.lecture_title || "درس غير محدد",
            rows: [],
          });
        lecturesMap.get(lectureKey).rows.push(row);
      });
      const lessonMarkup = [...lecturesMap.entries()]
        .map(
          ([lessonId, lesson]) =>
            `<details class="medq-tree-group medq-tree-lesson"><summary><span>${esc(lesson.title)}</span><small>${lesson.rows.length} سؤال</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-lesson="${esc(lessonId)}" title="حذف أخطاء هذا الدرس" aria-label="حذف أخطاء هذا الدرس">⌫</button>` : ""}</summary><div class="medq-tree-content">${lesson.rows.map(cardRenderer).join("")}</div></details>`,
        )
        .join("");
      const count = subject.rows.length;
      return `<details class="medq-tree-group medq-tree-subject"><summary><span>${esc(subject.name)}</span><small>${count} سؤال</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-subject="${esc(subject.rows[0].subject_id)}" title="حذف أخطاء هذه المادة" aria-label="حذف أخطاء هذه المادة">⌫</button>` : ""}</summary><div class="medq-tree-content">${lessonMarkup}</div></details>`;
    })
    .join("");
}

export function renderQuestionTreeSection(title, rows, cardRenderer) {
  if (!rows?.length) return "";
  return `<section class="medq-question-section"><h2>${esc(title)}</h2>${renderQuestionTree(rows, cardRenderer)}</section>`;
}

export function renderWrongQuestionCard(q) {
  const options = (q.options || [])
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
    ? "كل أسئلة السنين السابقة للمادة"
    : q.lecture_title || "درس غير محدد";
  return `<article class="mistake-item favorite-question-card" data-wrong-card="${q.question_id}"><div class="favorite-question-head"><div class="mistake-head"><span>${esc(q.subject_name || "مادة غير محددة")} · ${esc(lectureTitle)}</span><span class="wrong-tag">إجابة خاطئة</span></div><div class="wrong-question-actions"><button type="button" class="heart-btn" data-favorite="${q.question_id}" aria-pressed="false" aria-label="إضافة للمفضلة" title="إضافة للمفضلة"><span>♡</span></button><button type="button" class="single-delete-btn" data-delete-wrong-question="${q.question_id}" title="حذف من الإجابات الخاطئة" aria-label="حذف السؤال من الإجابات الخاطئة">⌫</button></div></div><h3 class="medical-question">${esc(q.question_text)}</h3><div class="mistake-options">${options}</div><div class="answer-review"><p>إجابتك: <b class="wrong-text">${esc(optionLabel(q.your_answer, (q.options || [])[q.your_answer]))}</b></p><p>الإجابة الصحيحة: <b class="correct-text">${esc(optionLabel(q.correct_option, (q.options || [])[q.correct_option]))}</b></p></div>${q.explanation_excerpt ? `<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button>` : ""}<div class="book-reference" hidden></div></article>`;
}

export function renderFavoriteQuestionCard(q) {
  const options = (q.options || [])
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
    `<article class="favorite-sample favorite-question-card"><div class="favorite-question-head"><h3 class="medical-question">${esc(q.question_text)}</h3><button type="button" class="heart-btn is-favorite" data-favorite="${q.question_id}" aria-pressed="true" aria-label="إزالة من المفضلة" title="إزالة من المفضلة"><span>♥</span></button></div><ul class="favorite-options">${options}</ul>${q.selected_option !== null && q.selected_option !== undefined ? `<small class="muted">${q.is_correct ? "إجابتك السابقة صحيحة" : "إجابتك السابقة غير صحيحة"}</small>` : '<small class="muted">لم يسبق لك حل هذا السؤال.</small>'}` +
    (q.explanation_excerpt
      ? `<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button><div class="book-reference" hidden></div>`
      : "") +
    `</article>`
  );
}

export function cleanBookExplanation(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  const explicit = text.match(
    /(?:explanation|rationale|answer\s+explanation|التفسير|الشرح)\s*[:\-]\s*([\s\S]+)/i,
  );
  if (explicit?.[1]?.trim()) return explicit[1].trim();
  const optionMarkers = (text.match(/(?:^|\s)(?:\([a-d]\)|[a-d][).:\-])\s+/gi) || []).length;
  if (optionMarkers >= 3) return "";
  return text;
}

export async function bindBookReferences(root) {
  root.querySelectorAll("[data-reference]").forEach((b) =>
    b.addEventListener("click", async () => {
      const box = b.nextElementSibling;
      if (!box.hidden) {
        box.hidden = true;
        b.textContent = "عرض التفسير من الكتاب";
        return;
      }
      if (!box.dataset.loaded) {
        const { data, error } = await db.rpc("get_question_book_reference", {
          p_question_id: b.dataset.reference,
        });
        const r = Array.isArray(data) ? data[0] : data;
        const explanation = cleanBookExplanation(r?.source_paragraph);
        if (!error && !explanation) {
          b.hidden = true;
          box.dataset.loaded = "1";
          return;
        }
        box.textContent = error
          ? error.message
          : `${r.book_title || "Book"}${r.source_page ? ` · Page ${r.source_page}` : ""}\n\n${explanation}`;
        box.dataset.loaded = "1";
      }
      box.hidden = false;
      b.textContent = "إخفاء التفسير";
    }),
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
  }
  rows = rows || [];
  const practiceRows = rows.filter((r) => r.source_type !== "previous_year");
  const pastRows = rows.filter((r) => r.source_type === "previous_year");
  $("mistakeCount") && ($("mistakeCount").textContent = `${rows.length} سؤال`);
  root.innerHTML =
    (practiceRows.length
      ? `<section class="medq-question-section"><h2>المواد</h2>${renderQuestionTree(practiceRows, renderWrongQuestionCard, true)}</section>`
      : "") +
      (pastRows.length
        ? `<section class="medq-question-section"><h2>أسئلة السنين السابقة</h2>${renderQuestionTree(pastRows, renderWrongQuestionCard, true)}</section>`
        : "") ||
    '<div class="empty-state"><h3>لا توجد إجابات خاطئة حتى الآن</h3><p>بعد حل الأسئلة ستظهر أخطاؤك هنا.</p></div>';
  await bindFavoriteButtons(root);
  await bindBookReferences(root);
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
        const scope = questionId
          ? "هذا السؤال"
          : lectureId
            ? "كل الإجابات الخاطئة في هذا الدرس"
            : "كل الإجابات الخاطئة في هذه المادة";
        if (
          !confirm(
            `هل تريد حذف ${scope} من قائمة الإجابات الخاطئة؟ لن تُحذف الأسئلة أو المفضلة أو نتائج الاختبارات.`,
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
          alert("تعذر الحذف: " + error.message);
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
  rows = rows || [];
  if (!rows.length) {
    root.innerHTML =
      '<div class="empty-state"><h3>لم تحفظ أسئلة بعد</h3><p>يمكنك حفظ أي سؤال للمراجعة لاحقًا.</p></div>';
    return;
  }
  const practiceRows = rows.filter((q) => q.source_type !== "previous_year");
  const pastRows = rows.filter((q) => q.source_type === "previous_year");
  root.innerHTML =
    renderQuestionTreeSection("المواد", practiceRows, renderFavoriteQuestionCard) +
    renderQuestionTreeSection("أسئلة السنين السابقة", pastRows, renderFavoriteQuestionCard);
  await bindFavoriteButtons(root, async () => {
    await loadFavorites();
  });
}

export async function loadFavorites() {
  if (state.favoritesReadInFlight) return state.favoritesReadInFlight;
  state.favoritesReadInFlight = loadFavoritesImplementation();
  try {
    return await state.favoritesReadInFlight;
  } finally {
    state.favoritesReadInFlight = null;
  }
}
