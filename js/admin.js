// Admin panel: catalog management, book uploads, the review queue, invitation
// codes and the user list.

import { db } from "./config.js";
import { $, esc, isStaleProcessingJob, keyLetter, repairLigatures, say, state, t } from "./core.js";
import { cacheDrop, getAdminUsers, getMyRole } from "./perf.js";
import { fillAdminSubjectSelects, loadCatalog } from "./catalog.js";
import { detect as detectAnswerKey } from "./answer-key-reader.js";
import { labelFromI18n, syncInvitationCodeToggle } from "./ui.js";

const isEn = () => document.documentElement.lang === "en";

const localeDate = (value) =>
  value ? new Date(value).toLocaleString(isEn() ? "en-GB" : "ar-EG-u-nu-latn") : "";

// Arabic counts a different form for 0, 1, 2, 3-10 and 11+, so the book row
// builds its own label instead of printing "4 سؤال مستورد".
function importedQuestionsLabel(count) {
  const n = Number(count) || 0;
  if (isEn()) return `${n} imported question${n === 1 ? "" : "s"}`;
  if (n === 0) return "لا أسئلة مستوردة";
  if (n === 1) return "سؤال واحد مستورد";
  if (n === 2) return "سؤالان مستوردان";
  if (n <= 10) return `${n} أسئلة مستوردة`;
  return `${n} سؤالًا مستوردًا`;
}

// An account with no stored name is identified by its email, never "بدون اسم".
const accountName = (user) => user?.full_name || user?.email || t("بدون اسم", "No name");

const optionTexts = (question) =>
  Array.from({ length: 4 }, (_, i) => String(question?.options?.[i] ?? ""));

const hasIncompleteOptions = (question) => optionTexts(question).some((x) => !x.trim());

// Books loaded for the pickers, so the question editor can relink a question to
// its source book without another read.
let bookRowsCache = [];

// A file the extraction function cannot read must never reach the admin as a
// bare status. The function now answers with its own reason and hint; an older
// one only returns a status, so its body is read for the reason instead.
const RAW_SERVER_TEXT = /non-2xx|status code|failed to fetch|networkerror|internal server error|pgrst|postgrest/i;

async function uploadFailureMessage(error, result = null) {
  let body = result && typeof result === "object" ? result : null;
  if (!body && error) {
    try {
      const parsed = await error?.context?.json();
      if (parsed && typeof parsed === "object") body = parsed;
    } catch (_) {
      body = null;
    }
  }
  const fallbackHint = t(
    "تأكد أن الملف يحتوي على أسئلة بأربعة اختيارات ومفتاح إجابات.",
    "Check that the file holds questions with four options and an answer key.",
  );
  const reason = String((isEn() ? body?.error_en || body?.error : body?.error || body?.error_en) || "").trim();
  const hint = String((isEn() ? body?.hint_en || body?.hint : body?.hint || body?.hint_en) || "").trim();
  // A reason written in the other language, or a raw status, is replaced by the
  // wording below so the admin always reads the page's own language and never a
  // server status.
  const otherLanguage = isEn()
    ? /[\u0600-\u06FF]/.test(reason) && !/[A-Za-z]/.test(reason)
    : /[A-Za-z]/.test(reason) && !/[\u0600-\u06FF]/.test(reason);
  if (reason && !RAW_SERVER_TEXT.test(reason) && !otherLanguage)
    return [reason, hint || fallbackHint].filter(Boolean).join(" ");
  const noQuestions = /no questions|no mcq|not found|لم أجد|لم يتم العثور|لا توجد أسئلة/i.test(
    String(body?.error || body?.message || ""),
  );
  return noQuestions
    ? t(`لم أجد أسئلة في الملف. ${fallbackHint}`, `No questions were found in the file. ${fallbackHint}`)
    : t(`تعذر قراءة الملف. ${fallbackHint}`, `The file could not be read. ${fallbackHint}`);
}

// One confirmation line in the panel the admin is working in.
function announceQuestion(text, areas = {}) {
  if (areas.list && $("questionsListMessage")) say("questionsListMessage", text);
  if (areas.queue && $("pendingQuestionsMessage")) say("pendingQuestionsMessage", text);
}

// The view reports the source book as a label, so it is matched back to the
// loaded book list by id or by title; no book is touched when neither matches.
function bookValueFor(question) {
  const raw = question?.source_book;
  if (raw === null || raw === undefined || raw === "") return "";
  const found = bookRowsCache.find((b) => String(b.id) === String(raw) || String(b.title) === String(raw));
  return found ? String(found.id) : "";
}

const STATUS_LABELS = {
  pending: ["بانتظار المراجعة", "Pending"],
  approved: ["معتمد", "Approved"],
  rejected: ["مرفوض", "Rejected"],
};

const statusLabel = (value) => {
  const pair = STATUS_LABELS[String(value || "")];
  return pair ? t(pair[0], pair[1]) : String(value || "");
};

export async function isAdmin() {
  // The shell already read the role; the shared read answers from that instead
  // of asking Supabase again for the same row.
  try {
    return await getMyRole();
  } catch (_) {
    return false;
  }
}

let uploadedBooksRows = [];

function renderUploadedBooks() {
  const root = $("uploadedBooksList");
  if (!root) return;
  if (!uploadedBooksRows.length) {
    root.innerHTML = `<p class="muted">${esc(t("لا توجد ملفات مرفوعة.", "No uploaded files."))}</p>`;
    return;
  }
  root.innerHTML = uploadedBooksRows
    .map(
      (row) =>
        `<article class="live-question-card"><h3>${esc(row.filename)}</h3><p>${esc(row.semesterName)} · ${esc(row.subjectName)} · ${esc(importedQuestionsLabel(row.importedCount))} · ${esc(row.status)}</p>${row.note ? `<p class="form-note">${esc(row.note)}</p>` : ""}<small class="muted">${esc(row.createdAt)}</small><div class="book-delete-actions"><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(row.id)}" data-delete-mode="preserve" ${row.busy ? `disabled title="${esc(t("المعالجة ما زالت نشطة", "Processing is still running"))}"` : ""}>${esc(t("حذف الكتاب فقط", "Delete the book only"))}</button><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(row.id)}" data-delete-mode="with_questions" ${row.busy ? `disabled title="${esc(t("المعالجة ما زالت نشطة", "Processing is still running"))}"` : ""}>${esc(t("حذف الكتاب مع أسئلته", "Delete the book and its questions"))}</button></div></article>`,
    )
    .join("");
  root.querySelectorAll("[data-delete-uploaded-book]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const row = uploadedBooksRows.find((x) => String(x.id) === String(btn.dataset.deleteUploadedBook));
      const mode = btn.dataset.deleteMode || "preserve";
      if (await deleteBooks([row?.book], mode, btn)) await refreshBookAdminViews();
    }),
  );
}

export async function loadUploadedBooks() {
  const root = $("uploadedBooksList");
  if (!root) return;
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل الملفات...", "Loading files..."))}</p>`;
  const { data: books, error } = await db
    .from("books")
    .select("id,title,original_filename,storage_path,created_at,semester_id,subject_id")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) {
    root.textContent = t("تعذر تحميل الملفات: ", "Could not load the files: ") + error.message;
    return;
  }
  if (!books?.length) {
    uploadedBooksRows = [];
    root.innerHTML = `<p class="muted">${esc(t("لا توجد ملفات مرفوعة حتى الآن.", "No files uploaded yet."))}</p>`;
    return;
  }
  const { data: subjectRows } = await db
    .from("subjects")
    .select("id,name")
    .in("id", [...new Set(books.map((b) => b.subject_id).filter(Boolean))]);
  const { data: jobs, error: jobsError } = await db
    .from("book_upload_jobs")
    .select("id,book_id,processing_status,processing_notes,created_at,updated_at")
    .in(
      "book_id",
      books.map((b) => b.id),
    )
    .order("created_at", { ascending: false });
  if (jobsError) {
    root.textContent = t("تعذر تحميل سجل المعالجة: ", "Could not load the processing log: ") + jobsError.message;
    return;
  }
  uploadedBooksRows = [];
  for (const book of books) {
    const related = (jobs || []).filter((j) => String(j.book_id) === String(book.id));
    let importedCount = 0;
    for (const job of related) {
      const { count, error: countError } = await db
        .from("questions")
        .select("id", { count: "exact", head: true })
        .ilike("source_reference", `%job:${job.id}%`);
      if (!countError) importedCount += count || 0;
    }
    const subject = (subjectRows || []).find((x) => String(x.id) === String(book.subject_id));
    const status =
      related
        .map((j) =>
          isStaleProcessingJob(j) ? t("معالجة متوقفة (يمكن حذفها)", "stalled (can be deleted)") : j.processing_status,
        )
        .join(isEn() ? ", " : "، ") || t("غير معالج", "not processed");
    const busy = related.some((j) => j.processing_status === "processing" && !isStaleProcessingJob(j));
    const semester = state.semesters.find((x) => String(x.id) === String(book.semester_id));
    // The reason a file failed is written to the job, so it is shown with the
    // row instead of staying invisible in a log nobody can open.
    const note = related
      .map((j) => String(j.processing_notes || "").trim())
      .find(Boolean) || "";
    uploadedBooksRows.push({
      id: book.id,
      book,
      filename: book.original_filename || book.title,
      semesterName: semester?.name || t("سمستر غير محدد", "No semester"),
      subjectName: subject?.name || t("مادة غير محددة", "No subject"),
      importedCount,
      status,
      note: note.length > 400 ? `${note.slice(0, 400)}…` : note,
      busy,
      createdAt: localeDate(book.created_at),
    });
  }
  renderUploadedBooks();
}

export async function refreshBookAdminViews() {
  const { data: remainingBooks } = await db
    .from("books")
    .select("id,title")
    .order("created_at", { ascending: false });
  bookRowsCache = remainingBooks || [];
  if ($("manualBookSelect"))
    $("manualBookSelect").innerHTML =
      `<option value="">${esc(t("بدون كتاب مرتبط", "No linked book"))}</option>` +
      (remainingBooks || []).map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join("");
  await loadUploadedBooks();
  await loadAdminStats();
}

