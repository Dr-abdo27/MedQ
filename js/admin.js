// Admin panel: catalog management, book uploads, the review queue, invitation
// codes and the user list.

import { db } from "./config.js";
import { $, esc, isStaleProcessingJob, keyLetter, say, state } from "./core.js";
import { fillAdminSubjectSelects, loadCatalog } from "./catalog.js";
import { detect as detectAnswerKey } from "./answer-key-reader.js";

export async function isAdmin() {
  const { data } = await db.from("user_roles").select("role");
  return (data || []).some((x) => x.role === "admin");
}

export async function loadUploadedBooks() {
  const root = $("uploadedBooksList");
  if (!root) return;
  root.innerHTML = '<p class="muted">جارٍ تحميل الملفات...</p>';
  const { data: books, error } = await db
    .from("books")
    .select("id,title,original_filename,storage_path,created_at,semester_id,subject_id")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) {
    root.textContent = "تعذر تحميل الملفات: " + error.message;
    return;
  }
  if (!books?.length) {
    root.innerHTML = '<p class="muted">لا توجد ملفات مرفوعة حتى الآن.</p>';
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
    root.textContent = "تعذر تحميل سجل المعالجة: " + jobsError.message;
    return;
  }
  const rows = [];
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
        .map((j) => (isStaleProcessingJob(j) ? "معالجة متوقفة (يمكن حذفها)" : j.processing_status))
        .join("، ") || "غير معالج";
    const hasActiveProcessing = related.some(
      (j) => j.processing_status === "processing" && !isStaleProcessingJob(j),
    );
    const semester = state.semesters.find((x) => String(x.id) === String(book.semester_id));
    rows.push(
      `<article class="live-question-card"><h3>${esc(book.original_filename || book.title)}</h3><p>${esc(semester?.name || "سمستر غير محدد")} · ${esc(subject?.name || "مادة غير محددة")} · ${importedCount} سؤال مستورد · ${esc(status)}</p><small class="muted">${book.created_at ? new Date(book.created_at).toLocaleString("ar-EG") : ""}</small><div class="book-delete-actions"><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(book.id)}" data-delete-mode="preserve" ${hasActiveProcessing ? 'disabled title="المعالجة ما زالت نشطة"' : ""}>حذف الكتاب فقط</button><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(book.id)}" data-delete-mode="with_questions" ${hasActiveProcessing ? 'disabled title="المعالجة ما زالت نشطة"' : ""}>حذف الكتاب مع أسئلته</button></div></article>`,
    );
  }
  root.innerHTML = rows.join("") || '<p class="muted">لا توجد ملفات مرفوعة.</p>';
  root.querySelectorAll("[data-delete-uploaded-book]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const bookId = btn.dataset.deleteUploadedBook;
      const book = books.find((x) => String(x.id) === String(bookId));
      const mode = btn.dataset.deleteMode || "preserve";
      if (await deleteBooks([book], mode, btn)) await refreshBookAdminViews();
    }),
  );
}

export async function refreshBookAdminViews() {
  const { data: remainingBooks } = await db
    .from("books")
    .select("id,title")
    .order("created_at", { ascending: false });
  if ($("manualBookSelect"))
    $("manualBookSelect").innerHTML =
      '<option value="">بدون كتاب مرتبط</option>' +
      (remainingBooks || []).map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join("");
  await loadUploadedBooks();
  await loadAdminStats();
}

