// Semester, subject and lecture data: loads the catalog and fills the pickers
// used by the practice, exam and admin screens.

import { db } from "./config.js";
import { $, esc, isSubjectWidePastLecture, say, state, t } from "./core.js";
import { showPage } from "./ui.js";
import { loadQuestions } from "./practice.js";
import {
  CATALOG_MIN_AGE,
  cacheAge,
  cacheDrop,
  cacheKey,
  cachePeek,
  cachePut,
  currentUserId,
  getMyProfile,
  singleFlight,
} from "./perf.js";

// The catalog is the same rows for every screen, so it is cached: the last copy
// paints at once, a quiet refresh keeps it honest, and the semester and the user
// are part of the key so a switch can never show the wrong rows.
export async function loadCatalog({ force = false } = {}) {
  const userId = await currentUserId();
  const scope = state.currentUserIsAdmin
    ? `admin:${state.activeAdminSemesterId || "all"}`
    : "student";
  const key = cacheKey("catalog", userId || "anon", scope);
  // An admin edit forces: the cached copy goes now and the fresh rows replace
  // it, so no screen can paint the old subject or lecture name.
  if (force) cacheDrop("catalog");
  const cached = force ? null : cachePeek(key);
  if (cached) {
    // Stale-while-revalidate: the last copy paints at once, and the refresh
    // runs behind it once a day rather than on every screen.
    applyCatalog(cached);
    if (cacheAge(key) > CATALOG_MIN_AGE) refreshCatalog(userId, scope, key).catch(() => {});
    return;
  }
  await refreshCatalog(userId, scope, key);
}

async function refreshCatalog(userId, scope, key) {
  const payload = await singleFlight(`catalog:${userId}:${scope}`, async () => {
    // Independent reads travel together: the semesters and the student's own
    // profile (already in hand from the shell) start at the same moment.
    const [semResult, profile] = await Promise.all([
      db.from("semesters").select("id,semester_number,name,is_active").order("semester_number"),
      state.currentUserIsAdmin ? Promise.resolve(null) : getMyProfile(),
    ]);
    if (semResult.error) throw semResult.error;
    const semesters = semResult.data || [];
    // An admin is not tied to a semester: the top-bar selector is the scope, and
    // it falls back to the last one used, then to the first semester, so the
    // first paint already reads one semester instead of every semester at once.
    if (state.currentUserIsAdmin && !state.activeAdminSemesterId && semesters.length) {
      const savedAdminSemester = localStorage.getItem("medq-admin-active-semester");
      state.activeAdminSemesterId = semesters.some((x) => x.id === savedAdminSemester)
        ? savedAdminSemester
        : semesters[0].id;
    }
    const studentSemesterId = state.currentUserIsAdmin
      ? state.studentSemesterId
      : profile?.semester_id || null;
    const selectedSemester = state.currentUserIsAdmin
      ? state.activeAdminSemesterId
      : studentSemesterId;
    let subjectQuery = db
      .from("subjects")
      .select("id,name,description,semester_id")
      .eq("is_active", true)
      .order("name");
    if (selectedSemester) subjectQuery = subjectQuery.eq("semester_id", selectedSemester);
    const { data: subjects, error } = await subjectQuery;
    if (error) throw error;
    let lectures = [];
    if (subjects?.length) {
      const { data: ls, error: le } = await db
        .from("lectures")
        .select("id,subject_id,title,lecture_order")
        .in(
          "subject_id",
          subjects.map((x) => x.id),
        )
        .order("lecture_order");
      if (le) throw le;
      lectures = ls || [];
    }
    return { semesters, studentSemesterId, subjects: subjects || [], lectures };
  });
  cachePut(key, payload);
  applyCatalog(payload);
  return payload;
}