export async function deleteBooks(books, mode = "preserve", button = null) {
  const selected = (books || []).filter(Boolean);
  if (!selected.length) {
    alert(t("لا توجد كتب لحذفها.", "There are no books to delete."));
    return false;
  }
  if (!["preserve", "with_questions"].includes(mode)) {
    alert(t("اختيار الحذف غير صحيح.", "That delete option is not valid."));
    return false;
  }
  const ids = selected.map((b) => b.id);
  const { data: jobs, error: jobsError } = await db
    .from("book_upload_jobs")
    .select("id,book_id,processing_status,created_at,updated_at")
    .in("book_id", ids);
  if (jobsError) {
    alert(t("تعذر فحص حالة معالجة الكتب: ", "Could not check the books' processing state: ") + jobsError.message);
    return false;
  }
  const active = (jobs || []).filter((j) => j.processing_status === "processing" && !isStaleProcessingJob(j));
  if (active.length) {
    alert(
      t(
        "هناك كتاب ما زالت معالجته نشطة. انتظر انتهاءها ثم حاول الحذف مرة أخرى.",
        "A book is still being processed. Wait for it to finish, then try again.",
      ),
    );
    return false;
  }
  const names = selected.map((b) => "• " + (b.original_filename || b.title)).join("\n");
  const destructive = mode === "with_questions";
  const description = destructive
    ? t(
        "سيتم حذف ملفات الكتب والأسئلة المرتبطة بها من بنك الأسئلة. سيؤدي ذلك إلى حذف مفاتيح الإجابات وسجلات المحاولات والمفضلة والتقدم المرتبطة بهذه الأسئلة إذا كانت مرتبطة بها بعلاقات الحذف في قاعدة البيانات. لا يمكن التراجع عن هذا الإجراء.",
        "The book files and their questions will be deleted from the question bank. Answer keys, attempts, favorites and progress tied to those questions are removed with them where the database relations cascade. This cannot be undone.",
      )
    : t(
        "سيتم حذف ملفات الكتب وسجلات الرفع فقط، مع الاحتفاظ بجميع الأسئلة المستخرجة ومفاتيح الإجابات وسجلات الطلاب ومراجع المصدر.",
        "Only the book files and their upload records are deleted. Every extracted question, answer key, student record and source reference is kept.",
      );
  if (!confirm(`${description}\n\n${names}\n\n${t("هل تريد المتابعة؟", "Continue?")}`)) return false;
  if (
    destructive &&
    !confirm(
      t(
        "تأكيد أخير: أنت تختار حذف الأسئلة المرتبطة بهذه الكتب أيضًا، وليس الملفات فقط. هل أنت متأكد؟",
        "Final confirmation: you are deleting the questions linked to these books as well, not only the files. Are you sure?",
      ),
    )
  )
    return false;
  const originalText = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = t("جارٍ الحذف...", "Deleting...");
  }
  try {
    const paths = selected.map((b) => b.storage_path).filter(Boolean);
    // Call the database operation first so a database rejection does not leave
    // book metadata removed while the storage file remains.
    const rpcName = destructive
      ? "admin_delete_books_with_questions"
      : "admin_delete_books_preserve_questions";
    const { data: deletedCount, error } = await db.rpc(rpcName, { p_book_ids: ids });
    if (error) throw new Error(error.message);
    if (Number(deletedCount) !== selected.length)
      console.warn("Deleted book count differs from requested count", deletedCount, selected.length);
    for (let i = 0; i < paths.length; i += 100) {
      const { error: storageError } = await db.storage.from("medq-books").remove(paths.slice(i, i + 100));
      if (storageError)
        console.error("Book metadata deleted but storage cleanup failed:", storageError.message);
    }
    return true;
  } catch (error) {
    alert(
      t("تعذر إكمال الحذف: ", "Could not finish deleting: ") +
        (error?.message || String(error)) +
        "\n" +
        t("لم يتم إكمال حذف سجلات الكتب.", "The book records were not deleted."),
    );
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText || t("حذف الكتاب", "Delete the book");
      // A language switch during the request would leave the captured text stale.
      labelFromI18n(button);
    }
  }
}