export async function deleteBooks(books, mode = "preserve", button = null) {
  const selected = (books || []).filter(Boolean);
  if (!selected.length) {
    alert("لا توجد كتب لحذفها.");
    return false;
  }
  if (!["preserve", "with_questions"].includes(mode)) {
    alert("اختيار الحذف غير صحيح.");
    return false;
  }
  const ids = selected.map((b) => b.id);
  const { data: jobs, error: jobsError } = await db
    .from("book_upload_jobs")
    .select("id,book_id,processing_status,created_at,updated_at")
    .in("book_id", ids);
  if (jobsError) {
    alert("تعذر فحص حالة معالجة الكتب: " + jobsError.message);
    return false;
  }
  const active = (jobs || []).filter((j) => j.processing_status === "processing" && !isStaleProcessingJob(j));
  if (active.length) {
    alert("هناك كتاب ما زالت معالجته نشطة. انتظر انتهاءها ثم حاول الحذف مرة أخرى.");
    return false;
  }
  const names = selected.map((b) => "• " + (b.original_filename || b.title)).join("\n");
  const destructive = mode === "with_questions";
  const description = destructive
    ? "سيتم حذف ملفات الكتب والأسئلة المرتبطة بها من بنك الأسئلة. سيؤدي ذلك إلى حذف مفاتيح الإجابات وسجلات المحاولات والمفضلة والتقدم المرتبطة بهذه الأسئلة إذا كانت مرتبطة بها بعلاقات الحذف في قاعدة البيانات. لا يمكن التراجع عن هذا الإجراء."
    : "سيتم حذف ملفات الكتب وسجلات الرفع فقط، مع الاحتفاظ بجميع الأسئلة المستخرجة ومفاتيح الإجابات وسجلات الطلاب ومراجع المصدر.";
  if (!confirm(`${description}\n\n${names}\n\nهل تريد المتابعة؟`)) return false;
  if (
    destructive &&
    !confirm("تأكيد أخير: أنت تختار حذف الأسئلة المرتبطة بهذه الكتب أيضًا، وليس الملفات فقط. هل أنت متأكد؟")
  )
    return false;
  const originalText = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = "جارٍ الحذف...";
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
    alert("تعذر إكمال الحذف: " + (error?.message || String(error)) + "\nلم يتم إكمال حذف سجلات الكتب.");
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText || "حذف الكتاب";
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
    if (uploadTitle) uploadTitle.textContent = "رفع ملف أسئلة (PDF أو DOCX)";
    if (uploadHint) uploadHint.textContent = "PDF نصي أو Word DOCX فقط، بدون صور أو ملفات ممسوحة ضوئيًا";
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
    await loadCatalog();
    fillAdminSubjectSelects();
    globalSemester.addEventListener("change", async () => {
      state.activeAdminSemesterId = globalSemester.value;
      localStorage.setItem("medq-admin-active-semester", state.activeAdminSemesterId);
      await loadCatalog();
      fillAdminSubjectSelects();
    });
  }
  fillAdminSubjectSelects();
  const { data: bookRows } = await db
    .from("books")
    .select("id,title")
    .order("created_at", { ascending: false });
  if ($("manualBookSelect"))
    $("manualBookSelect").innerHTML =
      '<option value="">بدون كتاب مرتبط</option>' +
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
      alert("لا توجد كتب مرفوعة لحذفها.");
      return;
    }
    const choice = prompt(
      "اختر نوع الحذف بكتابة الرقم:\n1 - حذف كل ملفات الكتب فقط مع الاحتفاظ بالأسئلة\n2 - حذف كل الكتب والأسئلة المرتبطة بها\n\nاكتب 1 أو 2",
    );
    if (choice !== "1" && choice !== "2") return;
    if (await deleteBooks(allBooks, choice === "2" ? "with_questions" : "preserve", button))
      await refreshBookAdminViews();
  });
  await setupInvitationAdmin();
  await loadAdminUsers();
  $("refreshUsers")?.addEventListener("click", loadAdminUsers);
  $("usersSearch")?.addEventListener("input", renderAdminUsers);
  const { data: adminUsers } = await db.rpc("admin_list_users");
  if ($("adminStudentSelect"))
    $("adminStudentSelect").innerHTML =
      '<option value="">اختر الطالب</option>' +
      (adminUsers || [])
        .filter((x) => x.role !== "admin")
        .map(
          (x) =>
            `<option value="${x.user_id}">${esc(x.full_name || "Student")} · ${esc(state.semesters.find((s) => s.id === x.semester_id)?.name || "بدون سمستر")}</option>`,
        )
        .join("");
  $("assignStudentSemester")?.addEventListener("click", async () => {
    const id = $("adminStudentSelect").value,
      semester_id = $("adminStudentSemester").value;
    if (!id) {
      say("adminStudentMessage", "اختر الطالب.", true);
      return;
    }
    const { error } = await db.rpc("admin_assign_student_semester", {
      p_user_id: id,
      p_semester_id: semester_id,
    });
    say("adminStudentMessage", error ? error.message : "تم تحديث سمستر الطالب.", !!error);
    if (!error) {
      await loadAdminUsers();
    }
  });
  $("assignSubjectSemester")?.addEventListener("click", async () => {
    const subjectId = $("adminSubjectSelect").value,
      semester_id = $("adminSemester").value;
    if (!subjectId) {
      say("adminCatalogMessage", "اختر المادة أولًا.", true);
      return;
    }
    const { error } = await db.from("subjects").update({ semester_id }).eq("id", subjectId);
    if (error) {
      say("adminCatalogMessage", error.message, true);
      return;
    }
    say("adminCatalogMessage", "تم إسناد المادة للسمستر.");
    await loadCatalog();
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
        say("adminCatalogMessage", "اكتب اسم المادة.", true);
        return;
      }
      createSubjectButton.dataset.busy = "1";
      createSubjectButton.disabled = true;
      try {
        const { error } = await db.from("subjects").insert({ name, description, semester_id });
        if (error) {
          say("adminCatalogMessage", error.message, true);
          return;
        }
        say("adminCatalogMessage", "تمت إضافة المادة.");
        $("adminSubjectName").value = "";
        await loadCatalog();
        fillAdminSubjectSelects();
      } catch (error) {
        say("adminCatalogMessage", error?.message || "حدث خطأ أثناء إضافة المادة.", true);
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
      if (!subject_id || !title) {
        say("adminCatalogMessage", "اختر المادة واكتب اسم الدرس.", true);
        return;
      }
      const chosenSubject = state.subjects.find((x) => String(x.id) === String(subject_id));
      if (
        state.activeAdminSemesterId &&
        String(chosenSubject?.semester_id) !== String(state.activeAdminSemesterId)
      ) {
        say("adminCatalogMessage", "اختر مادة تابعة للسمستر النشط من أعلى الموقع.", true);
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
        say("adminCatalogMessage", "تمت إضافة الدرس.");
        $("adminLessonTitle").value = "";
        await loadCatalog();
        fillAdminSubjectSelects();
      } catch (error) {
        say("adminCatalogMessage", error?.message || "حدث خطأ أثناء إضافة الدرس.", true);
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
        say("uploadName", "اختر المادة وملف PDF أو DOCX.", true);
        return;
      }
      if (!supportedFile) {
        say(
          "uploadName",
          fileExtension === "doc"
            ? "صيغة DOC القديمة غير مدعومة مباشرة. احفظ الملف بصيغة DOCX ثم ارفعه."
            : "نوع الملف غير مدعوم. اختر PDF نصيًا أو DOCX.",
          true,
        );
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        say("uploadName", "الحد الأقصى لحجم الملف 20MB.", true);
        return;
      }
      if ($("bookSource").value !== "previous_year" && scope === "single_lesson" && !lectureId) {
        say("uploadName", "اختر الدرس الذي يخصه الملف.", true);
        return;
      }
      const contentType =
        fileExtension === "pdf"
          ? "application/pdf"
          : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const subject = state.subjects.find((x) => String(x.id) === String(subjectId));
      const semester_id = subject?.semester_id;
      if (!semester_id) {
        say("uploadName", "المادة غير مرتبطة بسمستر.", true);
        return;
      }
      uploadBookButton.dataset.busy = "1";
      uploadBookButton.disabled = true;
      try {
        say("uploadName", `1/3 جارٍ فحص الملف ومفتاح الإجابات محليًا دون ذكاء اصطناعي...`);
        let visualAnswerKey = {};
        if (fileExtension === "pdf") {
          try {
            const visual = await detectAnswerKey(file);
            visualAnswerKey = visual.answers || {};
            if (visual.message) say("uploadName", visual.message);
          } catch (readerError) {
            console.warn("Visual answer-key reader:", readerError);
            say("uploadName", "تعذر قراءة الدوائر بصريًا؛ ستتم محاولة قراءة مفتاح الإجابات النصي.");
          }
        }
        const {
          data: { user },
        } = await db.auth.getUser();
        if (!user) throw new Error("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.");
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
          "2/3 تم الرفع. جارٍ قراءة الملف واستخراج الأسئلة الموجودة ومطابقة مفتاح الإجابات...",
        );
        const processed = await db.functions.invoke("process-book", {
          body: { job_id: job.data.id, visual_answer_key: visualAnswerKey },
        });
        if (processed.error)
          throw new Error(
            `فشلت المعالجة: ${processed.data?.error || processed.error.message}. راجع سجل طلب المعالجة.`,
          );
        const result = processed.data || {};
        say(
          "uploadName",
          `3/3 اكتملت المعالجة: تمت إضافة ${result.generated_count || 0} سؤالًا جديدًا ${publicationMode === "auto" ? "ونُشرت الأسئلة المكتملة تلقائيًا" : "إلى قائمة انتظار المراجعة"}، وتم تجاوز ${result.duplicate_count || 0} سؤال مكرر. ${publicationMode === "auto" ? "الأسئلة التي ينقصها السؤال أو الاختيارات أو الإجابة الصحيحة لم تُنشر." : "لن تظهر الأسئلة للطلاب قبل اعتمادها."}${result.warnings?.length ? " توجد ملاحظات على بعض الأسئلة؛ راجع سجل المعالجة." : ""}`,
        );
        $("bookUpload").value = "";
        await loadCatalog();
        fillAdminSubjectSelects();
        await loadUploadedBooks();
        await loadAdminStats();
      } catch (error) {
        say("uploadName", error?.message || "حدث خطأ أثناء رفع ومعالجة الملف.", true);
      } finally {
        uploadBookButton.dataset.busy = "0";
        uploadBookButton.disabled = false;
      }
    });
  }
  $("saveManualQuestion")?.addEventListener("click", async () => {
    const lecture_id = $("manualQuestionLesson").value,
      question_text = $("manualQuestionText").value.trim(),
      options = [0, 1, 2, 3].map((i) => $(`manualOption${i}`).value.trim()),
      correct_option = Number($("manualCorrect").value),
      explanation_excerpt = $("manualExplanation").value.trim(),
      source_paragraph = $("manualBookExcerpt").value.trim(),
      source_page = $("manualSourcePage").value ? Number($("manualSourcePage").value) : null;
    if (!lecture_id || !question_text || options.some((x) => !x)) {
      say("manualQuestionMessage", "اختر الدرس واكتب السؤال والاختيارات الأربعة.", true);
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
        source_excerpt: source_paragraph || null,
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
    say("manualQuestionMessage", "تم حفظ السؤال في قائمة المراجعة، ولن يظهر للطلاب قبل اعتماده.");
    [
      "manualQuestionText",
      "manualOption0",
      "manualOption1",
      "manualOption2",
      "manualOption3",
      "manualExplanation",
      "manualBookExcerpt",
      "manualSourcePage",
    ].forEach((id) => ($(id).value = ""));
  });
  $("loadCoverage")?.addEventListener("click", loadCoverage);
  $("loadQuestionReports")?.addEventListener("click", loadQuestionReports);
  await loadAdminStats();
  $("loadPendingQuestions")?.addEventListener("click", loadPendingQuestions);
}