function applyCatalog({ semesters, studentSemesterId, subjects, lectures }) {
  state.semesters = semesters;
  state.studentSemesterId = studentSemesterId;
  state.subjects = subjects;
  state.lectures = lectures;
  for (const [subjectId, lectureId] of [
    ["practiceSubject", "practiceLecture"],
    ["pastSubject", "pastLecture"],
  ]) {
    const s = $(subjectId),
      l = $(lectureId);
    if (!s || !l) continue;
    s.innerHTML =
      '<option value="">اختر المادة</option>' +
      state.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
    s.onchange = () => {
      fillLectureSelect(s.value, l);
      reloadLessonQuestions(l);
    };
    l.onchange = () => reloadLessonQuestions(l);
  }
  renderExamLessonChoices();
  const container = $("liveSubjects");
  if (container) {
    container.innerHTML = state.subjects.length
      ? state.subjects
          .map((sub) => {
            const ls = state.lectures.filter(
              (x) => String(x.subject_id) === String(sub.id) && !isSubjectWidePastLecture(x),
            );
            return `<article class="subject-card" data-subject-card="${esc(sub.id)}"><div class="subject-top"><div class="subject-symbol">${esc(sub.name.slice(0, 2).toUpperCase())}</div><span class="pill">${esc(lessonCountLabel(ls.length))}</span></div><h3>${esc(sub.name)}</h3><p>${esc(sub.description || "")}</p>${state.currentUserIsAdmin ? `<div class="admin-row-actions"><button type="button" data-edit-subject="${sub.id}">تعديل المادة</button><button type="button" data-delete-subject="${sub.id}">حذف المادة</button></div>` : ""}<div class="lecture-list open">${ls.map((l) => `<div class="lecture-admin-row"><button type="button" class="lesson-open" data-open-lesson="${l.id}"><span class="lesson-name">${esc(l.title)}</span><span class="lesson-arrow" aria-hidden="true">›</span></button>${state.currentUserIsAdmin ? `<div class="lesson-menu-wrap"><button type="button" class="lesson-menu-btn" data-lesson-menu="${l.id}" aria-haspopup="true" aria-expanded="false" aria-label="خيارات الدرس" title="خيارات الدرس">⋯</button><div class="lesson-menu" data-lesson-menu-panel="${l.id}" hidden><button type="button" data-edit-lecture="${l.id}">تعديل الدرس</button><button type="button" class="danger" data-delete-lecture="${l.id}">حذف الدرس</button></div></div>` : ""}</div>`).join("") || '<p class="muted">لا توجد دروس مضافة بعد.</p>'}</div></article>`;
          })
          .join("")
      : '<div class="empty-state"><h3>لا توجد مواد متاحة حاليًا</h3><p>سيتم عرض مواد سمسترك هنا بعد أن تضيفها الإدارة.</p></div>';
    container.querySelectorAll("[data-lesson-menu]").forEach((btn) =>
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        const panel = container.querySelector(`[data-lesson-menu-panel="${btn.dataset.lessonMenu}"]`);
        if (!panel) return;
        const willOpen = panel.hidden;
        container.querySelectorAll("[data-lesson-menu-panel]").forEach((p) => {
          p.hidden = true;
        });
        container.querySelectorAll("[data-lesson-menu]").forEach((b) => b.setAttribute("aria-expanded", "false"));
        panel.hidden = !willOpen;
        btn.setAttribute("aria-expanded", String(willOpen));
      }),
    );
    container.querySelectorAll("[data-open-lesson]").forEach((b) =>
      b.addEventListener("click", () => {
        $("practiceSubject").value =
          state.lectures.find((x) => String(x.id) === String(b.dataset.openLesson))?.subject_id || "";
        fillLectureSelect($("practiceSubject").value, $("practiceLecture"));
        $("practiceLecture").value = b.dataset.openLesson;
        if ($("redoLesson")) $("redoLesson").disabled = false;
        showPage("practice", { updateTitle: false });
        loadQuestions("practice", b.dataset.openLesson, "practiceQuestions");
      }),
    );
    container.querySelectorAll("[data-edit-subject]").forEach((b) =>
      b.addEventListener("click", async () => {
        const item = state.subjects.find((x) => String(x.id) === b.dataset.editSubject);
        const name = prompt("اسم المادة:", item?.name || "");
        if (name === null) return;
        const description = prompt("وصف المادة:", item?.description || "");
        if (description === null) return;
        const { error } = await db
          .from("subjects")
          .update({ name: name.trim(), description: description.trim() })
          .eq("id", b.dataset.editSubject);
        if (error) {
          alert(error.message);
          return;
        }
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      }),
    );
    container.querySelectorAll("[data-delete-subject]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.dataset.deleteSubject;
        const child = state.lectures.filter((x) => String(x.subject_id) === String(id));
        if (child.length) {
          alert("لا يمكن حذف المادة الآن: احذف دروسها وأسئلتها أولًا حتى لا نفقد محتوى مرتبطًا بها.");
          return;
        }
        if (!confirm("تأكيد حذف المادة؟ لا يمكن التراجع عن هذا الإجراء.")) return;
        const { error } = await db.from("subjects").delete().eq("id", id);
        if (error) {
          alert(error.message);
          return;
        }
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      }),
    );
    container.querySelectorAll("[data-edit-lecture]").forEach((b) =>
      b.addEventListener("click", async () => {
        const item = state.lectures.find((x) => String(x.id) === b.dataset.editLecture);
        const title = prompt("اسم الدرس:", item?.title || "");
        if (title === null || !title.trim()) return;
        const { error } = await db
          .from("lectures")
          .update({ title: title.trim() })
          .eq("id", b.dataset.editLecture);
        if (error) {
          alert(error.message);
          return;
        }
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      }),
    );
    container.querySelectorAll("[data-delete-lecture]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.dataset.deleteLecture;
        const { count, error: countError } = await db
          .from("questions")
          .select("id", { count: "exact", head: true })
          .eq("lecture_id", id);
        if (countError) {
          alert(countError.message);
          return;
        }
        if (count) {
          alert(`هذا الدرس مرتبط بـ ${count} سؤال. احذف الأسئلة أولًا من إدارة الأسئلة لتجنب حذفها تلقائيًا.`);
          return;
        }
        if (!confirm("تأكيد حذف الدرس؟")) return;
        const { error } = await db.from("lectures").delete().eq("id", id);
        if (error) {
          alert(error.message);
          return;
        }
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      }),
    );
  }
}