export async function initAdmin() {
  const admin = await isAdmin();
  const nav = document.querySelector('[data-page="admin"]');
  const usersNav = document.querySelector('[data-page="users"]');
  if (nav) nav.hidden = !admin;
  if (usersNav) usersNav.hidden = !admin;
  const globalSemester = $("adminGlobalSemester");
  if (globalSemester) globalSemester.hidden = !admin;
  if (!admin) {
    if (globalSemester) {
      globalSemester.disabled = true;
      globalSemester.value = "";
    }
    return;
  }
  const bookFileInput = $("bookUpload");
  if (bookFileInput) {
    bookFileInput.setAttribute(
      "accept",
      ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const uploadLabel = bookFileInput.closest("label");
    const uploadTitle = uploadLabel?.querySelector("b");
    const uploadHint = uploadLabel?.querySelector("small");
    if (uploadTitle)
      uploadTitle.textContent = t("رفع ملف أسئلة (PDF أو DOCX)", "Upload a question file (PDF or DOCX)");
    if (uploadHint)
      uploadHint.textContent = t(
        "PDF نصي أو Word DOCX فقط، بدون صور أو ملفات ممسوحة ضوئيًا",
        "Text PDF or Word DOCX only, no images or scanned files",
      );
  }
  if (globalSemester) {
    globalSemester.removeAttribute("hidden");
    globalSemester.style.display = "inline-block";
    globalSemester.disabled = false;
    globalSemester.innerHTML = state.semesters
      .map((x) => `<option value="${x.id}">${esc(x.name)}</option>`)
      .join("");
    const saved = localStorage.getItem("medq-admin-active-semester");
    state.activeAdminSemesterId = state.semesters.some((x) => x.id === saved)
      ? saved
      : state.semesters[0]?.id || null;
    globalSemester.value = state.activeAdminSemesterId || "";
    await loadCatalog({ force: true });
    fillAdminSubjectSelects();
    globalSemester.addEventListener("change", async () => {
      state.activeAdminSemesterId = globalSemester.value;
      localStorage.setItem("medq-admin-active-semester", state.activeAdminSemesterId);
      await loadCatalog({ force: true });
      fillAdminSubjectSelects();
    });
  }
  fillAdminSubjectSelects();
  const { data: bookRows } = await db
    .from("books")
    .select("id,title")
    .order("created_at", { ascending: false });
  bookRowsCache = bookRows || [];
  if ($("manualBookSelect"))
    $("manualBookSelect").innerHTML =
      `<option value="">${esc(t("بدون كتاب مرتبط", "No linked book"))}</option>` +
      (bookRows || []).map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join("");
  await loadUploadedBooks();
  $("refreshUploadedBooks")?.addEventListener("click", loadUploadedBooks);
  $("deleteAllBooks")?.addEventListener("click", async () => {
    const button = $("deleteAllBooks");
    const { data: allBooks, error } = await db
      .from("books")
      .select("id,title,original_filename,storage_path,created_at")
      .order("created_at", { ascending: false });
    if (error) {
      say("adminCatalogMessage", error.message, true);
      return;
    }
    if (!allBooks?.length) {
      alert(t("لا توجد كتب مرفوعة لحذفها.", "There are no uploaded books to delete."));
      return;
    }
    const choice = prompt(
      t(
        "اختر نوع الحذف بكتابة الرقم:\n1 - حذف كل ملفات الكتب فقط مع الاحتفاظ بالأسئلة\n2 - حذف كل الكتب والأسئلة المرتبطة بها\n\nاكتب 1 أو 2",
        "Type the number of the delete mode:\n1 - Delete every book file only and keep the questions\n2 - Delete every book with its questions\n\nType 1 or 2",
      ),
    );
    if (choice !== "1" && choice !== "2") return;
    if (await deleteBooks(allBooks, choice === "2" ? "with_questions" : "preserve", button))
      await refreshBookAdminViews();
  });
  await setupInvitationAdmin();
  await loadAdminUsers();
  $("refreshUsers")?.addEventListener("click", loadAdminUsers);
  $("usersSearch")?.addEventListener("input", renderAdminUsers);
  const { data: adminUsers } = await getAdminUsers();
  if ($("adminStudentSelect"))
    $("adminStudentSelect").innerHTML =
      `<option value="">${esc(t("اختر الطالب", "Choose a student"))}</option>` +
      (adminUsers || [])
        .filter((x) => x.role !== "admin")
        .map(
          (x) =>
            `<option value="${x.user_id}">${esc(accountName(x))} · ${esc(state.semesters.find((s) => s.id === x.semester_id)?.name || t("بدون سمستر", "No semester"))}</option>`,
        )
        .join("");
  $("assignStudentSemester")?.addEventListener("click", async () => {
    const id = $("adminStudentSelect").value,
      semester_id = $("adminStudentSemester").value;
    if (!id) {
      say("adminStudentSelectMessage", t("اختر الطالب.", "Choose the student."), true);
      return;
    }
    say("adminStudentSelectMessage", "");
    const { error } = await db.rpc("admin_assign_student_semester", {
      p_user_id: id,
      p_semester_id: semester_id,
    });
    say(
      "adminStudentMessage",
      error ? error.message : t("تم تحديث سمستر الطالب.", "The student's semester was updated."),
      !!error,
    );
    if (!error) {
      cacheDrop("admin-users");
      await loadAdminUsers();
    }
  });
  $("assignSubjectSemester")?.addEventListener("click", async () => {
    const subjectId = $("adminSubjectSelect").value,
      semester_id = $("adminSemester").value;
    if (!subjectId) {
      say("adminSubjectSelectMessage", t("اختر المادة أولًا.", "Choose the subject first."), true);
      return;
    }
    say("adminSubjectSelectMessage", "");
    const { error } = await db.from("subjects").update({ semester_id }).eq("id", subjectId);
    if (error) {
      say("adminCatalogMessage", error.message, true);
      return;
    }
    say("adminCatalogMessage", t("تم إسناد المادة للسمستر.", "The subject was assigned to the semester."));
    await loadCatalog({ force: true });
    fillAdminSubjectSelects();
  });
  const createSubjectButton = $("createSubject");
  if (createSubjectButton && !createSubjectButton.dataset.medqBound) {
    createSubjectButton.dataset.medqBound = "1";
    createSubjectButton.addEventListener("click", async () => {
      if (createSubjectButton.dataset.busy === "1") return;
      const name = $("adminSubjectName").value.trim(),
        description = $("adminSubjectDescription").value.trim(),
        semester_id = $("adminSemester").value;
      if (!name) {
        say("adminSubjectNameMessage", t("اكتب اسم المادة.", "Type the subject name."), true);
        return;
      }
      say("adminSubjectNameMessage", "");
      createSubjectButton.dataset.busy = "1";
      createSubjectButton.disabled = true;
      try {
        const { error } = await db.from("subjects").insert({ name, description, semester_id });
        if (error) {
          say("adminCatalogMessage", error.message, true);
          return;
        }
        say("adminCatalogMessage", t("تمت إضافة المادة.", "The subject was added."));
        $("adminSubjectName").value = "";
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      } catch (error) {
        say(
          "adminCatalogMessage",
          error?.message || t("حدث خطأ أثناء إضافة المادة.", "Something went wrong while adding the subject."),
          true,
        );
      } finally {
        createSubjectButton.dataset.busy = "0";
        createSubjectButton.disabled = false;
      }
    });
  }
  const createLessonButton = $("createLesson");
  if (createLessonButton && !createLessonButton.dataset.medqBound) {
    createLessonButton.dataset.medqBound = "1";
    createLessonButton.addEventListener("click", async () => {
      if (createLessonButton.dataset.busy === "1") return;
      const subject_id = $("adminSubjectSelect").value,
        title = $("adminLessonTitle").value.trim();
      if (!subject_id) {
        say("adminSubjectSelectMessage", t("اختر المادة أولًا.", "Choose the subject first."), true);
        return;
      }
      if (!title) {
        say("adminLessonTitleMessage", t("اكتب اسم الدرس.", "Type the lesson name."), true);
        return;
      }
      say("adminSubjectSelectMessage", "");
      say("adminLessonTitleMessage", "");
      const chosenSubject = state.subjects.find((x) => String(x.id) === String(subject_id));
      if (
        state.activeAdminSemesterId &&
        String(chosenSubject?.semester_id) !== String(state.activeAdminSemesterId)
      ) {
        say(
          "adminSubjectSelectMessage",
          t(
            "اختر مادة تابعة للسمستر النشط من أعلى الموقع.",
            "Choose a subject that belongs to the active semester selected at the top of the page.",
          ),
          true,
        );
        return;
      }
      const next =
        state.lectures
          .filter((x) => String(x.subject_id) === String(subject_id))
          .reduce((m, x) => Math.max(m, x.lecture_order || 0), 0) + 1;
      createLessonButton.dataset.busy = "1";
      createLessonButton.disabled = true;
      try {
        const { error } = await db.from("lectures").insert({ subject_id, title, lecture_order: next });
        if (error) {
          say("adminCatalogMessage", error.message, true);
          return;
        }
        say("adminCatalogMessage", t("تمت إضافة الدرس.", "The lesson was added."));
        $("adminLessonTitle").value = "";
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      } catch (error) {
        say(
          "adminCatalogMessage",
          error?.message || t("حدث خطأ أثناء إضافة الدرس.", "Something went wrong while adding the lesson."),
          true,
        );
      } finally {
        createLessonButton.dataset.busy = "0";
        createLessonButton.disabled = false;
      }
    });
  }
  const uploadBookButton = $("uploadBookButton");
  if (uploadBookButton && !uploadBookButton.dataset.medqBound) {
    uploadBookButton.dataset.medqBound = "1";
    uploadBookButton.addEventListener("click", async () => {
      if (uploadBookButton.dataset.busy === "1") return;
      const file = $("bookUpload").files[0],
        subjectId = $("bookSubject").value,
        scope = $("bookSource").value === "previous_year" ? "whole_book" : $("bookScope").value,
        lectureId = $("bookLesson").value,
        publicationMode = $("bookPublicationMode")?.value === "auto" ? "auto" : "review";
      const fileExtension = String(file?.name || "")
        .split(".")
        .pop()
        .toLowerCase();
      const supportedFile = fileExtension === "pdf" || fileExtension === "docx";
      if (!file || !subjectId) {
        say("uploadName", t("اختر المادة وملف PDF أو DOCX.", "Choose the subject and a PDF or DOCX file."), true);
        return;
      }
      if (!supportedFile) {
        say(
          "uploadName",
          fileExtension === "doc"
            ? t(
                "صيغة DOC القديمة غير مدعومة مباشرة. احفظ الملف بصيغة DOCX ثم ارفعه.",
                "The old DOC format is not supported directly. Save the file as DOCX, then upload it.",
              )
            : t(
                "نوع الملف غير مدعوم. اختر PDF نصيًا أو DOCX.",
                "That file type is not supported. Choose a text PDF or a DOCX.",
              ),
          true,
        );
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        say("uploadName", t("الحد الأقصى لحجم الملف 20MB.", "The maximum file size is 20MB."), true);
        return;
      }
      if ($("bookSource").value !== "previous_year" && scope === "single_lesson" && !lectureId) {
        say("uploadName", t("اختر الدرس الذي يخصه الملف.", "Choose the lesson this file belongs to."), true);
        return;
      }
      const contentType =
        fileExtension === "pdf"
          ? "application/pdf"
          : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const subject = state.subjects.find((x) => String(x.id) === String(subjectId));
      const semester_id = subject?.semester_id;
      if (!semester_id) {
        say("uploadName", t("المادة غير مرتبطة بسمستر.", "The subject is not linked to a semester."), true);
        return;
      }
      uploadBookButton.dataset.busy = "1";
      uploadBookButton.disabled = true;
      try {
        say(
          "uploadName",
          t(
            "1/3 جارٍ فحص الملف ومفتاح الإجابات محليًا دون ذكاء اصطناعي...",
            "1/3 Checking the file and the answer key locally, without AI...",
          ),
        );
        let visualAnswerKey = {};
        if (fileExtension === "pdf") {
          try {
            const visual = await detectAnswerKey(file);
            visualAnswerKey = visual.answers || {};
            if (visual.message) say("uploadName", visual.message);
          } catch (readerError) {
            console.warn("Visual answer-key reader:", readerError);
            say(
              "uploadName",
              t(
                "تعذر قراءة الدوائر بصريًا؛ ستتم محاولة قراءة مفتاح الإجابات النصي.",
                "The bubbles could not be read visually; the text answer key will be tried instead.",
              ),
            );
          }
        }
        const {
          data: { user },
        } = await db.auth.getUser();
        if (!user)
          throw new Error(t("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.", "Your session ended. Sign in again."));
        const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${user.id}/${Date.now()}-${safe}`;
        const uploaded = await db.storage
          .from("medq-books")
          .upload(path, file, { contentType, upsert: false });
        if (uploaded.error) throw uploaded.error;
        const book = await db
          .from("books")
          .insert({
            title: file.name,
            original_filename: file.name,
            storage_path: path,
            uploaded_by: user.id,
            semester_id,
            subject_id: subjectId,
            upload_scope: scope,
            source_type: $("bookSource").value,
            target_questions_per_lesson: Number($("bookTargetCount").value),
          })
          .select("id")
          .single();
        if (book.error) {
          await db.storage.from("medq-books").remove([path]);
          throw book.error;
        }
        const job = await db
          .from("book_upload_jobs")
          .insert({
            semester_id,
            subject_id: subjectId,
            lecture_id: scope === "single_lesson" ? lectureId : null,
            book_id: book.data.id,
            file_path: path,
            uploaded_by: user.id,
            processing_status: "uploaded",
            upload_scope: scope,
            source_type: $("bookSource").value,
            target_question_count: Number($("bookTargetCount").value),
            import_mode: "extract",
            publication_mode: publicationMode,
          })
          .select("id")
          .single();
        if (job.error) throw job.error;
        say(
          "uploadName",
          t(
            "2/3 تم الرفع. جارٍ قراءة الملف واستخراج الأسئلة الموجودة ومطابقة مفتاح الإجابات...",
            "2/3 Uploaded. Reading the file, extracting the questions it contains and matching the answer key...",
          ),
        );
        const processed = await db.functions.invoke("process-book", {
          body: { job_id: job.data.id, visual_answer_key: visualAnswerKey },
        });
        const result = processed.data || {};
        // The function reports a file it cannot parse with a normal answer and
        // success:false; an older one rejects the call. Both are handled here so
        // the two can ship in any order.
        if (processed.error || result.success === false) {
          say("uploadName", await uploadFailureMessage(processed.error, result), true);
          return;
        }
        const added = Number(result.generated_count || 0);
        const skipped = Number(result.duplicate_count || 0);
        const autoPublished = publicationMode === "auto";
        const summary = isEn()
          ? `3/3 Processing finished: ${added} new question(s) added ${autoPublished ? "and the complete ones published automatically" : "to the review queue"}, and ${skipped} duplicate question(s) skipped. ${autoPublished ? "Questions missing the text, the four options or the correct answer were not published." : "Questions stay hidden from students until they are approved."}${result.warnings?.length ? " Some questions carry notes; check the processing log." : ""}`
          : `3/3 اكتملت المعالجة: تمت إضافة ${added} سؤالًا جديدًا ${autoPublished ? "ونُشرت الأسئلة المكتملة تلقائيًا" : "إلى قائمة انتظار المراجعة"}، وتم تجاوز ${skipped} سؤال مكرر. ${autoPublished ? "الأسئلة التي ينقصها السؤال أو الاختيارات أو الإجابة الصحيحة لم تُنشر." : "لن تظهر الأسئلة للطلاب قبل اعتمادها."}${result.warnings?.length ? " توجد ملاحظات على بعض الأسئلة؛ راجع سجل المعالجة." : ""}`;
        say("uploadName", summary);
        $("bookUpload").value = "";
        await loadCatalog({ force: true });
        fillAdminSubjectSelects();
      } catch (error) {
        const message = String(error?.message || "");
        say(
          "uploadName",
          !message || /non-2xx|status code|failed to fetch|networkerror/i.test(message)
            ? await uploadFailureMessage(error)
            : message,
          true,
        );
      } finally {
        uploadBookButton.dataset.busy = "0";
        uploadBookButton.disabled = false;
        // The uploaded-books list and the counters follow every attempt, so a
        // failed upload shows up without pressing تحديث القائمة.
        await loadUploadedBooks();
        await loadAdminStats();
      }
    });
  }
  $("saveManualQuestion")?.addEventListener("click", async () => {
    const lecture_id = $("manualQuestionLesson").value,
      question_text = $("manualQuestionText").value.trim(),
      options = [0, 1, 2, 3].map((i) => $(`manualOption${i}`).value.trim()),
      correct_option = Number($("manualCorrect").value),
      explanation_excerpt = $("manualExplanation").value.trim(),
      source_page = $("manualSourcePage").value ? Number($("manualSourcePage").value) : null;
    if (!lecture_id || !question_text || options.some((x) => !x)) {
      say(
        "manualQuestionMessage",
        t("اختر الدرس واكتب السؤال والاختيارات الأربعة.", "Choose the lesson and type the question and its four options."),
        true,
      );
      return;
    }
    const {
      data: { user },
    } = await db.auth.getUser();
    const inserted = await db
      .from("questions")
      .insert({
        lecture_id,
        question_text,
        options,
        explanation_excerpt,
        source_page,
        book_id: $("manualBookSelect").value || null,
        source_type: $("manualQuestionSource").value,
        difficulty: $("manualQuestionDifficulty").value,
        status: "pending",
        review_status: "pending",
        created_by: user.id,
      })
      .select("id")
      .single();
    if (inserted.error) {
      say("manualQuestionMessage", inserted.error.message, true);
      return;
    }
    let key = await db.from("question_keys").insert({
      question_id: inserted.data.id,
      correct_option: "ABCD"[correct_option],
      explanation: explanation_excerpt || null,
    });
    if (key.error) {
      key = await db.from("question_keys").insert({
        question_id: inserted.data.id,
        correct_option: String(correct_option),
        explanation: explanation_excerpt || null,
      });
    }
    if (key.error) {
      await db.from("questions").delete().eq("id", inserted.data.id);
      say("manualQuestionMessage", key.error.message, true);
      return;
    }
    say(
      "manualQuestionMessage",
      t(
        "تم حفظ السؤال في قائمة المراجعة، ولن يظهر للطلاب قبل اعتماده.",
        "The question was saved to the review queue and stays hidden from students until it is approved.",
      ),
    );
    [
      "manualQuestionText",
      "manualOption0",
      "manualOption1",
      "manualOption2",
      "manualOption3",
      "manualExplanation",
      "manualSourcePage",
    ].forEach((id) => ($(id).value = ""));
  });
  $("loadCoverage")?.addEventListener("click", loadCoverage);
  $("loadQuestionReports")?.addEventListener("click", loadQuestionReports);
  // A whole-book file has no single lesson, so its picker stays disabled.
  const syncBookLessonState = () => {
    const lesson = $("bookLesson");
    if (!lesson) return;
    const wholeBook = $("bookSource")?.value === "previous_year" || $("bookScope")?.value === "whole_book";
    lesson.disabled = wholeBook;
    if (wholeBook) lesson.value = "";
  };
  $("bookScope")?.addEventListener("change", syncBookLessonState);
  $("bookSource")?.addEventListener("change", syncBookLessonState);
  syncBookLessonState();
  setupQuestionList();
  document.addEventListener("medq:language", () => {
    syncBookLessonState();
    refreshAdminLabels();
  });
  await loadAdminStats();
  $("loadPendingQuestions")?.addEventListener("click", loadPendingQuestions);
}

export async function loadAdminStats() {
  // The pending card counts every pending question the review queue lists for
  // the active semester, including the ones that still need an option or a
  // saved answer. The card and the queue always show the same number.
  let pendingQuery = db
    .from("admin_question_review")
    .select("id", { count: "exact", head: true })
    .eq("review_status", "pending");
  if (state.activeAdminSemesterId) pendingQuery = pendingQuery.eq("semester_id", state.activeAdminSemesterId);
  const requests = await Promise.all([
    // Every account, students and administrators, so the card cannot read 0
    // while the admin accounts exist.
    db.from("user_roles").select("user_id"),
    db.from("questions").select("id", { count: "exact", head: true }).eq("review_status", "approved"),
    pendingQuery,
    db.from("books").select("id", { count: "exact", head: true }),
  ]);
  const accountIds = new Set((requests[0].data || []).map((row) => row.user_id));
  const values = [
    requests[0].data ? accountIds.size : "—",
    requests[1].count ?? "—",
    requests[2].count ?? "—",
    requests[3].count ?? "—",
  ];
  ["adminStudentsCount", "adminQuestionsCount", "adminPendingCount", "adminBooksCount"].forEach((id, i) => {
    if ($(id)) $(id).textContent = values[i];
  });
}

let coverageRows = null;

function renderCoverage() {
  const root = $("coverageRows");
  if (!root) return;
  if (coverageRows === null) return;
  root.innerHTML =
    coverageRows
      .map(
        (x) =>
          `<div class="performance-row"><b>${esc(x.subject_name)} · ${esc(x.lecture_title)}</b><span>${esc(t("منشور", "Published"))}: ${x.published_questions} · ${esc(t("معلق", "Pending"))}: ${x.pending_questions}</span></div>`,
      )
      .join("") || `<p class="muted">${esc(t("لا توجد دروس حتى الآن.", "No lessons yet."))}</p>`;
}

export async function loadCoverage() {
  const root = $("coverageRows");
  if (!root) return;
  root.innerHTML = `<p>${esc(t("جارٍ التحميل...", "Loading..."))}</p>`;
  let coverageQuery = db
    .from("admin_question_coverage")
    .select("*")
    .order("subject_name")
    .order("lecture_title");
  if (state.activeAdminSemesterId)
    coverageQuery = coverageQuery.eq("semester_id", state.activeAdminSemesterId);
  const { data, error } = await coverageQuery;
  if (error) {
    root.textContent = error.message;
    return;
  }
  coverageRows = data || [];
  renderCoverage();
}

export async function loadQuestionReports() {
  const root = $("questionReports");
  root.innerHTML = `<p>${esc(t("جارٍ التحميل...", "Loading..."))}</p>`;
  const { data, error } = await db
    .from("question_reports")
    .select("id,question_id,report_text,status,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    root.textContent = error.message;
    return;
  }
  root.innerHTML =
    (data || [])
      .map(
        (r) =>
          `<article class="live-question-card"><p><b>${esc(t("بلاغ طالب", "Student report"))}</b> · ${esc(r.status)}</p><p>${esc(r.report_text || t("بدون تفاصيل إضافية", "No further details"))}</p><button class="outline-btn" data-report-status="resolved" data-report-id="${r.id}">${esc(t("تمت المراجعة", "Reviewed"))}</button> <button class="outline-btn" data-report-status="rejected" data-report-id="${r.id}">${esc(t("رفض البلاغ", "Reject the report"))}</button></article>`,
      )
      .join("") || `<p class="muted">${esc(t("لا توجد بلاغات.", "No reports."))}</p>`;
  root.querySelectorAll("[data-report-id]").forEach((b) =>
    b.addEventListener("click", async () => {
      const { error } = await db
        .from("question_reports")
        .update({ status: b.dataset.reportStatus, reviewed_at: new Date().toISOString() })
        .eq("id", b.dataset.reportId);
      if (error) {
        alert(error.message);
        return;
      }
      b.closest("article").remove();
    }),
  );
}

let pendingRows = [];

function pendingCardHtml(q) {
  const options = optionTexts(q);
  const incomplete = hasIncompleteOptions(q);
  const answer = keyLetter(q.correct_option);
  return `<article class="live-question-card admin-question-row" data-question-id="${esc(q.id)}" data-incomplete-options="${incomplete ? "true" : "false"}"><h3>${esc(repairLigatures(q.question_text))}</h3><div class="admin-question-options">${options.map((o, i) => `<div class="admin-option">${"ABCD"[i]}. ${esc(o ? repairLigatures(o) : t("— اختيار ناقص —", "— missing option —"))}</div>`).join("")}</div><p>${esc(t("الإجابة الصحيحة", "Correct answer"))}: ${answer ? `<b>${answer}</b>` : `<span class="warn-text">${esc(t("لا توجد إجابة محفوظة بعد", "No correct answer saved yet"))}</span>`} · ${esc(q.difficulty || "")}</p><p>${esc(repairLigatures(q.explanation_excerpt || ""))}</p>${incomplete ? `<p class="warn-text">${esc(t("السؤال يحتوي على اختيارات ناقصة؛ استكملها قبل الاعتماد.", "The question has incomplete options; fill them before approving."))}</p>` : ""}<small class="muted">${esc(q.source_type || "")} · ${esc(q.source_reference || "")}</small><div><button class="outline-btn" data-pending-edit="${esc(q.id)}">${esc(t("استكمال/تعديل", "Complete / edit"))}</button> <button class="outline-btn" data-review="${esc(q.id)}" data-status="approved">${esc(t("اعتماد", "Approve"))}</button> <button class="outline-btn" data-review="${esc(q.id)}" data-status="rejected">${esc(t("رفض", "Reject"))}</button> <button class="outline-btn" data-pending-delete="${esc(q.id)}">${esc(t("حذف", "Delete"))}</button></div></article>`;
}

// The queue is re-rendered from the rows already in memory after an edit or a
// decision, so no extra request is sent for it.
function renderPendingQuestions() {
  const root = $("pendingQuestions");
  if (!root) return;
  if (!pendingRows.length) {
    root.innerHTML = `<p class="muted">${esc(t("لا توجد أسئلة معلقة للمراجعة.", "No pending questions to review."))}</p>`;
    return;
  }
  root.innerHTML =
    `<div class="pending-bulk-actions"><button type="button" class="primary" id="approveAllPending">${esc(t(`الموافقة على الكل (${pendingRows.length})`, `Approve all (${pendingRows.length})`))}</button></div>` +
    pendingRows.map(pendingCardHtml).join("");
  bindPendingActions(root);
}

export async function loadPendingQuestions() {
  const root = $("pendingQuestions");
  if (!root) return;
  root.innerHTML = `<p>${esc(t("جارٍ التحميل...", "Loading..."))}</p>`;
  const { data, error } = await db
    .from("admin_question_review")
    .select(
      "id,question_text,options,correct_option,explanation_excerpt,review_status,lecture_id,source_page,source_excerpt,source_book,source_type,difficulty,source_reference,semester_id",
    )
    .eq("review_status", "pending")
    .eq("semester_id", state.activeAdminSemesterId)
    .limit(300);
  if (error) {
    root.textContent = error.message;
    return;
  }
  // Every pending question reaches the queue, including the ones that still
  // need an option or a saved answer: the queue and the dashboard card count
  // the same rows, and each such card opens the editor that completes it.
  pendingRows = data || [];
  renderPendingQuestions();
}

function bindPendingActions(root) {
  root.querySelectorAll("[data-pending-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const q = pendingRows.find((x) => String(x.id) === String(b.dataset.pendingEdit));
      if (q) openQuestionEditor(q);
    }),
  );
  $("approveAllPending")?.addEventListener("click", async () => {
    if (
      !confirm(
        t(
          "اعتماد جميع الأسئلة المعلقة في السمستر الحالي؟",
          "Approve every pending question in the current semester?",
        ),
      )
    )
      return;
    const { data: approvedCount, error } = await db.rpc("admin_approve_all_pending_questions", {
      p_semester_id: state.activeAdminSemesterId,
    });
    if (error) {
      alert(error.message);
      return;
    }
    say(
      "adminCatalogMessage",
      t(
        `تم اعتماد ${approvedCount || 0} سؤال مكتمل. الأسئلة التي ينقصها السؤال أو الاختيارات أو مفتاح الإجابة ظلت في قائمة المراجعة.`,
        `${approvedCount || 0} complete question(s) were approved. Questions missing the text, the options or the answer key stayed in the review queue.`,
      ),
    );
    await loadPendingQuestions();
    await loadAdminStats();
  });
  root.querySelectorAll("[data-review]").forEach((b) =>
    b.addEventListener("click", async () => {
      const id = b.dataset.review;
      const reviewed = pendingRows.find((x) => String(x.id) === String(id));
      if (b.dataset.status === "approved") {
        if (hasIncompleteOptions(reviewed)) {
          alert(
            t(
              "لا يمكن اعتماد السؤال قبل استكمال الاختيارات الأربعة. اضغط استكمال/تعديل أولًا.",
              "The question cannot be approved before its four options are filled. Press Complete / edit first.",
            ),
          );
          return;
        }
        if (!keyLetter(reviewed?.correct_option)) {
          // No stored key: the editor is where it gets added, then approve again.
          openQuestionEditor(reviewed, {
            message: t(
              "هذا السؤال ليس له إجابة صحيحة محفوظة. اختر الإجابة ثم احفظ، وبعدها اضغط اعتماد.",
              "This question has no saved correct answer. Pick the answer, save, then press Approve.",
            ),
          });
          return;
        }
      }
      const {
        data: { user },
      } = await db.auth.getUser();
      const { error } = await db
        .from("questions")
        .update({
          status: b.dataset.status,
          review_status: b.dataset.status,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) {
        alert(error.message);
        return;
      }
      pendingRows = pendingRows.filter((row) => String(row.id) !== String(id));
      if (questionRows.some((row) => String(row.id) === String(id)))
        questionRows = questionRows.map((row) =>
          String(row.id) === String(id) ? { ...row, review_status: b.dataset.status } : row,
        );
      renderPendingQuestions();
      refreshQuestionListIfLoaded();
      await loadAdminStats();
      announceQuestion(
        b.dataset.status === "approved"
          ? t("تم اعتماد السؤال.", "The question was approved.")
          : t("تم رفض السؤال.", "The question was rejected."),
        { list: true, queue: true },
      );
    }),
  );
  root.querySelectorAll("[data-pending-delete]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (await deleteQuestionById(b.dataset.pendingDelete))
        announceQuestion(t("تم حذف السؤال.", "The question was deleted."), { list: true, queue: true });
    }),
  );
}

// Deleting a question is the same action from the list, the review queue and
// the editor: one confirmation, one delete, then every list on the screen
// follows and the pending card is counted again.
async function deleteQuestionById(id) {
  const question =
    questionRows.find((row) => String(row.id) === String(id)) ||
    pendingRows.find((row) => String(row.id) === String(id));
  const text = String(question?.question_text || "")
    .replace(/\s+/g, " ")
    .trim();
  const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text;
  const prompt = t(
    `حذف السؤال نهائيًا؟${preview ? `\n\n${preview}` : ""}\n\nسيُحذف معه مفتاح الإجابة وسجلات المحاولات والمفضلة المرتبطة به. لا يمكن التراجع.`,
    `Delete this question permanently?${preview ? `\n\n${preview}` : ""}\n\nIts answer key, and the attempts and favorites tied to it, are deleted with it. This cannot be undone.`,
  );
  if (!confirm(prompt)) return false;
  const { error } = await db.from("questions").delete().eq("id", id);
  if (error) {
    announceQuestion(error.message, { list: true, queue: true });
    return false;
  }
  questionRows = questionRows.filter((row) => String(row.id) !== String(id));
  pendingRows = pendingRows.filter((row) => String(row.id) !== String(id));
  refreshQuestionListIfLoaded();
  renderPendingQuestions();
  await loadAdminStats();
  return true;
}

// ---------------------------------------------------------------------------
// Question editor: one panel for the whole question instead of a chain of
// prompt() boxes. It also works for a question that has no answer key yet.
// ---------------------------------------------------------------------------

let editingQuestionId = null;
// What the row already had, so a field the editor could not fill in (a column
// the list does not read) is never written back empty.
let editingOriginal = null;

export function openQuestionEditor(question, options = {}) {
  const modal = $("questionEditModal");
  if (!modal || !question) return;
  editingQuestionId = String(question.id);
  const title = $("questionEditTitle");
  if (title) title.textContent = t("تعديل السؤال", "Edit question");
  $("editQuestionText").value = question.question_text || "";
  optionTexts(question).forEach((value, i) => {
    const input = $(`editOption${i}`);
    if (input) input.value = value;
  });
  // The editor moves a question too: lesson, type, source book and page.
  const lessonSelect = $("editQuestionLesson");
  if (lessonSelect) {
    lessonSelect.innerHTML =
      `<option value="">${esc(t("اختر الدرس", "Choose a lesson"))}</option>` +
      state.lectures
        .map(
          (l) =>
            `<option value="${esc(l.id)}">${esc(
              state.subjects.find((x) => String(x.id) === String(l.subject_id))?.name || "",
            )} · ${esc(l.title)}</option>`,
        )
        .join("");
    lessonSelect.value = question.lecture_id != null ? String(question.lecture_id) : "";
  }
  if ($("editQuestionType"))
    $("editQuestionType").value =
      String(question.source_type || "") === "previous_year" ? "previous_year" : "practice";
  const bookSelect = $("editQuestionBook");
  if (bookSelect) {
    bookSelect.innerHTML =
      `<option value="">${esc(t("بدون كتاب مرتبط", "No linked book"))}</option>` +
      bookRowsCache.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("");
    bookSelect.value = bookValueFor(question);
  }
  if ($("editQuestionPage"))
    $("editQuestionPage").value = question.source_page != null ? String(question.source_page) : "";
  // Only a field the admin actually changes is written back on save.
  editingOriginal = {
    lecture_id: question.lecture_id != null ? String(question.lecture_id) : "",
    source_type: String(question.source_type || "") === "previous_year" ? "previous_year" : "practice",
    source_page: question.source_page != null ? String(question.source_page) : "",
    book: bookSelect?.value || "",
  };
  $("editCorrectOption").value = keyLetter(question.correct_option) || "";
  $("editDifficulty").value = ["easy", "medium", "hard"].includes(String(question.difficulty))
    ? question.difficulty
    : "medium";
  $("editExplanation").value = question.explanation_excerpt || "";
  say("questionEditMessage", options.message || "", Boolean(options.message));
  modal.hidden = false;
  document.body.classList.add("medq-modal-open");
  $("editQuestionText")?.focus();
}

export function closeQuestionEditor() {
  const modal = $("questionEditModal");
  if (modal) modal.hidden = true;
  document.body.classList.remove("medq-modal-open");
  editingQuestionId = null;
}

// Saves the correct answer without depending on a unique constraint on
// question_keys.question_id: update the row when it exists, insert it when it
// does not, and fall back to the numeric index only if the insert is refused.
async function saveQuestionKey(questionId, letter, explanation) {
  const updated = await db
    .from("question_keys")
    .update({ correct_option: letter, explanation })
    .eq("question_id", questionId)
    .select("question_id");
  if (!updated.error && (updated.data || []).length) return null;
  const inserted = await db
    .from("question_keys")
    .insert({ question_id: questionId, correct_option: letter, explanation });
  if (!inserted.error) return null;
  // A duplicate means the row is there already, so the update above applied.
  if (inserted.error.code === "23505") return null;
  const numeric = await db
    .from("question_keys")
    .insert({ question_id: questionId, correct_option: String("ABCD".indexOf(letter)), explanation });
  return numeric.error || null;
}

async function saveQuestionEditor() {
  const button = $("saveQuestionEdit");
  const id = editingQuestionId;
  if (!button || !id) return;
  const question_text = $("editQuestionText").value.trim();
  const options = [0, 1, 2, 3].map((i) => $(`editOption${i}`).value.trim());
  const correct = $("editCorrectOption").value;
  const difficulty = $("editDifficulty").value;
  const explanation = $("editExplanation").value.trim();
  const lecture_id = $("editQuestionLesson")?.value || "";
  const source_type = $("editQuestionType")?.value === "previous_year" ? "previous_year" : "practice";
  const bookValue = $("editQuestionBook")?.value ?? editingOriginal?.book ?? "";
  const pageText = String($("editQuestionPage")?.value || "").trim();
  const source_page = pageText ? Number(pageText) : null;
  if (!question_text) {
    say("questionEditMessage", t("اكتب نص السؤال أولًا.", "Type the question text first."), true);
    return;
  }
  button.disabled = true;
  try {
    const patch = { question_text, options, difficulty, explanation_excerpt: explanation };
    // Lesson, type, book and page are written only when the admin changed them,
    // so a question keeps the lesson, book and page it already had.
    if (editingOriginal) {
      if (lecture_id && lecture_id !== editingOriginal.lecture_id) patch.lecture_id = lecture_id;
      if (source_type !== editingOriginal.source_type) patch.source_type = source_type;
      if (pageText !== editingOriginal.source_page) patch.source_page = source_page;
      if (bookValue !== editingOriginal.book) patch.book_id = bookValue || null;
    }
    const { error } = await db.from("questions").update(patch).eq("id", id);
    if (error) {
      say("questionEditMessage", error.message, true);
      return;
    }
    if (correct) {
      const keyError = await saveQuestionKey(id, correct, explanation);
      if (keyError) {
        say(
          "questionEditMessage",
          t("تم حفظ نص السؤال، لكن تعذر حفظ الإجابة الصحيحة: ", "The question text was saved but the correct answer could not be: ") +
            keyError.message,
          true,
        );
        return;
      }
    } else {
      // An empty answer means "no key yet": the key row goes away and the
      // explanation stays on the question itself.
      const { error: clearError } = await db.from("question_keys").delete().eq("question_id", id);
      if (clearError) {
        say(
          "questionEditMessage",
          t("تعذر مسح الإجابة الصحيحة: ", "The correct answer could not be cleared: ") + clearError.message,
          true,
        );
        return;
      }
    }
    const wasInQueue = pendingRows.some((row) => String(row.id) === String(id));
    const wasInList = questionRows.some((row) => String(row.id) === String(id));
    const updated = {
      id,
      question_text,
      options,
      correct_option: correct ? "ABCD".indexOf(correct) : null,
      difficulty,
      explanation_excerpt: explanation,
    };
    if (patch.lecture_id !== undefined) updated.lecture_id = lecture_id;
    if (patch.source_type !== undefined) updated.source_type = source_type;
    if (patch.source_page !== undefined) updated.source_page = source_page;
    applyQuestionEdit(updated);
    const saved = t("تم حفظ التعديلات.", "Changes saved.");
    say("questionEditMessage", saved);
    announceQuestion(saved, { list: wasInList, queue: wasInQueue });
    await loadAdminStats();
    setTimeout(closeQuestionEditor, 1400);
  } finally {
    button.disabled = false;
  }
}

// Writes the saved question back into the lists already on the screen, so the
// admin sees the result without a reload and without a new request.
function applyQuestionEdit(updated) {
  if (questionRows.some((row) => String(row.id) === String(updated.id))) {
    questionRows = questionRows.map((row) => (String(row.id) === String(updated.id) ? { ...row, ...updated } : row));
    renderQuestionRows();
  }
  const index = pendingRows.findIndex((row) => String(row.id) === String(updated.id));
  if (index >= 0) {
    // A question that lost an option or its saved answer can no longer be
    // approved, so it leaves the queue and the "approve all" count with it.
    if (hasIncompleteOptions(updated) || !keyLetter(updated.correct_option)) pendingRows.splice(index, 1);
    else pendingRows[index] = { ...pendingRows[index], ...updated };
    renderPendingQuestions();
  }
  // A question card open on the practice or past-years page redraws itself from
  // its own copy of the row.
  document.dispatchEvent(new CustomEvent("medq:question-saved", { detail: updated }));
}

function setupQuestionEditor() {
  $("saveQuestionEdit")?.addEventListener("click", saveQuestionEditor);
  $("cancelQuestionEdit")?.addEventListener("click", closeQuestionEditor);
  $("closeQuestionEdit")?.addEventListener("click", closeQuestionEditor);
  $("deleteQuestionEdit")?.addEventListener("click", async () => {
    const id = editingQuestionId;
    if (!id) return;
    const button = $("deleteQuestionEdit");
    const wasInQueue = pendingRows.some((row) => String(row.id) === String(id));
    const wasInList = questionRows.some((row) => String(row.id) === String(id));
    if (button) button.disabled = true;
    const deleted = await deleteQuestionById(id);
    if (button) button.disabled = false;
    if (!deleted) return;
    closeQuestionEditor();
    announceQuestion(t("تم حذف السؤال.", "The question was deleted."), { list: wasInList, queue: wasInQueue });
  });
  $("questionEditModal")?.addEventListener("click", (event) => {
    if (event.target === $("questionEditModal")) closeQuestionEditor();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("questionEditModal") && !$("questionEditModal").hidden) closeQuestionEditor();
  });
}

// ---------------------------------------------------------------------------
// Question list with filters. One bounded query per filter change; the text box
// and the "incomplete options" switch filter the rows already loaded, and Enter
// (or the button) searches the whole set with a single query.
// ---------------------------------------------------------------------------

const QUESTION_PAGE_SIZE = 200;
let questionRows = [];
let questionRowsCapped = false;
let questionListLoaded = false;

// The list redraws only after it has been loaded once, so a decision taken in
// the review queue never replaces its "load the list" hint with an empty state.
function refreshQuestionListIfLoaded() {
  if (questionListLoaded) renderQuestionRows();
}

function questionRowHtml(q) {
  const options = optionTexts(q);
  const answer = keyLetter(q.correct_option);
  const incomplete = hasIncompleteOptions(q);
  const lecture = state.lectures.find((x) => String(x.id) === String(q.lecture_id));
  const subject = state.subjects.find((x) => String(x.id) === String(lecture?.subject_id));
  return `<article class="live-question-card admin-question-row" data-question-id="${esc(q.id)}"><div class="question-meta">${esc(statusLabel(q.review_status))}${subject ? " · " + esc(subject.name) : ""}${lecture ? " · " + esc(lecture.title) : ""}</div><h3>${esc(repairLigatures(q.question_text || ""))}</h3><div class="admin-question-options">${options
    .map(
      (o, i) =>
        `<div class="admin-option${answer === "ABCD"[i] ? " is-correct" : ""}">${"ABCD"[i]}. ${esc(o ? repairLigatures(o) : t("— اختيار ناقص —", "— missing option —"))}</div>`,
    )
    .join("")}</div><p class="admin-question-answer">${esc(t("الإجابة الصحيحة", "Correct answer"))}: ${answer ? `<b>${answer}</b>` : `<span class="warn-text">${esc(t("لا توجد إجابة محفوظة بعد", "No correct answer saved yet"))}</span>`}</p>${incomplete ? `<p class="warn-text">${esc(t("اختيارات ناقصة: لا يمكن اعتماد السؤال قبل استكمالها.", "Incomplete options: the question cannot be approved until they are filled."))}</p>` : ""}<div class="admin-row-actions"><button type="button" class="outline-btn" data-edit-question="${esc(q.id)}">${esc(t("تعديل", "Edit"))}</button><button type="button" class="outline-btn danger-btn" data-admin-delete-question="${esc(q.id)}">${esc(t("حذف", "Delete"))}</button></div></article>`;
}

function renderQuestionRows() {
  const root = $("adminQuestionsList");
  if (!root) return;
  const onlyIncomplete = Boolean($("questionFilterIncomplete")?.checked);
  const onlyNoAnswer = Boolean($("questionFilterNoAnswer")?.checked);
  const text = String($("questionSearchInput")?.value || "")
    .trim()
    .toLowerCase();
  const rows = questionRows.filter((row) => {
    if (onlyIncomplete && !hasIncompleteOptions(row)) return false;
    if (onlyNoAnswer && keyLetter(row.correct_option)) return false;
    if (text && !String(row.question_text || "").toLowerCase().includes(text)) return false;
    return true;
  });
  const note = $("questionsListNote");
  if (note)
    note.textContent = questionRowsCapped
      ? t(
          `يُعرض أول ${QUESTION_PAGE_SIZE} سؤال؛ ضيّق التصفية لرؤية غيرها.`,
          `Showing the first ${QUESTION_PAGE_SIZE} questions; narrow the filters to see the rest.`,
        )
      : "";
  if (!rows.length) {
    root.innerHTML = `<p class="muted">${esc(t("لا توجد أسئلة مطابقة لهذه التصفية.", "No questions match these filters."))}</p>`;
    return;
  }
  root.innerHTML = rows.map(questionRowHtml).join("");
  root.querySelectorAll("[data-edit-question]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const row = questionRows.find((x) => String(x.id) === String(btn.dataset.editQuestion));
      if (row) openQuestionEditor(row);
    }),
  );
  root.querySelectorAll("[data-admin-delete-question]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const wasInQueue = pendingRows.some((row) => String(row.id) === String(btn.dataset.adminDeleteQuestion));
      btn.disabled = true;
      const deleted = await deleteQuestionById(btn.dataset.adminDeleteQuestion);
      btn.disabled = false;
      if (deleted)
        announceQuestion(t("تم حذف السؤال.", "The question was deleted."), { list: true, queue: wasInQueue });
    }),
  );
}

export async function loadQuestionList() {
  const root = $("adminQuestionsList");
  if (!root) return;
  const semesterId = state.activeAdminSemesterId;
  if (!semesterId) {
    root.innerHTML = `<p class="muted">${esc(t("اختر السمستر أولًا.", "Choose the semester first."))}</p>`;
    return;
  }
  if (filterSemesterBuilt !== semesterId) fillQuestionFilterSelects();
  const subjectId = $("questionFilterSubject")?.value || "";
  const lessonId = $("questionFilterLesson")?.value || "";
  const status = $("questionFilterStatus")?.value || "";
  const text = String($("questionSearchInput")?.value || "").trim();
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل الأسئلة...", "Loading questions..."))}</p>`;
  let query = db
    .from("admin_question_review")
    .select(
      "id,question_text,options,correct_option,explanation_excerpt,review_status,lecture_id,difficulty,source_type,created_at",
    )
    .eq("semester_id", semesterId)
    .order("created_at", { ascending: false })
    .limit(QUESTION_PAGE_SIZE);
  if (lessonId) query = query.eq("lecture_id", lessonId);
  else if (subjectId) {
    const lectureIds = state.lectures
      .filter((l) => String(l.subject_id) === String(subjectId))
      .map((l) => l.id);
    if (!lectureIds.length) {
      questionRows = [];
      questionRowsCapped = false;
      renderQuestionRows();
      return;
    }
    query = query.in("lecture_id", lectureIds);
  }
  if (status) query = query.eq("review_status", status);
  if (text) query = query.ilike("question_text", `%${text.replace(/[%_]/g, " ")}%`);
  const { data, error } = await query;
  if (error) {
    root.textContent = error.message;
    return;
  }
  questionRows = data || [];
  questionRowsCapped = questionRows.length === QUESTION_PAGE_SIZE;
  questionListLoaded = true;
  renderQuestionRows();
}

let filterSemesterBuilt = null;

function fillQuestionFilterSelects() {
  filterSemesterBuilt = state.activeAdminSemesterId;
  const semesterSelect = $("questionFilterSemester");
  if (semesterSelect) {
    semesterSelect.innerHTML = (state.semesters || [])
      .map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`)
      .join("");
    if (state.activeAdminSemesterId) semesterSelect.value = state.activeAdminSemesterId;
  }
  const subjectSelect = $("questionFilterSubject");
  if (subjectSelect) {
    const current = subjectSelect.value;
    subjectSelect.innerHTML =
      `<option value="">${esc(t("الكل", "All"))}</option>` +
      (state.subjects || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
    subjectSelect.value =
      current && state.subjects.some((x) => String(x.id) === String(current)) ? current : "";
  }
  fillQuestionLessonFilter();
}

function fillQuestionLessonFilter() {
  const lessonSelect = $("questionFilterLesson");
  if (!lessonSelect) return;
  const current = lessonSelect.value;
  const subjectId = $("questionFilterSubject")?.value || "";
  const lectures = (state.lectures || []).filter((l) => !subjectId || String(l.subject_id) === String(subjectId));
  lessonSelect.innerHTML =
    `<option value="">${esc(t("الكل", "All"))}</option>` +
    lectures
      .map(
        (l) =>
          `<option value="${esc(l.id)}">${esc(
            state.subjects.find((x) => String(x.id) === String(l.subject_id))?.name || "",
          )} · ${esc(l.title)}</option>`,
      )
      .join("");
  if (current && lectures.some((l) => String(l.id) === String(current))) lessonSelect.value = current;
}

export function setupQuestionList() {
  if (!$("adminQuestionsList")) return;
  fillQuestionFilterSelects();
  setupQuestionEditor();
  $("loadQuestionsList")?.addEventListener("click", loadQuestionList);
  $("questionFilterSemester")?.addEventListener("change", async (event) => {
    const chosen = event.target.value;
    if (!chosen) return;
    state.activeAdminSemesterId = chosen;
    localStorage.setItem("medq-admin-active-semester", chosen);
    if ($("adminGlobalSemester")) $("adminGlobalSemester").value = chosen;
    await loadCatalog({ force: true });
    fillAdminSubjectSelects();
    fillQuestionFilterSelects();
    await loadQuestionList();
  });
  $("questionFilterSubject")?.addEventListener("change", () => {
    fillQuestionLessonFilter();
    loadQuestionList();
  });
  $("questionFilterLesson")?.addEventListener("change", loadQuestionList);
  $("questionFilterStatus")?.addEventListener("change", loadQuestionList);
  $("questionFilterIncomplete")?.addEventListener("change", renderQuestionRows);
  $("questionFilterNoAnswer")?.addEventListener("change", renderQuestionRows);
  $("questionSearchInput")?.addEventListener("input", renderQuestionRows);
  $("questionSearchInput")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    loadQuestionList();
  });
}

// Keeps the admin lists in step with the language switch without reading
// anything again: only the rows already held are re-rendered.
export function refreshAdminLabels() {
  if ($("pendingQuestions") && pendingRows.length) renderPendingQuestions();
  if ($("adminQuestionsList") && questionRows.length) renderQuestionRows();
  fillQuestionFilterSelects();
  if (uploadedBooksRows.length) renderUploadedBooks();
  if (coverageRows) renderCoverage();
  if (invitationRows) renderInvitationCodes();
  if (state.cachedAdminUsers?.length) renderAdminUsers();
}

let invitationRows = null;
let invitationNames = new Map();

function renderInvitationCodes() {
  const root = $("invitationCodesList");
  if (!root) return;
  if (!invitationRows) return;
  if (!invitationRows.length) {
    root.innerHTML = `<p class="muted">${esc(t("لا توجد أكواد حتى الآن.", "No codes yet."))}</p>`;
    return;
  }
  root.innerHTML = invitationRows
    .map((x) => {
      const used = Boolean(x.used_at || x.used_by);
      const usedText = used
        ? `${esc(t("استخدمه: ", "Used by: "))}${esc(invitationNames.get(x.used_by) || t("طالب", "Student"))}${x.used_at ? ` · ${esc(localeDate(x.used_at))}` : ""}`
        : esc(t("لم يُستخدم بعد", "Not used yet"));
      return `<div class="invitation-code-row"><code>${esc(x.code)}</code><button type="button" class="outline-btn" data-copy-invite="${esc(x.code)}">${esc(t("نسخ", "Copy"))}</button>${
        used
          ? `<span class="invite-used">${esc(t("✓ مستخدم", "✓ Used"))}</span>`
          : `<span class="invite-available">${esc(t("متاح", "Available"))}</span>` +
            '<button type="button" class="outline-btn danger-btn" data-delete-invite="' +
            esc(x.id) +
            `">${esc(t("حذف", "Delete"))}</button>`
      }<small>${usedText}</small></div>`;
    })
    .join("");
  root.querySelectorAll("[data-copy-invite]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copyInvite);
        say("invitationAdminMessage", t("تم نسخ الكود.", "The code was copied."));
      } catch {
        say(
          "invitationAdminMessage",
          t("تعذر النسخ تلقائيًا؛ انسخ الكود يدويًا.", "Copying failed; copy the code by hand."),
          true,
        );
      }
    }),
  );
  root.querySelectorAll("[data-delete-invite]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm(t("هل تريد حذف كود الدعوة غير المستخدم؟", "Delete this unused invitation code?"))) return;
      b.disabled = true;
      const { error } = await db.rpc("admin_delete_unused_invitation_code", {
        p_code_id: b.dataset.deleteInvite,
      });
      b.disabled = false;
      if (error) {
        say("invitationAdminMessage", error.message, true);
        return;
      }
      say("invitationAdminMessage", t("تم حذف كود الدعوة غير المستخدم.", "The unused invitation code was deleted."));
      await loadInvitationCodes();
    }),
  );
}

export async function loadInvitationCodes() {
  const root = $("invitationCodesList");
  if (!root) return;
  // Say something straight away: an empty panel that stays empty looks like a
  // button that did nothing.
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل الأكواد...", "Loading codes..."))}</p>`;
  try {
    const { data, error } = await db
      .from("invitation_codes")
      .select("id,code,used_at,used_by")
      .order("created_at", { ascending: false });
    if (error) {
      root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
      return;
    }
    const userIds = [...new Set((data || []).map((x) => x.used_by).filter(Boolean))];
    const { data: profiles } = userIds.length
      ? await db.from("profiles").select("id,full_name").in("id", userIds)
      : { data: [] };
    invitationNames = new Map((profiles || []).map((p) => [p.id, p.full_name]));
    invitationRows = data || [];
    renderInvitationCodes();
  } catch (e) {
    root.innerHTML = `<p class="form-note">${esc(e?.message || t("تعذر تحميل الأكواد.", "The codes could not be loaded."))}</p>`;
  }
}

export function renderAdminUsers() {
  const root = $("adminUsersList");
  if (!root) return;
  const en = document.documentElement.lang === "en";
  const query = String($("usersSearch")?.value || "")
    .trim()
    .toLowerCase();
  const filtered = state.cachedAdminUsers.filter(
    (u) =>
      !query ||
      String(u.full_name || "")
        .toLowerCase()
        .includes(query) ||
      String(u.email || "")
        .toLowerCase()
        .includes(query),
  );
  if (query && !filtered.length) {
    // An empty search result says so once, instead of showing empty groups.
    const typed = String($("usersSearch")?.value || "").trim();
    root.innerHTML = `<p class="muted">${esc(
      t(`لا يوجد حساب مطابق لـ «${typed}».`, `No account matches "${typed}".`),
    )}</p>`;
    return;
  }
  const admins = filtered.filter((u) => u.role === "admin");
  const students = filtered.filter((u) => u.role !== "admin");
  const renderRows = (rows) =>
    rows
      .map((u) => {
        const self = u.user_id === state.currentAdminUserId;
        return `<div class="admin-user-row"><div class="admin-user-identity"><b>${esc(accountName(u))}</b><small>${esc(u.email || (en ? "No email" : "لا يوجد بريد"))}</small></div><div class="admin-user-actions"><button type="button" class="role-switch" data-user-role="${u.user_id}" data-current-role="${u.role}" aria-pressed="${u.role === "admin"}" ${u.role === "admin" && self ? `disabled title="${en ? "You cannot remove your own admin role" : "لا يمكنك إلغاء صلاحيتك بنفسك"}"` : ""}>${u.role === "admin" ? "ON · " + (en ? "Admin" : "مسؤول") : "OFF · " + (en ? "Student" : "طالب")}</button><button type="button" class="delete-user-btn" data-delete-user="${u.user_id}" ${self || u.role === "admin" ? `disabled title="${self ? (en ? "You cannot delete your current account" : "لا يمكنك حذف الحساب الذي تستخدمه") : en ? "Remove admin role before deleting this account" : "ألغِ صلاحية الأدمن أولًا قبل حذف الحساب"}"` : ""} aria-label="${en ? "Delete account" : "حذف الحساب"}" title="${en ? "Delete account" : "حذف الحساب"}"><span aria-hidden="true">&#128465;</span></button></div></div>`;
      })
      .join("");
  const renderGroup = (title, rows, kind = "semester", groupKey = "") => {
    const bodyId = `users-group-${kind}-${String(groupKey || "all").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    return `<section class="user-group user-group-${kind}"><button type="button" class="user-group-toggle" data-toggle-user-group aria-expanded="false" aria-controls="${bodyId}"><span class="user-group-title">${title}</span><span class="user-group-meta"><span class="user-group-count">${rows.length}</span><span class="user-group-chevron" aria-hidden="true">⌄</span></span></button><div class="user-group-body" id="${bodyId}" hidden>${renderRows(rows) || `<p class="user-group-empty">${en ? "No accounts in this group." : "لا يوجد طلاب في هذه المجموعة حاليًا."}</p>`}</div></section>`;
  };
  const semesterGroups = (state.semesters || [])
    .slice()
    .sort((a, b) => Number(a.semester_number) - Number(b.semester_number))
    .filter((sem) => students.some((u) => String(u.semester_id || "") === String(sem.id)))
    .map((sem) =>
      renderGroup(
        esc(sem.name ? (!en ? String(sem.name).replace(/^semester\s*(\d+)$/i, "السمستر $1") : sem.name) : (en ? "Semester " : "السمستر ") + sem.semester_number),
        students.filter((u) => String(u.semester_id || "") === String(sem.id)),
        "semester",
        sem.id,
      ),
    );
  const knownSemesterIds = new Set((state.semesters || []).map((s) => String(s.id)));
  const unassigned = students.filter((u) => !u.semester_id || !knownSemesterIds.has(String(u.semester_id)));
  root.innerHTML = `<div class="users-groups-wrap">${renderGroup(en ? "Administrators" : "المسؤولون", admins, "admins", "admins")}<div class="users-semesters-heading">${en ? "Students by semester" : "الطلاب حسب السمستر"}</div>${semesterGroups.join("")}${unassigned.length ? renderGroup(en ? "No semester assigned" : "بدون سمستر محدد", unassigned, "unassigned", "unassigned") : ""}</div>`;
  root.querySelectorAll("[data-toggle-user-group]").forEach((toggle) =>
    toggle.addEventListener("click", () => {
      const body = $(toggle.getAttribute("aria-controls"));
      if (!body) return;
      const willOpen = body.hidden;
      body.hidden = !willOpen;
      toggle.setAttribute("aria-expanded", String(willOpen));
      toggle.classList.toggle("is-open", willOpen);
    }),
  );
  root.querySelectorAll("[data-delete-user]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const userId = btn.dataset.deleteUser;
      const target = state.cachedAdminUsers.find((u) => u.user_id === userId);
      if (!target || userId === state.currentAdminUserId) return;
      const displayName = target.full_name || target.email || (en ? "this account" : "هذا الحساب");
      const confirmText = en
        ? `Permanently delete ${displayName} (${target.email || "no email"})? Their personal learning data, attempts, favorites and lesson progress will be deleted. Questions and books they added will be preserved. This cannot be undone.`
        : `هل تريد حذف حساب ${displayName} (${target.email || "بدون بريد"}) نهائيًا؟ سيتم حذف بياناته الدراسية ومحاولاته ومفضلاته وتقدمه. ستظل الأسئلة والكتب التي أضافها محفوظة. لا يمكن التراجع عن الحذف.`;
      if (!confirm(confirmText)) return;
      btn.disabled = true;
      let result;
      try {
        result = await db.functions.invoke("clever-handler", { body: { user_id: userId } });
      } catch (e) {
        btn.disabled = false;
        say(
          "usersMessage",
          e.message || t("تعذر الاتصال بخدمة حذف الحساب.", "Could not reach the account-deletion service."),
          true,
        );
        return;
      }
      btn.disabled = false;
      if (result.error) {
        let message = result.error.message || t("تعذر حذف الحساب.", "The account could not be deleted.");
        try {
          const body = await result.error.context?.json();
          if (body?.error) message = body.error;
        } catch {}
        say("usersMessage", message, true);
        return;
      }
      if (result.data?.error) {
        say("usersMessage", result.data.error, true);
        return;
      }
      say("usersMessage", en ? "Account deleted successfully." : "تم حذف الحساب بنجاح.");
      await loadAdminUsers();
    }),
  );
  root.querySelectorAll("[data-user-role]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const userId = btn.dataset.userRole,
        makeAdmin = btn.dataset.currentRole !== "admin";
      const promptText = makeAdmin
        ? en
          ? "Promote this account to administrator?"
          : "هل تريد ترقية هذا الحساب إلى مسؤول؟"
        : en
          ? "Remove administrator access from this account?"
          : "هل تريد إلغاء صلاحية المسؤول لهذا الحساب؟";
      if (!confirm(promptText)) return;
      btn.disabled = true;
      const { error } = await db.rpc("admin_set_user_admin", {
        p_user_id: userId,
        p_make_admin: makeAdmin,
      });
      btn.disabled = false;
      if (error) {
        say("usersMessage", error.message, true);
        return;
      }
      say(
        "usersMessage",
        makeAdmin
          ? en
            ? "Account promoted to administrator."
            : "تمت ترقية الحساب إلى مسؤول."
          : en
            ? "Administrator access removed."
            : "تم إلغاء صلاحية المسؤول لهذا الحساب.",
      );
      cacheDrop("admin-users");
      await loadAdminUsers();
    }),
  );
}

export async function loadAdminUsers() {
  const root = $("adminUsersList");
  if (!root) return;
  root.innerHTML = `<p class="muted">${esc(t("جارٍ تحميل المستخدمين...", "Loading users..."))}</p>`;
  const [
    { data, error },
    {
      data: { user },
    },
  ] = await Promise.all([getAdminUsers(), db.auth.getUser()]);
  if (error) {
    root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
    return;
  }
  state.currentAdminUserId = user?.id || null;
  state.cachedAdminUsers = data || [];
  renderAdminUsers();
}

let invitationAdminWired = false;

// Wires the invitation panel's controls. It runs the moment this module loads
// (see the last lines of this file) instead of at the end of initAdmin: the
// panel is plain markup and needs no data, so its buttons have to answer a tap
// straight away, not after the catalog, the books list and the user list have
// finished loading.
export function setupInvitationAdmin() {
  if (invitationAdminWired) return;
  const toggle = $("toggleInvitationCodes");
  const wrap = $("invitationCodesWrap");
  if (!toggle || !wrap) return;
  invitationAdminWired = true;

  $("generateInvitationCodes")?.addEventListener("click", async () => {
    const count = Number($("invitationCodeCount").value);
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      say("invitationAdminMessage", t("اكتب عددًا صحيحًا من 1 إلى 1000.", "Type a whole number from 1 to 1000."), true);
      return;
    }
    $("generateInvitationCodes").disabled = true;
    const { data, error } = await db.rpc("admin_generate_invitation_codes", { p_count: count });
    $("generateInvitationCodes").disabled = false;
    if (error) {
      say("invitationAdminMessage", error.message, true);
      return;
    }
    say(
      "invitationAdminMessage",
      t(`تم إنشاء ${(data || []).length} كود بنجاح.`, `${(data || []).length} code(s) were created.`),
    );
    wrap.hidden = false;
    syncInvitationCodeToggle();
    await loadInvitationCodes();
  });
  toggle.addEventListener("click", () => {
    wrap.hidden = !wrap.hidden;
    syncInvitationCodeToggle();
    if (!wrap.hidden) loadInvitationCodes();
  });
  $("refreshInvitationCodes")?.addEventListener("click", () => loadInvitationCodes());
  $("deleteUnusedInvitationCodes")?.addEventListener("click", async () => {
    const button = $("deleteUnusedInvitationCodes");
    if (
      !confirm(
        t(
          "سيتم حذف جميع أكواد الدعوة التي لم يستخدمها أي طالب فقط. الأكواد المستخدمة وحسابات الطلاب لن تتأثر. هل تريد المتابعة؟",
          "Only invitation codes no student has used are deleted. Used codes and student accounts are untouched. Continue?",
        ),
      )
    )
      return;
    button.disabled = true;
    const { data, error } = await db.rpc("admin_delete_all_unused_invitation_codes");
    button.disabled = false;
    if (error) {
      say("invitationAdminMessage", error.message, true);
      return;
    }
    const deleted = Number(data) || 0;
    say(
      "invitationAdminMessage",
      t(
        `تم حذف ${deleted} كود غير مستخدم. الأكواد المستخدمة لم يتم المساس بها.`,
        `${deleted} unused code(s) were deleted. Used codes were left untouched.`,
      ),
    );
    await loadInvitationCodes();
  });
}

// The invitation panel is plain markup with no data behind it, so its buttons
// are wired as soon as this module runs instead of at the end of initAdmin.
// Wiring it late left the show/hide button visible but dead for the first
// seconds after the page opened, which is what the owner ran into.
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setupInvitationAdmin);
else setupInvitationAdmin();