export async function loadAdminStats() {
  const requests = await Promise.all([
    db.from("user_roles").select("user_id").eq("role", "student"),
    db.from("questions").select("id", { count: "exact", head: true }).eq("review_status", "approved"),
    db.from("questions").select("id", { count: "exact", head: true }).eq("review_status", "pending"),
    db.from("books").select("id", { count: "exact", head: true }),
  ]);
  const values = [
    requests[0].data?.length ?? "—",
    requests[1].count ?? "—",
    requests[2].count ?? "—",
    requests[3].count ?? "—",
  ];
  ["adminStudentsCount", "adminQuestionsCount", "adminPendingCount", "adminBooksCount"].forEach((id, i) => {
    if ($(id)) $(id).textContent = values[i];
  });
}

export async function loadCoverage() {
  const root = $("coverageRows");
  root.innerHTML = "<p>جارٍ التحميل...</p>";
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
  root.innerHTML =
    (data || [])
      .map(
        (x) =>
          `<div class="performance-row"><b>${esc(x.subject_name)} · ${esc(x.lecture_title)}</b><span>منشور: ${x.published_questions} · معلق: ${x.pending_questions}</span></div>`,
      )
      .join("") || '<p class="muted">لا توجد دروس حتى الآن.</p>';
}

export async function loadQuestionReports() {
  const root = $("questionReports");
  root.innerHTML = "<p>جارٍ التحميل...</p>";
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
          `<article class="live-question-card"><p><b>بلاغ طالب</b> · ${esc(r.status)}</p><p>${esc(r.report_text || "بدون تفاصيل إضافية")}</p><button class="outline-btn" data-report-status="resolved" data-report-id="${r.id}">تمت المراجعة</button> <button class="outline-btn" data-report-status="rejected" data-report-id="${r.id}">رفض البلاغ</button></article>`,
      )
      .join("") || '<p class="muted">لا توجد بلاغات.</p>';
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