// Changing the subject or the lesson must refresh the question area at once:
// the lesson list is rebuilt from the new subject, and the cards on screen are
// replaced instead of leaving the previous lesson's questions until a reload.
// With no lesson chosen yet the area is cleared and a hint is shown.
async function reloadLessonQuestions(lectureSelect) {
  const isPast = lectureSelect?.id === "pastLecture";
  const source = isPast ? "previous_year" : "practice";
  const targetId = isPast ? "pastQuestions" : "practiceQuestions";
  const root = $(targetId);
  if (!root) return;
  const lectureId = lectureSelect?.value || "";
  if (!lectureId) {
    root.innerHTML = "";
    say(targetId, t("اختر الدرس أولًا.", "Choose the lesson first."), true);
    return;
  }
  if (!isPast && $("redoLesson")) $("redoLesson").disabled = false;
  await loadQuestions(source, lectureId, targetId);
}

export function fillLectureSelect(subjectId, node) {
  let rows = state.lectures.filter((x) => String(x.subject_id) === String(subjectId));
  if (node?.id === "pastLecture") rows = rows.filter(isSubjectWidePastLecture);
  else rows = rows.filter((x) => !isSubjectWidePastLecture(x));
  node.innerHTML =
    '<option value="">اختر الدرس</option>' +
    rows
      .map(
        (x) =>
          `<option value="${x.id}">${esc(isSubjectWidePastLecture(x) ? "كل أسئلة السنوات السابقة للمادة" : x.title)}</option>`,
      )
      .join("");
}

export function renderExamLessonChoices() {
  const root = $("examLessonChoices");
  if (!root) return;
  root.innerHTML = state.subjects.length
    ? state.subjects
        .map((sub) => {
          const ls = state.lectures.filter((x) => String(x.subject_id) === String(sub.id));
          return `<div class="exam-subject-group"><h3>${esc(sub.name)}</h3>${ls.map((l) => `<label class="exam-lesson-option"><input type="checkbox" value="${l.id}" class="exam-lesson-check"> ${esc(isSubjectWidePastLecture(l) ? "كل أسئلة السنوات السابقة للمادة" : l.title)}</label>`).join("") || "<small>لا توجد دروس.</small>"}</div>`;
        })
        .join("")
    : '<p class="muted">لا توجد مواد أو دروس في سمسترك حتى الآن.</p>';
}