export async function loadPendingQuestions() {
  const root = $("pendingQuestions");
  if (!root) return;
  root.innerHTML = "<p>جارٍ التحميل...</p>";
  const { data, error } = await db
    .from("admin_question_review")
    .select(
      "id,question_text,options,correct_option,explanation_excerpt,review_status,lecture_id,source_page,source_excerpt,source_book,source_type,difficulty,source_reference,semester_id",
    )
    .eq("review_status", "pending")
    .eq("semester_id", state.activeAdminSemesterId)
    .limit(100);
  if (error) {
    root.textContent = error.message;
    return;
  }
  if (!data?.length) {
    root.innerHTML = '<p class="muted">لا توجد أسئلة معلقة للمراجعة.</p>';
    return;
  }
  root.innerHTML =
    `<div class="pending-bulk-actions"><button type="button" class="primary" id="approveAllPending">الموافقة على الكل (${data.length})</button></div>` +
    data
      .map((q) => {
        const incompleteOptions =
          !Array.isArray(q.options) ||
          q.options.length !== 4 ||
          q.options.some((o) => !String(o || "").trim());
        return `<article class="live-question-card" data-incomplete-options="${incompleteOptions ? "true" : "false"}"><h3>${esc(q.question_text)}</h3><p>${(q.options || []).map((o, i) => `${"ABCD"[i]}. ${esc(o || "— اختيار ناقص —")}`).join("<br>")}</p><p>Correct option: ${keyLetter(q.correct_option) || "—"} · ${esc(q.difficulty || "")}</p><p>${esc(q.explanation_excerpt || "")}</p>${incompleteOptions ? '<p class="warn-text">السؤال يحتوي على اختيارات ناقصة؛ استكملها قبل الاعتماد.</p>' : ""}${q.source_excerpt ? `<div class="book-reference"><b>دليل المصدر:</b> ${esc(q.source_book || "PDF")}${q.source_page ? ` · Page ${q.source_page}` : ""}<p>${esc(q.source_excerpt)}</p></div>` : '<p class="warn-text">لا يوجد اقتباس مصدر محفوظ؛ لا تعتمد السؤال قبل التحقق منه.</p>'}<small class="muted">${esc(q.source_type || "")} · ${esc(q.source_reference || "")}</small><div><button class="outline-btn" data-pending-edit="${q.id}">استكمال/تعديل</button> <button class="outline-btn" data-review="${q.id}" data-status="approved">اعتماد</button> <button class="outline-btn" data-review="${q.id}" data-status="rejected">رفض</button> <button class="outline-btn" data-pending-delete="${q.id}">حذف</button></div></article>`;
      })
      .join("");
  root.querySelectorAll("[data-pending-edit]").forEach((b) =>
    b.addEventListener("click", async () => {
      const card = b.closest("article");
      const q = data.find((x) => String(x.id) === String(b.dataset.pendingEdit));
      if (!q) return;
      const question_text = prompt("نص السؤال:", q.question_text || "");
      if (question_text === null || !question_text.trim()) return;
      const options = ["A", "B", "C", "D"].map((letter, i) =>
        prompt(`نص الاختيار ${letter}:`, String(q.options?.[i] || "")),
      );
      if (options.some((x) => x === null)) return;
      if (options.some((x) => !x.trim())) {
        alert("يجب استكمال الاختيارات الأربعة قبل الحفظ.");
        return;
      }
      const { error } = await db
        .from("questions")
        .update({ question_text: question_text.trim(), options: options.map((x) => x.trim()) })
        .eq("id", b.dataset.pendingEdit);
      if (error) {
        alert("تعذر حفظ التعديلات: " + error.message);
        return;
      }
      await loadPendingQuestions();
    }),
  );
  $("approveAllPending")?.addEventListener("click", async () => {
    if (!confirm("اعتماد جميع الأسئلة المعلقة في السمستر الحالي؟")) return;
    const { data: approvedCount, error } = await db.rpc("admin_approve_all_pending_questions", {
      p_semester_id: state.activeAdminSemesterId,
    });
    if (error) {
      alert(error.message);
      return;
    }
    say(
      "adminCatalogMessage",
      `تم اعتماد ${approvedCount || 0} سؤال مكتمل. الأسئلة التي ينقصها السؤال أو الاختيارات أو مفتاح الإجابة ظلت في قائمة المراجعة.`,
    );
    await loadPendingQuestions();
    await loadAdminStats();
  });
  root.querySelectorAll("[data-review]").forEach((b) =>
    b.addEventListener("click", async () => {
      const card = b.closest("article");
      const {
        data: { user },
      } = await db.auth.getUser();
      if (b.dataset.status === "approved") {
        if (card?.dataset.incompleteOptions === "true") {
          alert("لا يمكن اعتماد السؤال قبل استكمال الاختيارات الأربعة. اضغط استكمال/تعديل أولًا.");
          return;
        }
        const reviewed = data.find((x) => String(x.id) === String(b.dataset.review));
        let correct = keyLetter(reviewed?.correct_option);
        if (!correct) {
          const entered = prompt(
            "هذا السؤال ليس له مفتاح إجابة محفوظ. اكتب الإجابة الصحيحة بعد مراجعتها (A أو B أو C أو D):",
          );
          if (entered === null) return;
          correct = entered.trim().toUpperCase();
          if (!["A", "B", "C", "D"].includes(correct)) {
            alert("الإجابة يجب أن تكون A أو B أو C أو D.");
            return;
          }
          let { error: keyError } = await db
            .from("question_keys")
            .upsert(
              { question_id: b.dataset.review, correct_option: correct },
              { onConflict: "question_id" },
            );
          if (keyError) {
            ({ error: keyError } = await db
              .from("question_keys")
              .upsert(
                { question_id: b.dataset.review, correct_option: String("ABCD".indexOf(correct)) },
                { onConflict: "question_id" },
              ));
          }
          if (keyError) {
            alert("تعذر حفظ الإجابة الصحيحة: " + keyError.message);
            return;
          }
        }
      }
      const { error } = await db
        .from("questions")
        .update({
          status: b.dataset.status,
          review_status: b.dataset.status,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq("id", b.dataset.review);
      if (error) {
        alert(error.message);
        return;
      }
      card?.remove();
    }),
  );
  root.querySelectorAll("[data-pending-delete]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("حذف السؤال نهائيًا؟")) return;
      const { error } = await db.from("questions").delete().eq("id", b.dataset.pendingDelete);
      if (error) {
        alert(error.message);
        return;
      }
      b.closest("article").remove();
    }),
  );
}