// "1 Lessons" was wrong in both languages; the count follows the page language
// and Arabic gets its own plural forms.
function lessonCountLabel(n) {
  return t(
    n === 0 ? "لا دروس" : n === 1 ? "درس واحد" : n === 2 ? "درسان" : n <= 10 ? `${n} دروس` : `${n} درسًا`,
    n === 1 ? "1 lesson" : `${n} lessons`,
  );
}

export function fillAdminSubjectSelects() {
  const semesterOptions =
    '<option value="">اختر السمستر</option>' +
    state.semesters.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  ["adminSemester", "adminStudentSemester", "bookSemester"].forEach((id) => {
    if ($(id)) {
      const old = $(id).value;
      $(id).innerHTML = semesterOptions;
      if (old && state.semesters.some((x) => x.id === old)) $(id).value = old;
      else if (state.semesters.length) $(id).value = state.semesters[0].id;
    }
  });
  const adminSubjects = state.subjects;
  const opts =
    '<option value="">اختر المادة</option>' +
    adminSubjects
      .map((x) => `<option value="${x.id}">${esc(x.name)}</option>`)
      .join("");
  if ($("adminSubjectSelect")) $("adminSubjectSelect").innerHTML = opts;
  if (state.activeAdminSemesterId && $("adminSemester"))
    $("adminSemester").value = state.activeAdminSemesterId;
  fillBookSubjects();
  if ($("bookSemester")) $("bookSemester").onchange = fillBookSubjects;
  if ($("adminSemester"))
    $("adminSemester").onchange = async () => {
      const chosen = $("adminSemester").value;
      if (!chosen) return;
      state.activeAdminSemesterId = chosen;
      localStorage.setItem("medq-admin-active-semester", chosen);
      cacheDrop("catalog");
      if ($("adminGlobalSemester")) $("adminGlobalSemester").value = chosen;
      await loadCatalog({ force: true });
      fillAdminSubjectSelects();
    };
  if ($("manualQuestionLesson"))
    $("manualQuestionLesson").innerHTML =
      '<option value="">اختر الدرس</option>' +
      state.lectures
        .map(
          (l) =>
            `<option value="${l.id}">${esc(state.subjects.find((x) => String(x.id) === String(l.subject_id))?.name || "")} · ${esc(l.title)}</option>`,
        )
        .join("");
  if ($("bookSubject")) $("bookSubject").onchange = () => fillAdminLessonSelect($("bookSubject").value);
  const updateUploadSourceUI = () => {
    const previous = $("bookSource")?.value === "previous_year";
    if ($("bookLessonWrap")) $("bookLessonWrap").hidden = previous;
    if ($("bookScope")) {
      if (previous) {
        $("bookScope").value = "whole_book";
        $("bookScope").disabled = true;
      } else $("bookScope").disabled = false;
    }
    if (previous && $("bookLesson")) $("bookLesson").value = "";
  };
  if ($("bookSource")) $("bookSource").onchange = updateUploadSourceUI;
  updateUploadSourceUI();
}

export function fillBookSubjects() {
  const sem = $("bookSemester")?.value || "";
  const list = state.subjects.filter((x) => x.semester_id === sem);
  if ($("bookSubject"))
    $("bookSubject").innerHTML =
      '<option value="">اختر المادة</option>' +
      list.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
  fillAdminLessonSelect($("bookSubject")?.value);
}

export function fillAdminLessonSelect(subjectId) {
  const node = $("bookLesson");
  if (!node) return;
  node.innerHTML =
    '<option value="">اختر الدرس</option>' +
    state.lectures
      .filter((x) => String(x.subject_id) === String(subjectId))
      .map((x) => `<option value="${x.id}">${esc(x.title)}</option>`)
      .join("");
}

// The lesson count on a subject card is the only wording in the cards that
// depends on the language, so a switch only rewrites that pill.
document.addEventListener("medq:language", () => {
  const container = $("liveSubjects");
  if (!container) return;
  container.querySelectorAll("[data-subject-card]").forEach((card) => {
    const subject = state.subjects.find((x) => String(x.id) === String(card.dataset.subjectCard));
    const pill = card.querySelector(".pill");
    if (!subject || !pill) return;
    const lessons = state.lectures.filter(
      (x) => String(x.subject_id) === String(subject.id) && !isSubjectWidePastLecture(x),
    ).length;
    pill.textContent = lessonCountLabel(lessons);
  });
});