export async function loadInvitationCodes() {
  const root = $("invitationCodesList");
  if (!root) return;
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
  const names = new Map((profiles || []).map((p) => [p.id, p.full_name]));
  root.innerHTML = (data || []).length
    ? (data || [])
        .map(
          (x) =>
            `<div class="invitation-code-row"><code>${esc(x.code)}</code><button type="button" class="outline-btn" data-copy-invite="${esc(x.code)}">نسخ</button>${x.used_at || x.used_by ? '<span class="invite-used">✓ مستخدم</span>' : '<span class="invite-available">متاح</span>' + '<button type="button" class="outline-btn danger-btn" data-delete-invite="' + esc(x.id) + '">حذف</button>'}<small>${x.used_at || x.used_by ? `استخدمه: ${esc(names.get(x.used_by) || "طالب")}${x.used_at ? ` · ${new Date(x.used_at).toLocaleString("ar-EG")}` : ""}` : "لم يُستخدم بعد"}</small></div>`,
        )
        .join("")
    : '<p class="muted">لا توجد أكواد حتى الآن.</p>';
  root.querySelectorAll("[data-copy-invite]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copyInvite);
        say("invitationAdminMessage", "تم نسخ الكود.");
      } catch {
        say("invitationAdminMessage", "تعذر النسخ تلقائيًا؛ انسخ الكود يدويًا.", true);
      }
    }),
  );
  root.querySelectorAll("[data-delete-invite]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("هل تريد حذف كود الدعوة غير المستخدم؟")) return;
      b.disabled = true;
      const { error } = await db.rpc("admin_delete_unused_invitation_code", {
        p_code_id: b.dataset.deleteInvite,
      });
      b.disabled = false;
      if (error) {
        say("invitationAdminMessage", error.message, true);
        return;
      }
      say("invitationAdminMessage", "تم حذف كود الدعوة غير المستخدم.");
      await loadInvitationCodes();
    }),
  );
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
  const admins = filtered.filter((u) => u.role === "admin");
  const students = filtered.filter((u) => u.role !== "admin");
  const renderRows = (rows) =>
    rows
      .map((u) => {
        const self = u.user_id === state.currentAdminUserId;
        return `<div class="admin-user-row"><div class="admin-user-identity"><b>${esc(u.full_name || (en ? "No name" : "بدون اسم"))}</b><small>${esc(u.email || (en ? "No email" : "لا يوجد بريد"))}</small></div><div class="admin-user-actions"><button type="button" class="role-switch" data-user-role="${u.user_id}" data-current-role="${u.role}" aria-pressed="${u.role === "admin"}" ${u.role === "admin" && self ? `disabled title="${en ? "You cannot remove your own admin role" : "لا يمكنك إلغاء صلاحيتك بنفسك"}"` : ""}>${u.role === "admin" ? "ON · " + (en ? "Admin" : "مسؤول") : "OFF · " + (en ? "Student" : "طالب")}</button><button type="button" class="delete-user-btn" data-delete-user="${u.user_id}" ${self || u.role === "admin" ? `disabled title="${self ? (en ? "You cannot delete your current account" : "لا يمكنك حذف الحساب الذي تستخدمه") : en ? "Remove admin role before deleting this account" : "ألغِ صلاحية الأدمن أولًا قبل حذف الحساب"}"` : ""} aria-label="${en ? "Delete account" : "حذف الحساب"}" title="${en ? "Delete account" : "حذف الحساب"}"><span aria-hidden="true">&#128465;</span></button></div></div>`;
      })
      .join("");
  const renderGroup = (title, rows, kind = "semester", groupKey = "") => {
    const bodyId = `users-group-${kind}-${String(groupKey || "all").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    return `<section class="user-group user-group-${kind}"><button type="button" class="user-group-toggle" data-toggle-user-group aria-expanded="false" aria-controls="${bodyId}"><span class="user-group-title">${title}</span><span class="user-group-meta"><span class="user-group-count">${rows.length}</span><span class="user-group-chevron" aria-hidden="true">⌄</span></span></button><div class="user-group-body" id="${bodyId}" hidden>${renderRows(rows) || `<p class="user-group-empty">${en ? "No accounts in this group." : "لا يوجد طلاب في هذه المجموعة حاليًا."}</p>`}</div></section>`;
  };
  const semesterGroups = (state.semesters || [])
    .slice()
    .sort((a, b) => Number(a.semester_number) - Number(b.semester_number))
    .map((sem) =>
      renderGroup(
        esc(sem.name || (en ? "Semester " : "السمستر ") + sem.semester_number),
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
        say("usersMessage", e.message || "تعذر الاتصال بخدمة حذف الحساب.", true);
        return;
      }
      btn.disabled = false;
      if (result.error) {
        let message = result.error.message || "تعذر حذف الحساب.";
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
      await loadAdminUsers();
    }),
  );
}

export async function loadAdminUsers() {
  const root = $("adminUsersList");
  if (!root) return;
  root.innerHTML = '<p class="muted">جارٍ تحميل المستخدمين...</p>';
  const [
    { data, error },
    {
      data: { user },
    },
  ] = await Promise.all([db.rpc("admin_list_users"), db.auth.getUser()]);
  if (error) {
    root.innerHTML = `<p class="form-note">${esc(error.message)}</p>`;
    return;
  }
  state.currentAdminUserId = user?.id || null;
  state.cachedAdminUsers = data || [];
  renderAdminUsers();
}

export async function setupInvitationAdmin() {
  if (!$("generateInvitationCodes")) return;
  $("generateInvitationCodes").addEventListener("click", async () => {
    const count = Number($("invitationCodeCount").value);
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      say("invitationAdminMessage", "اكتب عددًا صحيحًا من 1 إلى 1000.", true);
      return;
    }
    $("generateInvitationCodes").disabled = true;
    const { data, error } = await db.rpc("admin_generate_invitation_codes", { p_count: count });
    $("generateInvitationCodes").disabled = false;
    if (error) {
      say("invitationAdminMessage", error.message, true);
      return;
    }
    say("invitationAdminMessage", `تم إنشاء ${(data || []).length} كود بنجاح.`);
    $("invitationCodesWrap").hidden = false;
    $("toggleInvitationCodes").textContent = "إخفاء الأكواد ▴";
    $("toggleInvitationCodes").setAttribute("aria-expanded", "true");
    await loadInvitationCodes();
  });
  $("toggleInvitationCodes").addEventListener("click", async () => {
    const wrap = $("invitationCodesWrap");
    wrap.hidden = !wrap.hidden;
    $("toggleInvitationCodes").textContent = wrap.hidden ? "إظهار الأكواد ▾" : "إخفاء الأكواد ▴";
    $("toggleInvitationCodes").setAttribute("aria-expanded", String(!wrap.hidden));
    if (!wrap.hidden) await loadInvitationCodes();
  });
  $("refreshInvitationCodes").addEventListener("click", loadInvitationCodes);
  $("deleteUnusedInvitationCodes")?.addEventListener("click", async () => {
    const button = $("deleteUnusedInvitationCodes");
    if (
      !confirm(
        "سيتم حذف جميع أكواد الدعوة التي لم يستخدمها أي طالب فقط. الأكواد المستخدمة وحسابات الطلاب لن تتأثر. هل تريد المتابعة؟",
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
    say("invitationAdminMessage", `تم حذف ${deleted} كود غير مستخدم. الأكواد المستخدمة لم يتم المساس بها.`);
    await loadInvitationCodes();
  });
}
