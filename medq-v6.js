(() => {
  'use strict';
  const db = window.medqSupabase;
  if (!db) return;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let subjects = [], lectures = [], semesters = [], examId = null, examQuestions = [], examAnswers = {}, timerId = null, initializedForUser = null, currentUserIsAdmin = false, activeAdminSemesterId = null, studentSemesterId = null;
  const say = (id, text, bad=false) => { const n=$(id); if(n){n.textContent=text;n.style.color=bad?'#b42318':'';} };
  const isSubjectWidePastLecture = (lecture) => String(lecture?.title || '').startsWith('Previous Years — Subject-wide');
  const optionLabel = (i, value) => `${'ABCD'[i]}. ${value}`;
  // Accept an answer key stored either as a letter ('A'-'D') or as a numeric index (0-3).
  const keyLetter = (v) => { if (v === null || v === undefined || v === '') return ''; const s = String(v).trim().toUpperCase(); if (/^[ABCD]$/.test(s)) return s; const n = Number(s); return Number.isInteger(n) && n >= 0 && n <= 3 ? 'ABCD'[n] : ''; };
  const isStaleProcessingJob = (job) => {
    if (job?.processing_status !== 'processing') return false;
    const stamp = new Date(job.updated_at || job.created_at || 0).getTime();
    return Number.isFinite(stamp) && Date.now() - stamp > 15 * 60 * 1000;
  };
  function setFavoriteButtonState(button, active) {
    button.dataset.favoriteActive = active ? 'true' : 'false';
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.setAttribute('aria-label', active ? 'إزالة من المفضلة' : 'إضافة للمفضلة');
    button.title = active ? 'إزالة من المفضلة' : 'إضافة للمفضلة';
    const icon = button.querySelector('span');
    if (icon) icon.textContent = active ? '♥' : '♡';
    button.classList.toggle('is-favorite', active);
  }
  async function bindFavoriteButtons(root, afterChange = null) {
    if (!root) return;
    const buttons = [...root.querySelectorAll('[data-favorite]')];
    if (!buttons.length) return;
    const ids = [...new Set(buttons.map(b => b.dataset.favorite).filter(Boolean))];
    const { data: savedRows } = await db.from('favorites').select('question_id').in('question_id', ids);
    const saved = new Set((savedRows || []).map(x => String(x.question_id)));
    buttons.forEach(button => {
      setFavoriteButtonState(button, saved.has(String(button.dataset.favorite)));
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        const questionId = button.dataset.favorite;
        const wasFavorite = button.dataset.favoriteActive === 'true';
        button.disabled = true;
        const { data: authData } = await db.auth.getUser();
        const user = authData?.user;
        if (!user) { button.disabled = false; return; }
        const result = wasFavorite
          ? await db.from('favorites').delete().eq('student_id', user.id).eq('question_id', questionId)
          : await db.from('favorites').upsert({ student_id: user.id, question_id: questionId }, { onConflict: 'student_id,question_id' });
        button.disabled = false;
        if (result.error) { console.error('Favorite toggle failed:', result.error); return; }
        setFavoriteButtonState(button, !wasFavorite);
        if (afterChange) await afterChange(questionId, !wasFavorite);
      });
    });
  }
  function renderQuestionTree(rows, cardRenderer, allowWrongDeletion = false) {
    const subjectsMap = new Map();
    (rows || []).forEach(row => {
      const subjectKey = String(row.subject_id ?? row.subject_name ?? 'unknown');
      if (!subjectsMap.has(subjectKey)) subjectsMap.set(subjectKey, { name: row.subject_name || 'مادة غير محددة', rows: [] });
      subjectsMap.get(subjectKey).rows.push(row);
    });
    return [...subjectsMap.values()].map(subject => {
      const lecturesMap = new Map();
      subject.rows.forEach(row => {
        const lectureKey = String(row.lecture_id ?? row.lecture_title ?? 'unknown');
        if (!lecturesMap.has(lectureKey)) lecturesMap.set(lectureKey, { title: isSubjectWidePastLecture({ title: row.lecture_title }) ? 'كل أسئلة السنين السابقة للمادة' : (row.lecture_title || 'درس غير محدد'), rows: [] });
        lecturesMap.get(lectureKey).rows.push(row);
      });
      const lessonMarkup = [...lecturesMap.entries()].map(([lessonId, lesson]) =>
        `<details class="medq-tree-group medq-tree-lesson"><summary><span>${esc(lesson.title)}</span><small>${lesson.rows.length} سؤال</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-lesson="${esc(lessonId)}" title="حذف أخطاء هذا الدرس" aria-label="حذف أخطاء هذا الدرس">⌫</button>` : ''}</summary><div class="medq-tree-content">${lesson.rows.map(cardRenderer).join('')}</div></details>`
      ).join('');
      const count = subject.rows.length;
      return `<details class="medq-tree-group medq-tree-subject"><summary><span>${esc(subject.name)}</span><small>${count} سؤال</small>${allowWrongDeletion ? `<button type="button" class="tree-delete-btn" data-delete-wrong-subject="${esc(subject.rows[0].subject_id)}" title="حذف أخطاء هذه المادة" aria-label="حذف أخطاء هذه المادة">⌫</button>` : ''}</summary><div class="medq-tree-content">${lessonMarkup}</div></details>`;
    }).join('');
  }
  function renderQuestionTreeSection(title, rows, cardRenderer) {
    if (!rows?.length) return '';
    return `<section class="medq-question-section"><h2>${esc(title)}</h2>${renderQuestionTree(rows, cardRenderer)}</section>`;
  }

  async function loadCatalog() {
    const semResult=await db.from('semesters').select('id,semester_number,name,is_active').order('semester_number');
    if(semResult.error) throw semResult.error; semesters=semResult.data||[];
    if(!currentUserIsAdmin){const {data:{user}}=await db.auth.getUser();if(user){const {data:profile}=await db.from('profiles').select('semester_id').eq('id',user.id).maybeSingle();studentSemesterId=profile?.semester_id||null;}}
    const selectedSemester=currentUserIsAdmin?activeAdminSemesterId:studentSemesterId;
    let subjectQuery=db.from('subjects').select('id,name,description,semester_id').eq('is_active',true).order('name');
    if(selectedSemester) subjectQuery=subjectQuery.eq('semester_id',selectedSemester);
    const {data,error}=await subjectQuery;
    if(error) throw error;
    subjects=data||[];
    if(subjects.length){
      const {data:ls,error:le}=await db.from('lectures').select('id,subject_id,title,lecture_order').in('subject_id',subjects.map(x=>x.id)).order('lecture_order');
      if(le) throw le; lectures=ls||[];
    } else lectures=[];
    for(const [subjectId,lectureId] of [['practiceSubject','practiceLecture'],['pastSubject','pastLecture']]){
      const s=$(subjectId), l=$(lectureId); if(!s||!l) continue;
      s.innerHTML='<option value="">اختر المادة</option>'+subjects.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('');
      s.onchange=()=>fillLectureSelect(s.value,l);
    }
    renderExamLessonChoices();
    const container=$('liveSubjects');
    if(container){
      container.innerHTML=subjects.length?subjects.map(sub=>{
        const ls=lectures.filter(x=>String(x.subject_id)===String(sub.id) && !isSubjectWidePastLecture(x));
        return `<article class="subject-card"><div class="subject-top"><div class="subject-symbol">${esc(sub.name.slice(0,2).toUpperCase())}</div><span class="pill">${ls.length} Lessons</span></div><h3>${esc(sub.name)}</h3><p>${esc(sub.description||'')}</p>${currentUserIsAdmin?`<div class="admin-row-actions"><button type="button" data-edit-subject="${sub.id}">تعديل المادة</button><button type="button" data-delete-subject="${sub.id}">حذف المادة</button></div>`:''}<div class="lecture-list open">${ls.map(l=>`<div class="lecture-admin-row"><button type="button" data-open-lesson="${l.id}">${esc(l.title)} <span>›</span></button>${currentUserIsAdmin?`<button type="button" data-edit-lecture="${l.id}">تعديل</button><button type="button" data-delete-lecture="${l.id}">حذف</button>`:''}</div>`).join('')||'<p class="muted">لا توجد دروس مضافة بعد.</p>'}</div></article>`;
      }).join(''):'<div class="empty-state"><h3>لا توجد مواد متاحة حاليًا</h3><p>سيتم عرض مواد سمسترك هنا بعد أن تضيفها الإدارة.</p></div>';
      container.querySelectorAll('[data-open-lesson]').forEach(b=>b.addEventListener('click',()=>{ $('practiceSubject').value=lectures.find(x=>String(x.id)===String(b.dataset.openLesson))?.subject_id||''; fillLectureSelect($('practiceSubject').value,$('practiceLecture')); $('practiceLecture').value=b.dataset.openLesson; if($('redoLesson'))$('redoLesson').disabled=false; showPage('practice'); loadQuestions('practice',b.dataset.openLesson,'practiceQuestions'); }));
      container.querySelectorAll('[data-edit-subject]').forEach(b=>b.addEventListener('click',async()=>{const item=subjects.find(x=>String(x.id)===b.dataset.editSubject);const name=prompt('اسم المادة:',item?.name||'');if(name===null)return;const description=prompt('وصف المادة:',item?.description||'');if(description===null)return;const {error}=await db.from('subjects').update({name:name.trim(),description:description.trim()}).eq('id',b.dataset.editSubject);if(error){alert(error.message);return;}await loadCatalog();fillAdminSubjectSelects();}));
      container.querySelectorAll('[data-delete-subject]').forEach(b=>b.addEventListener('click',async()=>{const id=b.dataset.deleteSubject;const child=lectures.filter(x=>String(x.subject_id)===String(id));if(child.length){alert('لا يمكن حذف المادة الآن: احذف دروسها وأسئلتها أولًا حتى لا نفقد محتوى مرتبطًا بها.');return;}if(!confirm('تأكيد حذف المادة؟ لا يمكن التراجع عن هذا الإجراء.'))return;const {error}=await db.from('subjects').delete().eq('id',id);if(error){alert(error.message);return;}await loadCatalog();fillAdminSubjectSelects();}));
      container.querySelectorAll('[data-edit-lecture]').forEach(b=>b.addEventListener('click',async()=>{const item=lectures.find(x=>String(x.id)===b.dataset.editLecture);const title=prompt('اسم الدرس:',item?.title||'');if(title===null||!title.trim())return;const {error}=await db.from('lectures').update({title:title.trim()}).eq('id',b.dataset.editLecture);if(error){alert(error.message);return;}await loadCatalog();fillAdminSubjectSelects();}));
      container.querySelectorAll('[data-delete-lecture]').forEach(b=>b.addEventListener('click',async()=>{const id=b.dataset.deleteLecture;const {count,error:countError}=await db.from('questions').select('id',{count:'exact',head:true}).eq('lecture_id',id);if(countError){alert(countError.message);return;}if(count){alert(`هذا الدرس مرتبط بـ ${count} سؤال. احذف الأسئلة أولًا من إدارة الأسئلة لتجنب حذفها تلقائيًا.`);return;}if(!confirm('تأكيد حذف الدرس؟'))return;const {error}=await db.from('lectures').delete().eq('id',id);if(error){alert(error.message);return;}await loadCatalog();fillAdminSubjectSelects();}));
    }
  }
  function fillLectureSelect(subjectId,node){
    let rows=lectures.filter(x=>String(x.subject_id)===String(subjectId));
    if(node?.id==='pastLecture') rows=rows.filter(isSubjectWidePastLecture);
    else rows=rows.filter(x=>!isSubjectWidePastLecture(x));
    node.innerHTML='<option value="">اختر الدرس</option>'+rows.map(x=>`<option value="${x.id}">${esc(isSubjectWidePastLecture(x)?'كل أسئلة السنوات السابقة للمادة':x.title)}</option>`).join('');
  }
  function renderExamLessonChoices(){
    const root=$('examLessonChoices'); if(!root)return;
    root.innerHTML=subjects.length?subjects.map(sub=>{
      const ls=lectures.filter(x=>String(x.subject_id)===String(sub.id));
      return `<div class="exam-subject-group"><h3>${esc(sub.name)}</h3>${ls.map(l=>`<label class="exam-lesson-option"><input type="checkbox" value="${l.id}" class="exam-lesson-check"> ${esc(isSubjectWidePastLecture(l)?'كل أسئلة السنوات السابقة للمادة':l.title)}</label>`).join('')||'<small>لا توجد دروس.</small>'}</div>`;
    }).join(''):'<p class="muted">لا توجد مواد أو دروس في سمسترك حتى الآن.</p>';
  }
  async function loadSmartReview(){const root=$('practiceQuestions');root.innerHTML='<p class="muted">جارٍ تحميل الأسئلة المستحقة للمراجعة...</p>';const {data,error}=await db.rpc('get_due_review_questions',{p_limit:40});if(error){root.textContent=error.message;return;}if(!data?.length){root.innerHTML='<div class="empty-state"><h3>لا توجد مراجعات مستحقة الآن</h3><p>ستظهر هنا الأسئلة التي حان موعد مراجعتها.</p></div>';return;}root.innerHTML=data.map((q,i)=>questionCard(q,i,'practice')).join('');root.querySelectorAll('[data-practice-answer]').forEach(btn=>btn.addEventListener('click',()=>answerPractice(btn.dataset.question,Number(btn.dataset.option),btn.closest('.live-question-card'))));await bindFavoriteButtons(root);
    root.querySelectorAll('[data-note-toggle]').forEach(btn=>btn.addEventListener('click',()=>{const editor=btn.closest('.question-tools').querySelector('[data-note-editor]');editor.hidden=!editor.hidden;btn.setAttribute('aria-expanded',String(!editor.hidden));}));
    root.querySelectorAll('[data-report-toggle]').forEach(btn=>btn.addEventListener('click',()=>{const editor=btn.closest('.question-tools').querySelector('[data-report-editor]');editor.hidden=!editor.hidden;}));
    root.querySelectorAll('[data-save-note]').forEach(btn=>btn.addEventListener('click',async()=>{const note=btn.closest('[data-note-editor]').querySelector('textarea').value.trim();if(!note)return;const {data:{user}}=await db.auth.getUser();const {error}=await db.from('student_question_notes').upsert({student_id:user.id,question_id:btn.dataset.saveNote,note},{onConflict:'student_id,question_id'});btn.textContent=error?'تعذر الحفظ':'تم حفظ الملاحظة';}));
    root.querySelectorAll('[data-report]').forEach(btn=>btn.addEventListener('click',async()=>{const details=btn.closest('[data-report-editor]').querySelector('textarea').value.trim();if(!details)return;const {data:{user}}=await db.auth.getUser();const {error}=await db.from('question_reports').insert({student_id:user.id,question_id:btn.dataset.report,report_text:details});btn.textContent=error?'تعذر الإرسال':'تم إرسال البلاغ';}));}
  async function loadQuestions(source,lectureId,targetId){
    const root=$(targetId); if(!root)return;
    root.innerHTML='<p class="muted">جارٍ تحميل الأسئلة...</p>';
    const questionSource=currentUserIsAdmin?'admin_question_review':'student_questions';
    let questionQuery=db.from(questionSource).select(currentUserIsAdmin?'id,lecture_id,question_text,options,source_type,difficulty,review_status,created_at':'id,lecture_id,question_text,options,source_type,difficulty').eq('lecture_id',lectureId).eq('source_type',source).order('created_at');
    const {data,error}=await questionQuery;
    if(error){root.innerHTML=`<p class="error-text">${esc(error.message)}</p>`;return;}
    if(!data?.length){root.innerHTML='<div class="empty-state"><h3>لا توجد أسئلة منشورة لهذا الدرس حاليًا</h3><p>ستظهر الأسئلة بعد إضافتها واعتمادها من الإدارة.</p></div>';return;}
    root.innerHTML=data.map((q,i)=>questionCard(q,i,source)).join('');
    root.querySelectorAll('[data-practice-answer]').forEach(btn=>btn.addEventListener('click',()=>answerPractice(btn.dataset.question,Number(btn.dataset.option),btn.closest('.live-question-card'))));
    await bindFavoriteButtons(root);
    root.querySelectorAll('[data-note-toggle]').forEach(btn=>btn.addEventListener('click',()=>{const editor=btn.closest('.question-tools').querySelector('[data-note-editor]');editor.hidden=!editor.hidden;btn.setAttribute('aria-expanded',String(!editor.hidden));}));
    root.querySelectorAll('[data-report-toggle]').forEach(btn=>btn.addEventListener('click',()=>{const editor=btn.closest('.question-tools').querySelector('[data-report-editor]');editor.hidden=!editor.hidden;btn.setAttribute('aria-expanded',String(!editor.hidden));}));
    root.querySelectorAll('[data-save-note]').forEach(btn=>btn.addEventListener('click',async()=>{const note=btn.closest('[data-note-editor]').querySelector('textarea').value.trim();if(!note){btn.textContent='اكتب ملاحظة أولًا';return;}const {data:{user}}=await db.auth.getUser();const {error}=await db.from('student_question_notes').upsert({student_id:user.id,question_id:btn.dataset.saveNote,note},{onConflict:'student_id,question_id'});btn.textContent=error?'تعذر الحفظ':'تم حفظ الملاحظة';}));
    root.querySelectorAll('[data-report]').forEach(btn=>btn.addEventListener('click',async()=>{const details=btn.closest('[data-report-editor]').querySelector('textarea').value.trim();if(!details){btn.textContent='اكتب تفاصيل المشكلة';return;}const {data:{user}}=await db.auth.getUser();const {error}=await db.from('question_reports').insert({student_id:user.id,question_id:btn.dataset.report,report_text:details});btn.textContent=error?'تعذر الإرسال':'تم إرسال البلاغ';}));
    if(!currentUserIsAdmin){
      const {data:savedProgress,error:progressError}=await db.rpc('get_my_lesson_progress',{p_lecture_id:Number(lectureId),p_source_type:source});
      if(!progressError && savedProgress?.length){
        const savedMap=new Map(savedProgress.map(row=>[String(row.question_id),row]));
        root.querySelectorAll('[data-question-card]').forEach(card=>{
          const saved=savedMap.get(String(card.dataset.questionCard));if(!saved)return;
          const buttons=[...card.querySelectorAll('[data-practice-answer]')];
          buttons.forEach((b,i)=>{b.disabled=true;if(i===Number(saved.correct_option))b.classList.add('is-correct');if(i===Number(saved.selected_option)&&!saved.is_correct)b.classList.add('is-wrong');});
          const feedback=card.querySelector('.live-feedback');feedback.hidden=false;
          feedback.innerHTML=`<strong>${saved.is_correct?'تمت الإجابة بشكل صحيح سابقًا':'إجابتك السابقة كانت غير صحيحة'}</strong><p>إجابتك: ${'ABCD'[Number(saved.selected_option)]} · الإجابة الصحيحة: ${'ABCD'[Number(saved.correct_option)]}</p>${saved.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${saved.question_id}">عرض التفسير من الكتاب</button>`:''}<div class="book-reference" hidden></div><small class="saved-answer-label">تم حفظ إجابتك السابقة</small>`;
          const refBtn=feedback.querySelector('[data-reference]');
          if(refBtn)refBtn.addEventListener('click',async()=>{const box=feedback.querySelector('.book-reference');if(!box.hidden){box.hidden=true;refBtn.textContent='عرض التفسير من الكتاب';return;}if(!box.dataset.loaded){refBtn.disabled=true;const {data,error}=await db.rpc('get_question_book_reference',{p_question_id:saved.question_id});const r=Array.isArray(data)?data[0]:data;const explanation=cleanBookExplanation(r?.source_paragraph);if(!error&&!explanation){refBtn.hidden=true;box.dataset.loaded='1';refBtn.disabled=false;return;}box.textContent=error?error.message:`${r.book_title||'Book'}${r.source_page?` · Page ${r.source_page}`:''}\n\n${explanation}`;box.dataset.loaded='1';refBtn.disabled=false;}box.hidden=false;refBtn.textContent='إخفاء المرجع';});
        });
      }
    }
    if(currentUserIsAdmin){root.querySelectorAll('[data-admin-delete-question]').forEach(btn=>btn.addEventListener('click',async()=>{if(!confirm('تأكيد حذف السؤال نهائيًا؟ سيتم حذف ارتباطاته التابعة وفق إعدادات قاعدة البيانات.'))return;const {error}=await db.from('questions').delete().eq('id',btn.dataset.adminDeleteQuestion);if(error){alert(error.message);return;}btn.closest('[data-question-card]')?.remove();}));root.querySelectorAll('[data-admin-edit-question]').forEach(btn=>btn.addEventListener('click',async()=>{const card=btn.closest('[data-question-card]');const current=card?.querySelector('h3')?.textContent||'';const question_text=prompt('نص السؤال:',current);if(question_text===null||!question_text.trim())return;const options=[...card.querySelectorAll('[data-practice-answer]')].map((x,i)=>prompt(`نص الاختيار ${'ABCD'[i]}:`,x.textContent.slice(3)));if(options.some(x=>x===null))return;if(options.some(x=>!x.trim())){alert('يجب إدخال الاختيارات الأربعة.');return;}const answer=prompt('رقم الإجابة الصحيحة (A أو B أو C أو D):','A');if(answer===null)return;const correct=answer.trim().toUpperCase();if(!['A','B','C','D'].includes(correct)){alert('اكتب A أو B أو C أو D.');return;}const {error}=await db.from('questions').update({question_text:question_text.trim(),options:options.map(x=>x.trim())}).eq('id',btn.dataset.adminEditQuestion);if(error){alert(error.message);return;}const keyUpdate=await db.from('question_keys').update({correct_option:correct}).eq('question_id',btn.dataset.adminEditQuestion);if(keyUpdate.error){alert('تم تعديل نص السؤال والاختيارات، لكن تعذر تحديث الإجابة الصحيحة: '+keyUpdate.error.message);return;}card.querySelector('h3').textContent=question_text.trim();card.querySelectorAll('[data-practice-answer]').forEach((x,i)=>x.textContent=`${'ABCD'[i]}. ${options[i].trim()}`);}));}
  }
  function questionCard(q,i,source){
    const options=Array.isArray(q.options)?q.options:[];
    return `<article class="live-question-card" data-question-card="${q.id}"><div class="question-meta">${source==='practice'?'LESSON PRACTICE':'PREVIOUS YEARS'} · ${i+1}${currentUserIsAdmin&&q.review_status?` · ${esc(q.review_status)}`:''}</div><h3>${esc(q.question_text)}</h3><div class="live-options">${options.map((o,j)=>`<button type="button" data-practice-answer data-question="${q.id}" data-option="${j}">${esc(optionLabel(j,o))}</button>`).join('')}</div><div class="live-feedback" hidden></div>${currentUserIsAdmin?`<div class="admin-row-actions"><button type="button" data-admin-edit-question="${q.id}">تعديل السؤال</button><button type="button" data-admin-delete-question="${q.id}">حذف السؤال</button></div>`:''}<div class="question-tools"><button type="button" class="tool-icon favorite-toggle" data-favorite="${q.id}" aria-pressed="false" aria-label="إضافة للمفضلة" title="إضافة للمفضلة"><span>♡</span></button><button type="button" class="tool-icon" data-note-toggle="${q.id}" aria-expanded="false" aria-label="إضافة ملاحظة" title="إضافة ملاحظة"><span>✎</span></button><button type="button" class="tool-icon" data-report-toggle="${q.id}" aria-expanded="false" aria-label="الإبلاغ عن مشكلة" title="الإبلاغ عن مشكلة"><span>⚑</span></button><div class="tool-editor note-editor" data-note-editor hidden><textarea rows="2" placeholder="اكتب ملاحظتك على السؤال..."></textarea><button type="button" class="outline-btn" data-save-note="${q.id}">حفظ الملاحظة</button></div><div class="tool-editor report-editor" data-report-editor hidden><textarea rows="2" placeholder="اشرح المشكلة في السؤال..."></textarea><button type="button" class="outline-btn" data-report="${q.id}">إرسال البلاغ</button></div></div></article>`;
  }
  async function answerPractice(questionId,selected,card){
    const buttons=[...card.querySelectorAll('[data-practice-answer]')]; buttons.forEach(b=>b.disabled=true);
    const {data,error}=await db.rpc('submit_question_answer',{p_question_id:questionId,p_selected_option:selected});
    const feedback=card.querySelector('.live-feedback'); feedback.hidden=false;
    if(error){feedback.textContent=error.message;buttons.forEach(b=>b.disabled=false);return;}
    const result=Array.isArray(data)?data[0]:data;
    buttons.forEach((b,i)=>{if(i===result.correct_option)b.classList.add('is-correct');if(i===selected&&!result.is_correct)b.classList.add('is-wrong');});
    feedback.innerHTML=`<strong>${result.is_correct?'Correct answer':'Incorrect answer'}</strong><p>Correct answer: ${'ABCD'[result.correct_option]}. ${esc(buttons[result.correct_option]?.textContent.slice(3)||'')}</p>${result.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${questionId}">عرض التفسير من الكتاب · View Book Reference</button>`:''}<div class="book-reference" hidden></div>`;
    const refBtn=feedback.querySelector('[data-reference]');
    if(refBtn)refBtn.addEventListener('click',async()=>{
      const box=feedback.querySelector('.book-reference');
      if(!box.hidden){box.hidden=true;refBtn.textContent='عرض التفسير من الكتاب · View Book Reference';return;}
      if(!box.dataset.loaded){refBtn.disabled=true;refBtn.textContent='جارٍ تحميل التفسير...';const {data,error}=await db.rpc('get_question_book_reference',{p_question_id:questionId});refBtn.disabled=false;const r=Array.isArray(data)?data[0]:data;const explanation=cleanBookExplanation(r?.source_paragraph);if(!error&&!explanation){refBtn.hidden=true;box.dataset.loaded='1';return;}box.textContent=error?error.message:`${r.book_title||'Book reference'}${r.source_page?` · Page ${r.source_page}`:''}\n\n${explanation}`;box.dataset.loaded='1';}
      box.hidden=false;refBtn.textContent='إخفاء التفسير';
    });
    await Promise.all([loadStats(),loadMistakes()]);
  }
  function showPage(name){if((name==='admin'||name==='users')&&!currentUserIsAdmin){alert('ليس لديك صلاحية الوصول إلى هذه الصفحة.');return;}document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));$('page-'+name)?.classList.add('active');document.querySelectorAll('.nav-link').forEach(b=>b.classList.toggle('active',b.dataset.page===name));if(window.MedQCloseMobileSidebar)window.MedQCloseMobileSidebar();else{$('sidebar')?.classList.remove('open');document.body.classList.remove('mobile-sidebar-open');}}
  async function startExam(){
    const ids=[...document.querySelectorAll('.exam-lesson-check:checked')].map(x=>x.value);
    if(!ids.length){say('examBuilderMessage','اختر درسًا واحدًا على الأقل.',true);return;}
    const src=$('examSource').value, sources=src==='both'?['practice','previous_year']:[src];
    const count=Number($('examCount').value),time=$('examTime').value?Number($('examTime').value):null;
    if(!Number.isInteger(count)||count<1){say('examBuilderMessage','اكتب عددًا صحيحًا أكبر من صفر.',true);return;}
    const {data:available,error:countError}=await db.rpc('count_available_exam_questions',{p_lecture_ids:ids,p_source_types:sources,p_difficulty:$('examDifficulty').value||null});
    if(countError){say('examBuilderMessage',countError.message,true);return;}
    if(count>Number(available||0)){say('examBuilderMessage',`العدد المطلوب أكبر من المتاح. عدد الأسئلة المتاحة هو ${available||0}.`,true);return;}
    say('examBuilderMessage','جارٍ تجهيز الامتحان...'); $('startCustomExam').disabled=true;
    const {data,error}=await db.rpc('create_custom_exam',{p_lecture_ids:ids,p_source_types:sources,p_question_count:count,p_distribution:$('examDistribution').value,p_difficulty:$('examDifficulty').value||null,p_time_limit_minutes:time});
    $('startCustomExam').disabled=false;
    if(error){say('examBuilderMessage',error.message,true);return;}
    examId=data; const q=await db.rpc('get_custom_exam_questions',{p_exam_id:examId});
    if(q.error){say('examBuilderMessage',q.error.message,true);return;}
    examQuestions=q.data||[];examAnswers={};
    $('examRunner').hidden=false;$('examResult').innerHTML='';$('examQuestions').innerHTML=examQuestions.map((item,i)=>`<article class="live-question-card" data-exam-q="${item.question_id}"><div class="question-meta">QUESTION ${i+1} / ${examQuestions.length}</div><h3>${esc(item.question_text)}</h3><div class="live-options">${item.options.map((o,j)=>`<button type="button" data-exam-answer="${item.question_id}" data-option="${j}">${esc(optionLabel(j,o))}</button>`).join('')}</div><small class="muted answer-state">لم تتم الإجابة بعد</small><button type="button" class="reference-toggle" data-mark-review="${item.question_id}">⚑ وضع علامة للمراجعة</button></article>`).join('');
    $('examProgress').textContent=`0 / ${examQuestions.length}`;$('submitCustomExam').hidden=false;
    $('examQuestions').querySelectorAll('[data-exam-answer]').forEach(b=>b.addEventListener('click',()=>{const id=b.dataset.examAnswer;examAnswers[id]=Number(b.dataset.option);const card=b.closest('.live-question-card');card.querySelectorAll('[data-exam-answer]').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',x===b?'true':'false');});card.querySelector('.answer-state').textContent='تم تحديد إجابة';$('examProgress').textContent=`${Object.keys(examAnswers).length} / ${examQuestions.length}`;}));
    $('examQuestions').querySelectorAll('[data-mark-review]').forEach(b=>b.addEventListener('click',()=>{b.classList.toggle('marked-review');b.textContent=b.classList.contains('marked-review')?'⚑ تم وضع علامة للمراجعة':'⚑ وضع علامة للمراجعة';}));
    if(time)startTimer(time*60);else $('examRunnerSub').textContent='بدون مؤقت · لن تظهر الإجابات أو التفسيرات قبل التسليم.';
    $('examRunner').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function startTimer(seconds){clearInterval(timerId);let left=seconds;const sub=$('examRunnerSub');const tick=()=>{const m=Math.floor(left/60),s=left%60;sub.textContent=`الوقت المتبقي: ${m}:${String(s).padStart(2,'0')} · لن تظهر الإجابات قبل التسليم.`;if(left<=0){clearInterval(timerId);submitExam(true);return;}left--;};tick();timerId=setInterval(tick,1000);}
  async function submitExam(auto=false){
    $('submitCustomExam').disabled=true;clearInterval(timerId);
    const answers=Object.entries(examAnswers).map(([question_id,selected_option])=>({question_id,selected_option}));
    const {data,error}=await db.rpc('submit_custom_exam',{p_exam_id:examId,p_answers:answers});
    if(error){say('examResult',error.message,true);$('submitCustomExam').disabled=false;return;}
    const r=Array.isArray(data)?data[0]:data;
    $('examResult').innerHTML=`<div class="exam-result-summary"><strong>${r.accuracy}%</strong><p>النتيجة: ${r.correct_answers} إجابة صحيحة من ${r.total_questions} · ${r.incorrect_answers} إجابة خاطئة</p>${auto?'<p>انتهى الوقت وتم تسليم الامتحان.</p>':''}</div><h3>مراجعة إجابات الامتحان</h3>`;
    const review=await db.rpc('get_custom_exam_review',{p_exam_id:examId});
    if(review.error){$('examResult').innerHTML+=`<p>${esc(review.error.message)}</p>`;return;}
    $('examResult').innerHTML+=review.data.map((q,i)=>`<article class="live-question-card"><div class="question-meta">QUESTION ${i+1} · ${q.is_correct?'CORRECT':'INCORRECT'}</div><h3>${esc(q.question_text)}</h3><div class="exam-review-options">${(q.options||[]).map((option,j)=>`<div class="exam-review-option ${j===Number(q.correct_option)?'is-correct-review':''} ${q.selected_option!==null&&j===Number(q.selected_option)&&!q.is_correct?'is-wrong-review':''}"><span>${esc(optionLabel(j,option))}</span><strong>${j===Number(q.correct_option)?'✓':q.selected_option!==null&&j===Number(q.selected_option)?'✕':''}</strong></div>`).join('')}</div>${q.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب · View Book Reference</button>`:''}<div class="book-reference" hidden></div></article>`).join('');
    $('examResult').querySelectorAll('[data-reference]').forEach(btn=>btn.addEventListener('click',async()=>{const box=btn.nextElementSibling;if(!box.hidden){box.hidden=true;btn.textContent='عرض التفسير من الكتاب · View Book Reference';return;}if(!box.dataset.loaded){btn.disabled=true;const {data,error}=await db.rpc('get_question_book_reference',{p_question_id:btn.dataset.reference});btn.disabled=false;const x=Array.isArray(data)?data[0]:data;const explanation=cleanBookExplanation(x?.source_paragraph);if(!error&&!explanation){btn.hidden=true;box.dataset.loaded='1';return;}box.textContent=error?error.message:`${x.book_title||'Book reference'}${x.source_page?` · Page ${x.source_page}`:''}\n\n${explanation}`;box.dataset.loaded='1';}box.hidden=false;btn.textContent='إخفاء المرجع';}));
    $('submitCustomExam').hidden=true;$('examRunnerSub').textContent='تم تسليم الامتحان. يمكنك مراجعة إجاباتك أدناه.';
    await Promise.all([loadStats(),loadMistakes(),loadExamHistory()]);
  }

  async function loadExamHistory(){
    const root=$('examHistoryList');if(!root)return;
    root.innerHTML='<p class="muted">جارٍ تحميل سجل الاختبارات...</p>';
    const {data,error}=await db.rpc('get_my_custom_exam_history');
    if(error){root.innerHTML=`<p class="form-note">${esc(error.message)}</p>`;return;}
    const rows=data||[];
    if(!rows.length){root.innerHTML='<div class="empty-state"><p>لم تسلّم أي اختبارات حتى الآن.</p></div>';return;}
    root.innerHTML=rows.map((exam,i)=>`<article class="exam-history-row" data-history-exam="${exam.exam_id}"><div class="exam-history-info"><strong>اختبار ${i+1}</strong><small>${esc(exam.lesson_names||'دروس متعددة')}</small><small>${exam.submitted_at?new Date(exam.submitted_at).toLocaleString('ar-EG'):''}</small><b class="exam-history-score">${Number(exam.total_questions)?Math.round(Number(exam.score||0)*100/Number(exam.total_questions)):0}% · ${exam.score||0}/${exam.total_questions||0}</b></div><div class="exam-history-actions"><button type="button" class="history-view-btn" data-view-exam="${exam.exam_id}" title="عرض نتيجة الاختبار" aria-label="عرض نتيجة الاختبار">◉</button><button type="button" class="history-delete-btn" data-delete-exam="${exam.exam_id}" title="حذف الاختبار من السجل" aria-label="حذف الاختبار">⌫</button></div></article>`).join('');
    root.querySelectorAll('[data-view-exam]').forEach(btn=>btn.addEventListener('click',async()=>{
      const id=btn.dataset.viewExam;const panel=$('examHistoryReview');panel.hidden=false;panel.innerHTML='<p class="muted">جارٍ تحميل نتيجة الاختبار...</p>';
      const {data,error}=await db.rpc('get_custom_exam_review',{p_exam_id:id});
      if(error){panel.innerHTML=`<p class="form-note">${esc(error.message)}</p>`;return;}
      const exam=rows.find(x=>String(x.exam_id)===String(id));
      panel.innerHTML=`<div class="panel-heading"><h3>نتيجة ${esc(btn.closest('.exam-history-row').querySelector('.exam-history-info strong').textContent)}</h3><button type="button" class="text-button" id="closeExamHistoryReview">إغلاق</button></div>${(data||[]).map((q,j)=>`<article class="live-question-card"><div class="question-meta">QUESTION ${j+1} · ${q.is_correct?'CORRECT':'INCORRECT'}</div><h3>${esc(q.question_text)}</h3><div class="exam-review-options">${(q.options||[]).map((option,k)=>`<div class="exam-review-option ${k===Number(q.correct_option)?'is-correct-review':''} ${q.selected_option!==null&&k===Number(q.selected_option)&&!q.is_correct?'is-wrong-review':''}"><span>${esc(optionLabel(k,option))}</span><strong>${k===Number(q.correct_option)?'✓':q.selected_option!==null&&k===Number(q.selected_option)?'✕':''}</strong></div>`).join('')}</div>${q.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button>`:''}<div class="book-reference" hidden></div></article>`).join('')}`;
      $('closeExamHistoryReview')?.addEventListener('click',()=>{panel.hidden=true;panel.innerHTML='';});
      await bindBookReferences(panel);
      panel.scrollIntoView({behavior:'smooth',block:'start'});
    }));
    root.querySelectorAll('[data-delete-exam]').forEach(btn=>btn.addEventListener('click',async()=>{
      if(!confirm('هل تريد حذف هذا الاختبار ونتيجته من سجل الاختبارات؟ ستظل محاولاته ضمن إحصائيات التعلم وقائمة الإجابات الخاطئة.'))return;
      btn.disabled=true;const {error}=await db.rpc('delete_my_custom_exam',{p_exam_id:btn.dataset.deleteExam});
      if(error){btn.disabled=false;alert('تعذر حذف الاختبار: '+error.message);return;}
      if(!$('examHistoryReview').hidden){$('examHistoryReview').hidden=true;$('examHistoryReview').innerHTML='';}
      await loadExamHistory();
    }));
  }

  async function isAdmin(){const {data}=await db.from('user_roles').select('role');return (data||[]).some(x=>x.role==='admin');}
  function fillAdminSubjectSelects(){
    const semesterOptions='<option value="">اختر السمستر</option>'+semesters.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('');
    ['adminSemester','adminStudentSemester','bookSemester'].forEach(id=>{if($(id)){const old=$(id).value;$(id).innerHTML=semesterOptions;if(old&&semesters.some(x=>x.id===old))$(id).value=old;else if(semesters.length)$(id).value=semesters[0].id;}});
    const adminSubjects=subjects;const opts='<option value="">اختر المادة</option>'+adminSubjects.map(x=>`<option value="${x.id}">${esc(x.name)} · S${x.semester_id||''}</option>`).join('');
    if($('adminSubjectSelect'))$('adminSubjectSelect').innerHTML=opts;if(activeAdminSemesterId&&$('adminSemester'))$('adminSemester').value=activeAdminSemesterId;fillBookSubjects();if($('bookSemester'))$('bookSemester').onchange=fillBookSubjects;if($('adminSemester'))$('adminSemester').onchange=async()=>{const chosen=$('adminSemester').value;if(!chosen)return;activeAdminSemesterId=chosen;localStorage.setItem('medq-admin-active-semester',chosen);if($('adminGlobalSemester'))$('adminGlobalSemester').value=chosen;await loadCatalog();fillAdminSubjectSelects();};if($('manualQuestionLesson'))$('manualQuestionLesson').innerHTML='<option value="">اختر الدرس</option>'+lectures.map(l=>`<option value="${l.id}">${esc(subjects.find(x=>String(x.id)===String(l.subject_id))?.name||'')} · ${esc(l.title)}</option>`).join('');
    if($('bookSubject'))$('bookSubject').onchange=()=>fillAdminLessonSelect($('bookSubject').value);
    const updateUploadSourceUI=()=>{const previous=$('bookSource')?.value==='previous_year';if($('bookLessonWrap'))$('bookLessonWrap').hidden=previous;if($('bookScope')){if(previous){$('bookScope').value='whole_book';$('bookScope').disabled=true;}else $('bookScope').disabled=false;}if(previous&&$('bookLesson'))$('bookLesson').value='';};
    if($('bookSource'))$('bookSource').onchange=updateUploadSourceUI;updateUploadSourceUI();
  }
  function fillBookSubjects(){const sem=$('bookSemester')?.value||'';const list=subjects.filter(x=>x.semester_id===sem);if($('bookSubject'))$('bookSubject').innerHTML='<option value="">اختر المادة</option>'+list.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('');fillAdminLessonSelect($('bookSubject')?.value);}
  function fillAdminLessonSelect(subjectId){const node=$('bookLesson');if(!node)return;node.innerHTML='<option value="">اختر الدرس</option>'+lectures.filter(x=>String(x.subject_id)===String(subjectId)).map(x=>`<option value="${x.id}">${esc(x.title)}</option>`).join('');}
  async function loadUploadedBooks(){
    const root=$('uploadedBooksList'); if(!root)return; root.innerHTML='<p class="muted">جارٍ تحميل الملفات...</p>';
    const {data:books,error}=await db.from('books').select('id,title,original_filename,storage_path,created_at,semester_id,subject_id').order('created_at',{ascending:false}).limit(1000);
    if(error){root.textContent='تعذر تحميل الملفات: '+error.message;return;}
    if(!books?.length){root.innerHTML='<p class="muted">لا توجد ملفات مرفوعة حتى الآن.</p>';return;}
    const {data:subjectRows}=await db.from('subjects').select('id,name').in('id',[...new Set(books.map(b=>b.subject_id).filter(Boolean))]);
    const {data:jobs, error:jobsError}=await db.from('book_upload_jobs').select('id,book_id,processing_status,processing_notes,created_at,updated_at').in('book_id',books.map(b=>b.id)).order('created_at',{ascending:false});
    if(jobsError){root.textContent='تعذر تحميل سجل المعالجة: '+jobsError.message;return;}
    const rows=[];
    for(const book of books){
      const related=(jobs||[]).filter(j=>String(j.book_id)===String(book.id));
      let importedCount=0;
      for(const job of related){
        const {count,error:countError}=await db.from('questions').select('id',{count:'exact',head:true}).ilike('source_reference',`%job:${job.id}%`);
        if(!countError) importedCount+=count||0;
      }
      const subject=(subjectRows||[]).find(x=>String(x.id)===String(book.subject_id));
      const status=related.map(j=>isStaleProcessingJob(j)?'معالجة متوقفة (يمكن حذفها)':j.processing_status).join('، ')||'غير معالج';
      const hasActiveProcessing=related.some(j=>j.processing_status==='processing'&&!isStaleProcessingJob(j));
      const semester=semesters.find(x=>String(x.id)===String(book.semester_id));
      rows.push(`<article class="live-question-card"><h3>${esc(book.original_filename||book.title)}</h3><p>${esc(semester?.name||'سمستر غير محدد')} · ${esc(subject?.name||'مادة غير محددة')} · ${importedCount} سؤال مستورد · ${esc(status)}</p><small class="muted">${book.created_at?new Date(book.created_at).toLocaleString('ar-EG'):''}</small><div class="book-delete-actions"><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(book.id)}" data-delete-mode="preserve" ${hasActiveProcessing?'disabled title="المعالجة ما زالت نشطة"':''}>حذف الكتاب فقط</button><button class="outline-btn danger-btn" data-delete-uploaded-book="${esc(book.id)}" data-delete-mode="with_questions" ${hasActiveProcessing?'disabled title="المعالجة ما زالت نشطة"':''}>حذف الكتاب مع أسئلته</button></div></article>`);
    }
    root.innerHTML=rows.join('')||'<p class="muted">لا توجد ملفات مرفوعة.</p>';
    root.querySelectorAll('[data-delete-uploaded-book]').forEach(btn=>btn.addEventListener('click',async()=>{
      const bookId=btn.dataset.deleteUploadedBook;
      const book=books.find(x=>String(x.id)===String(bookId));
      const mode=btn.dataset.deleteMode||'preserve';
      if(await deleteBooks([book],mode,btn)) await refreshBookAdminViews();
    }));
  }
  async function refreshBookAdminViews(){
    const {data:remainingBooks}=await db.from('books').select('id,title').order('created_at',{ascending:false});
    if($('manualBookSelect'))$('manualBookSelect').innerHTML='<option value="">بدون كتاب مرتبط</option>'+(remainingBooks||[]).map(b=>`<option value="${b.id}">${esc(b.title)}</option>`).join('');
    await loadUploadedBooks();await loadAdminStats();
  }
  async function deleteBooks(books,mode='preserve',button=null){
    const selected=(books||[]).filter(Boolean);
    if(!selected.length){alert('لا توجد كتب لحذفها.');return false;}
    if(!['preserve','with_questions'].includes(mode)){alert('اختيار الحذف غير صحيح.');return false;}
    const ids=selected.map(b=>b.id);
    const {data:jobs,error:jobsError}=await db.from('book_upload_jobs').select('id,book_id,processing_status,created_at,updated_at').in('book_id',ids);
    if(jobsError){alert('تعذر فحص حالة معالجة الكتب: '+jobsError.message);return false;}
    const active=(jobs||[]).filter(j=>j.processing_status==='processing'&&!isStaleProcessingJob(j));
    if(active.length){alert('هناك كتاب ما زالت معالجته نشطة. انتظر انتهاءها ثم حاول الحذف مرة أخرى.');return false;}
    const names=selected.map(b=>'• '+(b.original_filename||b.title)).join('\n');
    const destructive=mode==='with_questions';
    const description=destructive
      ? 'سيتم حذف ملفات الكتب والأسئلة المرتبطة بها من بنك الأسئلة. سيؤدي ذلك إلى حذف مفاتيح الإجابات وسجلات المحاولات والمفضلة والتقدم المرتبطة بهذه الأسئلة إذا كانت مرتبطة بها بعلاقات الحذف في قاعدة البيانات. لا يمكن التراجع عن هذا الإجراء.'
      : 'سيتم حذف ملفات الكتب وسجلات الرفع فقط، مع الاحتفاظ بجميع الأسئلة المستخرجة ومفاتيح الإجابات وسجلات الطلاب ومراجع المصدر.';
    if(!confirm(`${description}\n\n${names}\n\nهل تريد المتابعة؟`))return false;
    if(destructive&&!confirm('تأكيد أخير: أنت تختار حذف الأسئلة المرتبطة بهذه الكتب أيضًا، وليس الملفات فقط. هل أنت متأكد؟'))return false;
    const originalText=button?.textContent;
    if(button){button.disabled=true;button.textContent='جارٍ الحذف...';}
    try{
      const paths=selected.map(b=>b.storage_path).filter(Boolean);
      // Call the database operation first so a database rejection does not leave
      // book metadata removed while the storage file remains.
      const rpcName=destructive?'admin_delete_books_with_questions':'admin_delete_books_preserve_questions';
      const {data:deletedCount,error}=await db.rpc(rpcName,{p_book_ids:ids});
      if(error)throw new Error(error.message);
      if(Number(deletedCount)!==selected.length)console.warn('Deleted book count differs from requested count',deletedCount,selected.length);
      for(let i=0;i<paths.length;i+=100){
        const {error:storageError}=await db.storage.from('medq-books').remove(paths.slice(i,i+100));
        if(storageError)console.error('Book metadata deleted but storage cleanup failed:',storageError.message);
      }
      return true;
    }catch(error){
      alert('تعذر إكمال الحذف: '+(error?.message||String(error))+'\nلم يتم إكمال حذف سجلات الكتب.');
      return false;
    }finally{
      if(button){button.disabled=false;button.textContent=originalText||'حذف الكتاب';}
    }
  }

  async function initAdmin(){
    const admin=await isAdmin();const nav=document.querySelector('[data-page="admin"]');const usersNav=document.querySelector('[data-page="users"]');if(nav)nav.hidden=!admin;if(usersNav)usersNav.hidden=!admin;const globalSemester=$('adminGlobalSemester');if(globalSemester)globalSemester.hidden=!admin;if(!admin){if(globalSemester){globalSemester.disabled=true;globalSemester.value='';}return;}
    const bookFileInput=$('bookUpload');if(bookFileInput){bookFileInput.setAttribute('accept','.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document');const uploadLabel=bookFileInput.closest('label');const uploadTitle=uploadLabel?.querySelector('b');const uploadHint=uploadLabel?.querySelector('small');if(uploadTitle)uploadTitle.textContent='رفع ملف أسئلة (PDF أو DOCX)';if(uploadHint)uploadHint.textContent='PDF نصي أو Word DOCX فقط، بدون صور أو ملفات ممسوحة ضوئيًا';}
    if(globalSemester){globalSemester.removeAttribute('hidden');globalSemester.style.display='inline-block';globalSemester.disabled=false;globalSemester.innerHTML=semesters.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('');const saved=localStorage.getItem('medq-admin-active-semester');activeAdminSemesterId=semesters.some(x=>x.id===saved)?saved:(semesters[0]?.id||null);globalSemester.value=activeAdminSemesterId||'';await loadCatalog();fillAdminSubjectSelects();globalSemester.addEventListener('change',async()=>{activeAdminSemesterId=globalSemester.value;localStorage.setItem('medq-admin-active-semester',activeAdminSemesterId);await loadCatalog();fillAdminSubjectSelects();});}
    fillAdminSubjectSelects();
    const {data:bookRows}=await db.from('books').select('id,title').order('created_at',{ascending:false});if($('manualBookSelect'))$('manualBookSelect').innerHTML='<option value="">بدون كتاب مرتبط</option>'+(bookRows||[]).map(b=>`<option value="${b.id}">${esc(b.title)}</option>`).join('');
    await loadUploadedBooks();$('refreshUploadedBooks')?.addEventListener('click',loadUploadedBooks);
    $('deleteAllBooks')?.addEventListener('click',async()=>{
      const button=$('deleteAllBooks');
      const {data:allBooks,error}=await db.from('books').select('id,title,original_filename,storage_path,created_at').order('created_at',{ascending:false});
      if(error){say('adminCatalogMessage',error.message,true);return;}
      if(!allBooks?.length){alert('لا توجد كتب مرفوعة لحذفها.');return;}
      const choice=prompt('اختر نوع الحذف بكتابة الرقم:\n1 - حذف كل ملفات الكتب فقط مع الاحتفاظ بالأسئلة\n2 - حذف كل الكتب والأسئلة المرتبطة بها\n\nاكتب 1 أو 2');
      if(choice!=='1'&&choice!=='2')return;
      if(await deleteBooks(allBooks,choice==='2'?'with_questions':'preserve',button)) await refreshBookAdminViews();
    });
    await setupInvitationAdmin();await loadAdminUsers();$('refreshUsers')?.addEventListener('click',loadAdminUsers);$('usersSearch')?.addEventListener('input',renderAdminUsers);
    const {data:adminUsers}=await db.rpc('admin_list_users');
    if($('adminStudentSelect'))$('adminStudentSelect').innerHTML='<option value="">اختر الطالب</option>'+(adminUsers||[]).filter(x=>x.role!=='admin').map(x=>`<option value="${x.user_id}">${esc(x.full_name||'Student')} · ${esc(semesters.find(s=>s.id===x.semester_id)?.name||'بدون سمستر')}</option>`).join('');
    $('assignStudentSemester')?.addEventListener('click',async()=>{const id=$('adminStudentSelect').value,semester_id=$('adminStudentSemester').value;if(!id){say('adminStudentMessage','اختر الطالب.',true);return;}const {error}=await db.rpc('admin_assign_student_semester',{p_user_id:id,p_semester_id:semester_id});say('adminStudentMessage',error?error.message:'تم تحديث سمستر الطالب.',!!error);if(!error){await loadAdminUsers();}});
    $('assignSubjectSemester')?.addEventListener('click',async()=>{const subjectId=$('adminSubjectSelect').value,semester_id=$('adminSemester').value;if(!subjectId){say('adminCatalogMessage','اختر المادة أولًا.',true);return;}const {error}=await db.from('subjects').update({semester_id}).eq('id',subjectId);if(error){say('adminCatalogMessage',error.message,true);return;}say('adminCatalogMessage','تم إسناد المادة للسمستر.');await loadCatalog();fillAdminSubjectSelects();});
    const createSubjectButton=$('createSubject');
    if(createSubjectButton&&!createSubjectButton.dataset.medqBound){
      createSubjectButton.dataset.medqBound='1';
      createSubjectButton.addEventListener('click',async()=>{
        if(createSubjectButton.dataset.busy==='1')return;
        const name=$('adminSubjectName').value.trim(),description=$('adminSubjectDescription').value.trim(),semester_id=$('adminSemester').value;
        if(!name){say('adminCatalogMessage','اكتب اسم المادة.',true);return;}
        createSubjectButton.dataset.busy='1';createSubjectButton.disabled=true;
        try{
          const {error}=await db.from('subjects').insert({name,description,semester_id});
          if(error){say('adminCatalogMessage',error.message,true);return;}
          say('adminCatalogMessage','تمت إضافة المادة.');$('adminSubjectName').value='';
          await loadCatalog();fillAdminSubjectSelects();
        }catch(error){say('adminCatalogMessage',error?.message||'حدث خطأ أثناء إضافة المادة.',true);}
        finally{createSubjectButton.dataset.busy='0';createSubjectButton.disabled=false;}
      });
    }
    const createLessonButton=$('createLesson');
    if(createLessonButton&&!createLessonButton.dataset.medqBound){
      createLessonButton.dataset.medqBound='1';
      createLessonButton.addEventListener('click',async()=>{
        if(createLessonButton.dataset.busy==='1')return;
        const subject_id=$('adminSubjectSelect').value,title=$('adminLessonTitle').value.trim();
        if(!subject_id||!title){say('adminCatalogMessage','اختر المادة واكتب اسم الدرس.',true);return;}
        const chosenSubject=subjects.find(x=>String(x.id)===String(subject_id));
        if(activeAdminSemesterId&&String(chosenSubject?.semester_id)!==String(activeAdminSemesterId)){say('adminCatalogMessage','اختر مادة تابعة للسمستر النشط من أعلى الموقع.',true);return;}
        const next=lectures.filter(x=>String(x.subject_id)===String(subject_id)).reduce((m,x)=>Math.max(m,x.lecture_order||0),0)+1;
        createLessonButton.dataset.busy='1';createLessonButton.disabled=true;
        try{
          const {error}=await db.from('lectures').insert({subject_id,title,lecture_order:next});
          if(error){say('adminCatalogMessage',error.message,true);return;}
          say('adminCatalogMessage','تمت إضافة الدرس.');$('adminLessonTitle').value='';
          await loadCatalog();fillAdminSubjectSelects();
        }catch(error){say('adminCatalogMessage',error?.message||'حدث خطأ أثناء إضافة الدرس.',true);}
        finally{createLessonButton.dataset.busy='0';createLessonButton.disabled=false;}
      });
    }
    const uploadBookButton=$('uploadBookButton');
    if(uploadBookButton&&!uploadBookButton.dataset.medqBound){
      uploadBookButton.dataset.medqBound='1';
      uploadBookButton.addEventListener('click',async()=>{
        if(uploadBookButton.dataset.busy==='1')return;
        const file=$('bookUpload').files[0],subjectId=$('bookSubject').value,scope=$('bookSource').value==='previous_year'?'whole_book':$('bookScope').value,lectureId=$('bookLesson').value,publicationMode=$('bookPublicationMode')?.value==='auto'?'auto':'review';
        const fileExtension=String(file?.name||'').split('.').pop().toLowerCase();
        const supportedFile=fileExtension==='pdf'||fileExtension==='docx';
        if(!file||!subjectId){say('uploadName','اختر المادة وملف PDF أو DOCX.',true);return;}
        if(!supportedFile){say('uploadName',fileExtension==='doc'?'صيغة DOC القديمة غير مدعومة مباشرة. احفظ الملف بصيغة DOCX ثم ارفعه.':'نوع الملف غير مدعوم. اختر PDF نصيًا أو DOCX.',true);return;}
        if(file.size>20*1024*1024){say('uploadName','الحد الأقصى لحجم الملف 20MB.',true);return;}
        if($('bookSource').value!=='previous_year'&&scope==='single_lesson'&&!lectureId){say('uploadName','اختر الدرس الذي يخصه الملف.',true);return;}
        const contentType=fileExtension==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        const subject=subjects.find(x=>String(x.id)===String(subjectId));const semester_id=subject?.semester_id;
        if(!semester_id){say('uploadName','المادة غير مرتبطة بسمستر.',true);return;}
        uploadBookButton.dataset.busy='1';uploadBookButton.disabled=true;
        try{
          say('uploadName',`1/3 جارٍ فحص الملف ومفتاح الإجابات محليًا دون ذكاء اصطناعي...`);
          let visualAnswerKey={};
          if(fileExtension==='pdf'&&window.MedQAnswerKeyReader){
            try{const visual=await window.MedQAnswerKeyReader.detect(file);visualAnswerKey=visual.answers||{};if(visual.message)say('uploadName',visual.message);}
            catch(readerError){console.warn('Visual answer-key reader:',readerError);say('uploadName','تعذر قراءة الدوائر بصريًا؛ ستتم محاولة قراءة مفتاح الإجابات النصي.');}
          }
          const {data:{user}}=await db.auth.getUser();
          if(!user)throw new Error('انتهت جلسة الدخول. سجّل الدخول مرة أخرى.');
          const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');const path=`${user.id}/${Date.now()}-${safe}`;
          const uploaded=await db.storage.from('medq-books').upload(path,file,{contentType,upsert:false});
          if(uploaded.error)throw uploaded.error;
          const book=await db.from('books').insert({title:file.name,original_filename:file.name,storage_path:path,uploaded_by:user.id,semester_id,subject_id:subjectId,upload_scope:scope,source_type:$('bookSource').value,target_questions_per_lesson:Number($('bookTargetCount').value)}).select('id').single();
          if(book.error){await db.storage.from('medq-books').remove([path]);throw book.error;}
          const job=await db.from('book_upload_jobs').insert({semester_id,subject_id:subjectId,lecture_id:scope==='single_lesson'?lectureId:null,book_id:book.data.id,file_path:path,uploaded_by:user.id,processing_status:'uploaded',upload_scope:scope,source_type:$('bookSource').value,target_question_count:Number($('bookTargetCount').value),import_mode:'extract',publication_mode:publicationMode}).select('id').single();
          if(job.error)throw job.error;
          say('uploadName','2/3 تم الرفع. جارٍ قراءة الملف واستخراج الأسئلة الموجودة ومطابقة مفتاح الإجابات...');
          const processed=await db.functions.invoke('process-book',{body:{job_id:job.data.id,visual_answer_key:visualAnswerKey}});
          if(processed.error)throw new Error(`فشلت المعالجة: ${processed.data?.error||processed.error.message}. راجع سجل طلب المعالجة.`);
          const result=processed.data||{};
          say('uploadName',`3/3 اكتملت المعالجة: تمت إضافة ${result.generated_count||0} سؤالًا جديدًا ${publicationMode==='auto'?'ونُشرت الأسئلة المكتملة تلقائيًا':'إلى قائمة انتظار المراجعة'}، وتم تجاوز ${result.duplicate_count||0} سؤال مكرر. ${publicationMode==='auto'?'الأسئلة التي ينقصها السؤال أو الاختيارات أو الإجابة الصحيحة لم تُنشر.':'لن تظهر الأسئلة للطلاب قبل اعتمادها.'}${result.warnings?.length?' توجد ملاحظات على بعض الأسئلة؛ راجع سجل المعالجة.':''}`);
          $('bookUpload').value='';await loadCatalog();fillAdminSubjectSelects();await loadUploadedBooks();await loadAdminStats();
        }catch(error){say('uploadName',error?.message||'حدث خطأ أثناء رفع ومعالجة الملف.',true);}
        finally{uploadBookButton.dataset.busy='0';uploadBookButton.disabled=false;}
      });
    }
    $('saveManualQuestion')?.addEventListener('click',async()=>{const lecture_id=$('manualQuestionLesson').value,question_text=$('manualQuestionText').value.trim(),options=[0,1,2,3].map(i=>$(`manualOption${i}`).value.trim()),correct_option=Number($('manualCorrect').value),explanation_excerpt=$('manualExplanation').value.trim(),source_paragraph=$('manualBookExcerpt').value.trim(),source_page=$('manualSourcePage').value?Number($('manualSourcePage').value):null;if(!lecture_id||!question_text||options.some(x=>!x)){say('manualQuestionMessage','اختر الدرس واكتب السؤال والاختيارات الأربعة.',true);return;}const {data:{user}}=await db.auth.getUser();const inserted=await db.from('questions').insert({lecture_id,question_text,options,explanation_excerpt,source_excerpt:source_paragraph||null,source_page,book_id:$('manualBookSelect').value||null,source_type:$('manualQuestionSource').value,difficulty:$('manualQuestionDifficulty').value,status:'pending',review_status:'pending',created_by:user.id}).select('id').single();if(inserted.error){say('manualQuestionMessage',inserted.error.message,true);return;}let key=await db.from('question_keys').insert({question_id:inserted.data.id,correct_option:'ABCD'[correct_option],explanation:explanation_excerpt||null});if(key.error){key=await db.from('question_keys').insert({question_id:inserted.data.id,correct_option:String(correct_option),explanation:explanation_excerpt||null});}if(key.error){await db.from('questions').delete().eq('id',inserted.data.id);say('manualQuestionMessage',key.error.message,true);return;}say('manualQuestionMessage','تم حفظ السؤال في قائمة المراجعة، ولن يظهر للطلاب قبل اعتماده.');['manualQuestionText','manualOption0','manualOption1','manualOption2','manualOption3','manualExplanation','manualBookExcerpt','manualSourcePage'].forEach(id=>$(id).value='');});
    $('loadCoverage')?.addEventListener('click',loadCoverage);
    $('loadQuestionReports')?.addEventListener('click',loadQuestionReports);
    await loadAdminStats();
    $('loadPendingQuestions')?.addEventListener('click',loadPendingQuestions);
  }
  async function loadAdminStats(){
    const requests=await Promise.all([
      db.from('user_roles').select('user_id').eq('role','student'),
      db.from('questions').select('id',{count:'exact',head:true}).eq('review_status','approved'),
      db.from('questions').select('id',{count:'exact',head:true}).eq('review_status','pending'),
      db.from('books').select('id',{count:'exact',head:true})
    ]);
    const values=[requests[0].data?.length??'—',requests[1].count??'—',requests[2].count??'—',requests[3].count??'—'];
    ['adminStudentsCount','adminQuestionsCount','adminPendingCount','adminBooksCount'].forEach((id,i)=>{if($(id))$(id).textContent=values[i];});
  }
  async function loadCoverage(){const root=$('coverageRows');root.innerHTML='<p>جارٍ التحميل...</p>';let coverageQuery=db.from('admin_question_coverage').select('*').order('subject_name').order('lecture_title');if(activeAdminSemesterId)coverageQuery=coverageQuery.eq('semester_id',activeAdminSemesterId);const {data,error}=await coverageQuery;if(error){root.textContent=error.message;return;}root.innerHTML=(data||[]).map(x=>`<div class="performance-row"><b>${esc(x.subject_name)} · ${esc(x.lecture_title)}</b><span>منشور: ${x.published_questions} · معلق: ${x.pending_questions}</span></div>`).join('')||'<p class="muted">لا توجد دروس حتى الآن.</p>';}
  async function loadQuestionReports(){const root=$('questionReports');root.innerHTML='<p>جارٍ التحميل...</p>';const {data,error}=await db.from('question_reports').select('id,question_id,report_text,status,created_at').order('created_at',{ascending:false}).limit(100);if(error){root.textContent=error.message;return;}root.innerHTML=(data||[]).map(r=>`<article class="live-question-card"><p><b>بلاغ طالب</b> · ${esc(r.status)}</p><p>${esc(r.report_text||'بدون تفاصيل إضافية')}</p><button class="outline-btn" data-report-status="resolved" data-report-id="${r.id}">تمت المراجعة</button> <button class="outline-btn" data-report-status="rejected" data-report-id="${r.id}">رفض البلاغ</button></article>`).join('')||'<p class="muted">لا توجد بلاغات.</p>';root.querySelectorAll('[data-report-id]').forEach(b=>b.addEventListener('click',async()=>{const {error}=await db.from('question_reports').update({status:b.dataset.reportStatus,reviewed_at:new Date().toISOString()}).eq('id',b.dataset.reportId);if(error){alert(error.message);return;}b.closest('article').remove();}));}
  async function loadPendingQuestions(){
    const root=$('pendingQuestions');if(!root)return;root.innerHTML='<p>جارٍ التحميل...</p>';
    const {data,error}=await db.from('admin_question_review').select('id,question_text,options,correct_option,explanation_excerpt,review_status,lecture_id,source_page,source_excerpt,source_book,source_type,difficulty,source_reference,semester_id').eq('review_status','pending').eq('semester_id',activeAdminSemesterId).limit(100);
    if(error){root.textContent=error.message;return;}if(!data?.length){root.innerHTML='<p class="muted">لا توجد أسئلة معلقة للمراجعة.</p>';return;}
    root.innerHTML=`<div class="pending-bulk-actions"><button type="button" class="primary" id="approveAllPending">الموافقة على الكل (${data.length})</button></div>`+data.map(q=>{const incompleteOptions=!Array.isArray(q.options)||q.options.length!==4||q.options.some(o=>!String(o||'').trim());return `<article class="live-question-card" data-incomplete-options="${incompleteOptions?'true':'false'}"><h3>${esc(q.question_text)}</h3><p>${(q.options||[]).map((o,i)=>`${'ABCD'[i]}. ${esc(o||'— اختيار ناقص —')}`).join('<br>')}</p><p>Correct option: ${keyLetter(q.correct_option)||'—'} · ${esc(q.difficulty||'')}</p><p>${esc(q.explanation_excerpt||'')}</p>${incompleteOptions?'<p class="warn-text">السؤال يحتوي على اختيارات ناقصة؛ استكملها قبل الاعتماد.</p>':''}${q.source_excerpt?`<div class="book-reference"><b>دليل المصدر:</b> ${esc(q.source_book||'PDF')}${q.source_page?` · Page ${q.source_page}`:''}<p>${esc(q.source_excerpt)}</p></div>`:'<p class="warn-text">لا يوجد اقتباس مصدر محفوظ؛ لا تعتمد السؤال قبل التحقق منه.</p>'}<small class="muted">${esc(q.source_type||'')} · ${esc(q.source_reference||'')}</small><div><button class="outline-btn" data-pending-edit="${q.id}">استكمال/تعديل</button> <button class="outline-btn" data-review="${q.id}" data-status="approved">اعتماد</button> <button class="outline-btn" data-review="${q.id}" data-status="rejected">رفض</button> <button class="outline-btn" data-pending-delete="${q.id}">حذف</button></div></article>`;}).join('');
    root.querySelectorAll('[data-pending-edit]').forEach(b=>b.addEventListener('click',async()=>{const card=b.closest('article');const q=data.find(x=>String(x.id)===String(b.dataset.pendingEdit));if(!q)return;const question_text=prompt('نص السؤال:',q.question_text||'');if(question_text===null||!question_text.trim())return;const options=['A','B','C','D'].map((letter,i)=>prompt(`نص الاختيار ${letter}:`,String(q.options?.[i]||'')));if(options.some(x=>x===null))return;if(options.some(x=>!x.trim())){alert('يجب استكمال الاختيارات الأربعة قبل الحفظ.');return;}const {error}=await db.from('questions').update({question_text:question_text.trim(),options:options.map(x=>x.trim())}).eq('id',b.dataset.pendingEdit);if(error){alert('تعذر حفظ التعديلات: '+error.message);return;}await loadPendingQuestions();}));
    $('approveAllPending')?.addEventListener('click',async()=>{if(!confirm('اعتماد جميع الأسئلة المعلقة في السمستر الحالي؟'))return;const {data:approvedCount,error}=await db.rpc('admin_approve_all_pending_questions',{p_semester_id:activeAdminSemesterId});if(error){alert(error.message);return;}say('adminCatalogMessage',`تم اعتماد ${approvedCount||0} سؤال مكتمل. الأسئلة التي ينقصها السؤال أو الاختيارات أو مفتاح الإجابة ظلت في قائمة المراجعة.`);await loadPendingQuestions();await loadAdminStats();});
    root.querySelectorAll('[data-review]').forEach(b=>b.addEventListener('click',async()=>{const card=b.closest('article');const {data:{user}}=await db.auth.getUser();if(b.dataset.status==='approved'){if(card?.dataset.incompleteOptions==='true'){alert('لا يمكن اعتماد السؤال قبل استكمال الاختيارات الأربعة. اضغط استكمال/تعديل أولًا.');return;}const reviewed=data.find(x=>String(x.id)===String(b.dataset.review));let correct=keyLetter(reviewed?.correct_option);if(!correct){const entered=prompt('هذا السؤال ليس له مفتاح إجابة محفوظ. اكتب الإجابة الصحيحة بعد مراجعتها (A أو B أو C أو D):');if(entered===null)return;correct=entered.trim().toUpperCase();if(!['A','B','C','D'].includes(correct)){alert('الإجابة يجب أن تكون A أو B أو C أو D.');return;}let {error:keyError}=await db.from('question_keys').upsert({question_id:b.dataset.review,correct_option:correct},{onConflict:'question_id'});if(keyError){({error:keyError}=await db.from('question_keys').upsert({question_id:b.dataset.review,correct_option:String('ABCD'.indexOf(correct))},{onConflict:'question_id'}));}if(keyError){alert('تعذر حفظ الإجابة الصحيحة: '+keyError.message);return;}}}const {error}=await db.from('questions').update({status:b.dataset.status,review_status:b.dataset.status,reviewed_by:user.id,reviewed_at:new Date().toISOString()}).eq('id',b.dataset.review);if(error){alert(error.message);return;}card?.remove();}));
    root.querySelectorAll('[data-pending-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('حذف السؤال نهائيًا؟'))return;const {error}=await db.from('questions').delete().eq('id',b.dataset.pendingDelete);if(error){alert(error.message);return;}b.closest('article').remove();}));
  }
  async function initProfile(){
    const {data:{user}}=await db.auth.getUser();if(!user)return;const {data:p}=await db.from('profiles').select('full_name,preferred_language,semester_id,avatar_path').eq('id',user.id).maybeSingle();let avatarPath=p?.avatar_path||null;if(p?.preferred_language&&window.setLanguage)window.setLanguage(p.preferred_language);
    if($('profileFullName'))$('profileFullName').value=p?.full_name||user.user_metadata?.full_name||'';
    if($('profileEmailInput'))$('profileEmailInput').value=user.email||'';
    const semesterLabel=semesters.find(x=>x.id===p?.semester_id)?.name||'غير محدد';if($('profileSemester'))$('profileSemester').value=semesterLabel;if($('studentSemesterLabel'))$('studentSemesterLabel').textContent=semesterLabel;
    const avatar=$('profileAvatarLarge');if(avatar){avatar.textContent=(p?.full_name||'S').slice(0,1).toUpperCase();if(p?.avatar_path){const {data}=await db.storage.from('medq-avatars').createSignedUrl(p.avatar_path,3600);if(data?.signedUrl){avatar.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;const top=document.querySelector('.top-actions .avatar.small');if(top)top.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;const mini=$('profileAvatar');if(mini)mini.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;}}}
    $('saveProfile')?.addEventListener('click',async()=>{const full_name=$('profileFullName').value.trim();if(!full_name){say('profileMessage','اكتب الاسم.',true);return;}const {error}=await db.from('profiles').update({full_name}).eq('id',user.id);if(error){say('profileMessage',error.message,true);return;}document.getElementById('profileName').textContent=full_name;if(!avatarPath){document.getElementById('profileAvatar').textContent=full_name[0].toUpperCase();const topAvatar=document.querySelector('.top-actions .avatar.small');if(topAvatar)topAvatar.textContent=full_name[0].toUpperCase();if(avatar)avatar.textContent=full_name[0].toUpperCase();}say('profileMessage','تم حفظ الاسم.');});
    $('changePassword')?.addEventListener('click',async()=>{const a=$('profileNewPassword').value,b=$('profileConfirmPassword').value;if(a.length<8||a!==b){say('profileMessage',a.length<8?'كلمة المرور يجب أن تكون 8 أحرف على الأقل.':'كلمتا المرور غير متطابقتين.',true);return;}const {error}=await db.auth.updateUser({password:a});say('profileMessage',error?error.message:'تم تحديث كلمة المرور.',!!error);if(!error){$('profileNewPassword').value='';$('profileConfirmPassword').value='';}});
    $('avatarUpload')?.addEventListener('change',async e=>{const file=e.target.files[0];if(!file)return;if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024){say('profileMessage','اختر صورة PNG أو JPG أو WEBP بحجم أقل من 5MB.',true);return;}const path=`${user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;const up=await db.storage.from('medq-avatars').upload(path,file,{upsert:false});if(up.error){say('profileMessage',up.error.message,true);return;}const old=avatarPath;if(old)await db.storage.from('medq-avatars').remove([old]);const {error}=await db.from('profiles').update({avatar_path:path}).eq('id',user.id);if(error){say('profileMessage',error.message,true);return;}avatarPath=path;const {data}=await db.storage.from('medq-avatars').createSignedUrl(path,3600);if(data?.signedUrl){avatar.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;const top=document.querySelector('.top-actions .avatar.small');if(top)top.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;const mini=$('profileAvatar');if(mini)mini.innerHTML=`<img src="${data.signedUrl}" alt="Profile avatar">`;}say('profileMessage','تم تحديث الصورة.');});
    $('removeAvatar')?.addEventListener('click',async()=>{if(!avatarPath){say('profileMessage','لا توجد صورة لحذفها.');return;}const {error}=await db.storage.from('medq-avatars').remove([avatarPath]);if(error){say('profileMessage',error.message,true);return;}await db.from('profiles').update({avatar_path:null}).eq('id',user.id);avatarPath=null;const initial=($('profileFullName')?.value||p?.full_name||'S')[0].toUpperCase();avatar.textContent=initial;const top=document.querySelector('.top-actions .avatar.small');if(top)top.textContent=initial;const mini=$('profileAvatar');if(mini)mini.textContent=initial;say('profileMessage','تم حذف الصورة.');});
  }


  async function loadStats(){
    const {data,error}=await db.rpc('get_my_learning_stats');if(error){console.warn('Stats:',error.message);return;}const d=data||{};
    [['dashboardAttempts',d.total_attempts||0],['dashboardAccuracy',`${d.accuracy||0}%`],['dashboardMistakes',d.incorrect_answers||0],['dashboardSubjects',subjects.length],['progressAttempts',d.total_attempts||0],['progressCorrect',d.correct_answers||0],['progressWrong',d.incorrect_answers||0],['progressAccuracy',`${d.accuracy||0}%`]].forEach(([id,val])=>{if($(id))$(id).textContent=val;});
    // The review queue is the currently active wrong-answer list, not the historical attempts count.
    // Dismissed questions remain in attempts for learning statistics, but must leave this counter.
    const {data:reviewRows,error:reviewError}=await db.rpc('get_my_wrong_questions',{p_subject_id:null});
    if(reviewError){
      console.warn('Review queue count:',reviewError.message);
    }else{
      const reviewTotal=Array.isArray(reviewRows)?reviewRows.length:0;
      if($('reviewCount'))$('reviewCount').textContent=String(reviewTotal);
      if($('dashboardMistakes'))$('dashboardMistakes').textContent=String(reviewTotal);
    }
    const rows=d.subjects||[];
    const renderRows=(rootId)=>{const root=$(rootId);if(!root)return;root.innerHTML=rows.length?rows.map(row=>`<div class="performance-row"><b>${esc(row.subject)}</b><div class="track"><i style="width:${Math.max(0,Math.min(100,Number(row.accuracy)||0))}%"></i></div><strong>${esc(row.accuracy)}%</strong></div>`).join(''):'<p class="muted">لا توجد محاولات مسجلة حتى الآن.</p>';};
    renderRows('progressSubjectRows');renderRows('dashboardSubjectProgress');
  }
  function renderWrongQuestionCard(q) {
    const options=(q.options||[]).map((option,i)=>{
      const isWrong=i===Number(q.your_answer),isCorrect=i===Number(q.correct_option);
      const cls=isWrong?'mistake-option wrong-text':isCorrect?'mistake-option correct-text':'mistake-option';
      const mark=isWrong?' ✕':isCorrect?' ✓':'';
      return `<div class="${cls}"><span>${'ABCD'[i]}. ${esc(option)}</span><strong>${mark}</strong></div>`;
    }).join('');
    const lectureTitle=isSubjectWidePastLecture({title:q.lecture_title})?'كل أسئلة السنين السابقة للمادة':(q.lecture_title||'درس غير محدد');
    return `<article class="mistake-item favorite-question-card" data-wrong-card="${q.question_id}"><div class="favorite-question-head"><div class="mistake-head"><span>${esc(q.subject_name||'مادة غير محددة')} · ${esc(lectureTitle)}</span><span class="wrong-tag">إجابة خاطئة</span></div><div class="wrong-question-actions"><button type="button" class="heart-btn" data-favorite="${q.question_id}" aria-pressed="false" aria-label="إضافة للمفضلة" title="إضافة للمفضلة"><span>♡</span></button><button type="button" class="single-delete-btn" data-delete-wrong-question="${q.question_id}" title="حذف من الإجابات الخاطئة" aria-label="حذف السؤال من الإجابات الخاطئة">⌫</button></div></div><h3 class="medical-question">${esc(q.question_text)}</h3><div class="mistake-options">${options}</div><div class="answer-review"><p>إجابتك: <b class="wrong-text">${esc(optionLabel(q.your_answer,(q.options||[])[q.your_answer]))}</b></p><p>الإجابة الصحيحة: <b class="correct-text">${esc(optionLabel(q.correct_option,(q.options||[])[q.correct_option]))}</b></p></div>${q.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button>`:''}<div class="book-reference" hidden></div></article>`;
  }
  function renderFavoriteQuestionCard(q) {
    const options=(q.options||[]).map((o,i)=>{
      let cls='favorite-option',mark='';
      if(q.selected_option!==null&&q.selected_option!==undefined){
        if(i===Number(q.selected_option)){cls+=q.is_correct?' correct':' incorrect';mark=q.is_correct?' ✓':' ✕';}
        if(!q.is_correct&&i===Number(q.correct_option)){cls+=' correct';mark=' ✓';}
      }
      return `<li class="${cls}"><span>${String.fromCharCode(65+i)}. ${esc(o)}</span><strong>${mark}</strong></li>`;
    }).join('');
    return `<article class="favorite-sample favorite-question-card"><div class="favorite-question-head"><h3 class="medical-question">${esc(q.question_text)}</h3><button type="button" class="heart-btn is-favorite" data-favorite="${q.question_id}" aria-pressed="true" aria-label="إزالة من المفضلة" title="إزالة من المفضلة"><span>♥</span></button></div><ul class="favorite-options">${options}</ul>${q.selected_option!==null&&q.selected_option!==undefined?`<small class="muted">${q.is_correct?'إجابتك السابقة صحيحة':'إجابتك السابقة غير صحيحة'}</small>`:'<small class="muted">لم يسبق لك حل هذا السؤال.</small>'}`+
      (q.explanation_excerpt?`<button type="button" class="reference-toggle" data-reference="${q.question_id}">عرض التفسير من الكتاب</button><div class="book-reference" hidden></div>`:'')+`</article>`;
  }
  function cleanBookExplanation(raw) {
    const text=String(raw||'').trim();
    if(!text)return '';
    const explicit=text.match(/(?:explanation|rationale|answer\s+explanation|التفسير|الشرح)\s*[:\-]\s*([\s\S]+)/i);
    if(explicit?.[1]?.trim())return explicit[1].trim();
    const optionMarkers=(text.match(/(?:^|\s)(?:\([a-d]\)|[a-d][).:\-])\s+/gi)||[]).length;
    if(optionMarkers>=3)return '';
    return text;
  }
  async function bindBookReferences(root) {
    root.querySelectorAll('[data-reference]').forEach(b=>b.addEventListener('click',async()=>{
      const box=b.nextElementSibling;
      if(!box.hidden){box.hidden=true;b.textContent='عرض التفسير من الكتاب';return;}
      if(!box.dataset.loaded){const {data,error}=await db.rpc('get_question_book_reference',{p_question_id:b.dataset.reference});const r=Array.isArray(data)?data[0]:data;const explanation=cleanBookExplanation(r?.source_paragraph);if(!error&&!explanation){b.hidden=true;box.dataset.loaded='1';return;}box.textContent=error?error.message:`${r.book_title||'Book'}${r.source_page?` · Page ${r.source_page}`:''}\n\n${explanation}`;box.dataset.loaded='1';}
      box.hidden=false;b.textContent='إخفاء التفسير';
    }));
  }
  async function loadMistakes(){
    const root=$('mistakeQuestions');if(!root)return;
    const {data,error}=await db.rpc('get_my_wrong_questions',{p_subject_id:null});
    if(error){root.textContent=error.message;return;}
    const rows=data||[];
    const practiceRows=rows.filter(r=>r.source_type!=='previous_year');
    const pastRows=rows.filter(r=>r.source_type==='previous_year');
    $('mistakeCount') && ($('mistakeCount').textContent=`${rows.length} سؤال`);
    root.innerHTML=(practiceRows.length ? `<section class="medq-question-section"><h2>المواد</h2>${renderQuestionTree(practiceRows,renderWrongQuestionCard,true)}</section>` : '')+(pastRows.length ? `<section class="medq-question-section"><h2>أسئلة السنين السابقة</h2>${renderQuestionTree(pastRows,renderWrongQuestionCard,true)}</section>` : '')||'<div class="empty-state"><h3>لا توجد إجابات خاطئة حتى الآن</h3><p>بعد حل الأسئلة ستظهر أخطاؤك هنا.</p></div>';
    await bindFavoriteButtons(root);
    await bindBookReferences(root);
    bindWrongAnswerDeleteButtons(root);
  }
  function bindWrongAnswerDeleteButtons(root){
    if(!root)return;
    root.querySelectorAll('[data-delete-wrong-question],[data-delete-wrong-lesson],[data-delete-wrong-subject]').forEach(btn=>btn.addEventListener('click',async e=>{
      e.preventDefault();e.stopPropagation();
      const questionId=btn.dataset.deleteWrongQuestion||null;
      const lectureId=btn.dataset.deleteWrongLesson||null;
      const subjectId=btn.dataset.deleteWrongSubject||null;
      const scope=questionId?'هذا السؤال':lectureId?'كل الإجابات الخاطئة في هذا الدرس':'كل الإجابات الخاطئة في هذه المادة';
      if(!confirm(`هل تريد حذف ${scope} من قائمة الإجابات الخاطئة؟ لن تُحذف الأسئلة أو المفضلة أو نتائج الاختبارات.`))return;
      btn.disabled=true;
      const {data,error}=await db.rpc('dismiss_my_wrong_questions',{p_subject_id:subjectId?Number(subjectId):null,p_lecture_id:lectureId?Number(lectureId):null,p_question_id:questionId?Number(questionId):null});
      if(error){btn.disabled=false;alert('تعذر الحذف: '+error.message);return;}
      await loadMistakes();
    }));
  }

  async function loadFavorites(){
    const root=$('favoritesPanel');if(!root)return;
    const {data,error}=await db.rpc('get_my_favorites_review');
    if(error){root.innerHTML=`<p class="form-note">${esc(error.message)}</p>`;return;}
    const rows=data||[];
    if(!rows.length){root.innerHTML='<div class="empty-state"><h3>لم تحفظ أسئلة بعد</h3><p>يمكنك حفظ أي سؤال للمراجعة لاحقًا.</p></div>';return;}
    const practiceRows=rows.filter(q=>q.source_type!=='previous_year');
    const pastRows=rows.filter(q=>q.source_type==='previous_year');
    root.innerHTML=renderQuestionTreeSection('المواد',practiceRows,renderFavoriteQuestionCard)+renderQuestionTreeSection('أسئلة السنين السابقة',pastRows,renderFavoriteQuestionCard);
    await bindFavoriteButtons(root,async()=>{await loadFavorites();});
  }

  async function loadInvitationCodes(){
    const root=$('invitationCodesList');if(!root)return;
    const {data,error}=await db.from('invitation_codes').select('id,code,used_at,used_by').order('created_at',{ascending:false});
    if(error){root.innerHTML=`<p class="form-note">${esc(error.message)}</p>`;return;}
    const userIds=[...new Set((data||[]).map(x=>x.used_by).filter(Boolean))];
    const {data:profiles}=userIds.length?await db.from('profiles').select('id,full_name').in('id',userIds):{data:[]};
    const names=new Map((profiles||[]).map(p=>[p.id,p.full_name]));
    root.innerHTML=(data||[]).length?(data||[]).map(x=>`<div class="invitation-code-row"><code>${esc(x.code)}</code><button type="button" class="outline-btn" data-copy-invite="${esc(x.code)}">نسخ</button>${(x.used_at||x.used_by)?'<span class="invite-used">✓ مستخدم</span>':'<span class="invite-available">متاح</span>' + '<button type="button" class="outline-btn danger-btn" data-delete-invite="' + esc(x.id) + '">حذف</button>'}<small>${(x.used_at||x.used_by)?`استخدمه: ${esc(names.get(x.used_by)||'طالب')}${x.used_at?` · ${new Date(x.used_at).toLocaleString('ar-EG')}`:''}`:'لم يُستخدم بعد'}</small></div>`).join(''):'<p class="muted">لا توجد أكواد حتى الآن.</p>';
    root.querySelectorAll('[data-copy-invite]').forEach(b=>b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(b.dataset.copyInvite);say('invitationAdminMessage','تم نسخ الكود.');}catch{say('invitationAdminMessage','تعذر النسخ تلقائيًا؛ انسخ الكود يدويًا.',true);}}));
    root.querySelectorAll('[data-delete-invite]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('هل تريد حذف كود الدعوة غير المستخدم؟'))return;b.disabled=true;const {error}=await db.rpc('admin_delete_unused_invitation_code',{p_code_id:b.dataset.deleteInvite});b.disabled=false;if(error){say('invitationAdminMessage',error.message,true);return;}say('invitationAdminMessage','تم حذف كود الدعوة غير المستخدم.');await loadInvitationCodes();}));
  }
  let cachedAdminUsers=[], currentAdminUserId=null;
  function renderAdminUsers(){
    const root=$('adminUsersList');if(!root)return;
    const en=document.documentElement.lang==='en';
    const query=String($('usersSearch')?.value||'').trim().toLowerCase();
    const filtered=cachedAdminUsers.filter(u=>!query||String(u.full_name||'').toLowerCase().includes(query)||String(u.email||'').toLowerCase().includes(query));
    const admins=filtered.filter(u=>u.role==='admin');
    const students=filtered.filter(u=>u.role!=='admin');
    const renderRows=rows=>rows.map(u=>{
      const self=u.user_id===currentAdminUserId;
      return `<div class="admin-user-row"><div class="admin-user-identity"><b>${esc(u.full_name||(en?'No name':'بدون اسم'))}</b><small>${esc(u.email||(en?'No email':'لا يوجد بريد'))}</small></div><div class="admin-user-actions"><button type="button" class="role-switch" data-user-role="${u.user_id}" data-current-role="${u.role}" aria-pressed="${u.role==='admin'}" ${u.role==='admin'&&self?`disabled title="${en?'You cannot remove your own admin role':'لا يمكنك إلغاء صلاحيتك بنفسك'}"`:''}>${u.role==='admin'?'ON · '+(en?'Admin':'مسؤول'):'OFF · '+(en?'Student':'طالب')}</button><button type="button" class="delete-user-btn" data-delete-user="${u.user_id}" ${self||u.role==='admin'?`disabled title="${self?(en?'You cannot delete your current account':'لا يمكنك حذف الحساب الذي تستخدمه'):(en?'Remove admin role before deleting this account':'ألغِ صلاحية الأدمن أولًا قبل حذف الحساب')}"`:''} aria-label="${en?'Delete account':'حذف الحساب'}" title="${en?'Delete account':'حذف الحساب'}"><span aria-hidden="true">&#128465;</span></button></div></div>`;
    }).join('');
    const renderGroup=(title,rows,kind='semester',groupKey='')=>{const bodyId=`users-group-${kind}-${String(groupKey||'all').replace(/[^a-zA-Z0-9_-]/g,'-')}`;return `<section class="user-group user-group-${kind}"><button type="button" class="user-group-toggle" data-toggle-user-group aria-expanded="false" aria-controls="${bodyId}"><span class="user-group-title">${title}</span><span class="user-group-meta"><span class="user-group-count">${rows.length}</span><span class="user-group-chevron" aria-hidden="true">⌄</span></span></button><div class="user-group-body" id="${bodyId}" hidden>${renderRows(rows)||`<p class="user-group-empty">${en?'No accounts in this group.':'لا يوجد طلاب في هذه المجموعة حاليًا.'}</p>`}</div></section>`;};
    const semesterGroups=(semesters||[]).slice().sort((a,b)=>Number(a.semester_number)-Number(b.semester_number)).map(sem=>renderGroup(esc(sem.name||((en?'Semester ':'السمستر ')+sem.semester_number)),students.filter(u=>String(u.semester_id||'')===String(sem.id)),'semester',sem.id));
    const knownSemesterIds=new Set((semesters||[]).map(s=>String(s.id)));
    const unassigned=students.filter(u=>!u.semester_id||!knownSemesterIds.has(String(u.semester_id)));
    root.innerHTML=`<div class="users-groups-wrap">${renderGroup(en?'Administrators':'المسؤولون',admins,'admins','admins')}<div class="users-semesters-heading">${en?'Students by semester':'الطلاب حسب السمستر'}</div>${semesterGroups.join('')}${unassigned.length?renderGroup(en?'No semester assigned':'بدون سمستر محدد',unassigned,'unassigned','unassigned'):''}</div>`;
    root.querySelectorAll('[data-toggle-user-group]').forEach(toggle=>toggle.addEventListener('click',()=>{const body=$(toggle.getAttribute('aria-controls'));if(!body)return;const willOpen=body.hidden;body.hidden=!willOpen;toggle.setAttribute('aria-expanded',String(willOpen));toggle.classList.toggle('is-open',willOpen);}));
    root.querySelectorAll('[data-delete-user]').forEach(btn=>btn.addEventListener('click',async()=>{
      const userId=btn.dataset.deleteUser;
      const target=cachedAdminUsers.find(u=>u.user_id===userId);
      if(!target||userId===currentAdminUserId)return;
      const displayName=target.full_name||target.email||(en?'this account':'هذا الحساب');
      const confirmText=en
        ? `Permanently delete ${displayName} (${target.email||'no email'})? Their personal learning data, attempts, favorites and lesson progress will be deleted. Questions and books they added will be preserved. This cannot be undone.`
        : `هل تريد حذف حساب ${displayName} (${target.email||'بدون بريد'}) نهائيًا؟ سيتم حذف بياناته الدراسية ومحاولاته ومفضلاته وتقدمه. ستظل الأسئلة والكتب التي أضافها محفوظة. لا يمكن التراجع عن الحذف.`;
      if(!confirm(confirmText))return;
      btn.disabled=true;
      let result;
      try{result=await db.functions.invoke('clever-handler',{body:{user_id:userId}});}
      catch(e){btn.disabled=false;say('usersMessage',e.message||'تعذر الاتصال بخدمة حذف الحساب.',true);return;}
      btn.disabled=false;
      if(result.error){let message=result.error.message||'تعذر حذف الحساب.';try{const body=await result.error.context?.json();if(body?.error)message=body.error;}catch{}say('usersMessage',message,true);return;}
      if(result.data?.error){say('usersMessage',result.data.error,true);return;}
      say('usersMessage',en?'Account deleted successfully.':'تم حذف الحساب بنجاح.');
      await loadAdminUsers();
    }));
    root.querySelectorAll('[data-user-role]').forEach(btn=>btn.addEventListener('click',async()=>{
      const userId=btn.dataset.userRole,makeAdmin=btn.dataset.currentRole!=='admin';
      const promptText=makeAdmin?(en?'Promote this account to administrator?':'هل تريد ترقية هذا الحساب إلى مسؤول؟'):(en?'Remove administrator access from this account?':'هل تريد إلغاء صلاحية المسؤول لهذا الحساب؟');
      if(!confirm(promptText))return;
      btn.disabled=true;
      const {error}=await db.rpc('admin_set_user_admin',{p_user_id:userId,p_make_admin:makeAdmin});
      btn.disabled=false;
      if(error){say('usersMessage',error.message,true);return;}
      say('usersMessage',makeAdmin?(en?'Account promoted to administrator.':'تمت ترقية الحساب إلى مسؤول.'):(en?'Administrator access removed.':'تم إلغاء صلاحية المسؤول لهذا الحساب.'));
      await loadAdminUsers();
    }));
  }
  async function loadAdminUsers(){
    const root=$('adminUsersList');if(!root)return;root.innerHTML='<p class="muted">جارٍ تحميل المستخدمين...</p>';
    const [{data,error},{data:{user}}]=await Promise.all([db.rpc('admin_list_users'),db.auth.getUser()]);
    if(error){root.innerHTML=`<p class="form-note">${esc(error.message)}</p>`;return;}
    currentAdminUserId=user?.id||null;cachedAdminUsers=data||[];renderAdminUsers();
  }
  async function setupInvitationAdmin(){
    if(!$('generateInvitationCodes'))return;
    $('generateInvitationCodes').addEventListener('click',async()=>{
      const count=Number($('invitationCodeCount').value);
      if(!Number.isInteger(count)||count<1||count>1000){say('invitationAdminMessage','اكتب عددًا صحيحًا من 1 إلى 1000.',true);return;}
      $('generateInvitationCodes').disabled=true;
      const {data,error}=await db.rpc('admin_generate_invitation_codes',{p_count:count});
      $('generateInvitationCodes').disabled=false;
      if(error){say('invitationAdminMessage',error.message,true);return;}
      say('invitationAdminMessage',`تم إنشاء ${(data||[]).length} كود بنجاح.`);
      $('invitationCodesWrap').hidden=false;$('toggleInvitationCodes').textContent='إخفاء الأكواد ▴';$('toggleInvitationCodes').setAttribute('aria-expanded','true');
      await loadInvitationCodes();
    });
    $('toggleInvitationCodes').addEventListener('click',async()=>{
      const wrap=$('invitationCodesWrap');wrap.hidden=!wrap.hidden;
      $('toggleInvitationCodes').textContent=wrap.hidden?'إظهار الأكواد ▾':'إخفاء الأكواد ▴';
      $('toggleInvitationCodes').setAttribute('aria-expanded',String(!wrap.hidden));
      if(!wrap.hidden)await loadInvitationCodes();
    });
    $('refreshInvitationCodes').addEventListener('click',loadInvitationCodes);
    $('deleteUnusedInvitationCodes')?.addEventListener('click',async()=>{
      const button=$('deleteUnusedInvitationCodes');
      if(!confirm('سيتم حذف جميع أكواد الدعوة التي لم يستخدمها أي طالب فقط. الأكواد المستخدمة وحسابات الطلاب لن تتأثر. هل تريد المتابعة؟'))return;
      button.disabled=true;
      const {data,error}=await db.rpc('admin_delete_all_unused_invitation_codes');
      button.disabled=false;
      if(error){say('invitationAdminMessage',error.message,true);return;}
      const deleted=Number(data)||0;
      say('invitationAdminMessage',`تم حذف ${deleted} كود غير مستخدم. الأكواد المستخدمة لم يتم المساس بها.`);
      await loadInvitationCodes();
    });
  }

  async function boot(){
    const {data:{session}}=await db.auth.getSession();if(!session)return;if(initializedForUser===session.user.id)return;initializedForUser=session.user.id;
    try{currentUserIsAdmin=await isAdmin();if(currentUserIsAdmin){const saved=localStorage.getItem('medq-admin-active-semester');activeAdminSemesterId=semesters.find(x=>x.id===saved)?.id||null;}await loadCatalog();fillAdminSubjectSelects();await initAdmin();await initProfile();await loadStats();await loadMistakes();await loadFavorites();await loadExamHistory();}catch(e){console.error('MedQ initialization:',e);const root=$('liveSubjects');if(root)root.innerHTML=`<div class="empty-state"><h3>تعذر تحميل بيانات المنصة</h3><p>${esc(e.message||'تحقق من إعداد Supabase وملف الترقية.')}</p></div>`;}
  }
  $('language')?.addEventListener('change',async e=>{const {data:{user}}=await db.auth.getUser();if(user)await db.from('profiles').update({preferred_language:e.target.value}).eq('id',user.id);});
  document.querySelector('[data-page="favorites"]')?.addEventListener('click',loadFavorites);
  document.querySelector('[data-page="mistakes"]')?.addEventListener('click',loadMistakes);
  document.querySelector('[data-page="quiz"]')?.addEventListener('click',loadExamHistory);
  $('loadSmartReview')?.addEventListener('click',loadSmartReview);
  $('loadPractice')?.addEventListener('click',()=>{if(!$('practiceLecture').value){say('practiceQuestions','اختر الدرس أولًا.',true);return;}if($('redoLesson'))$('redoLesson').disabled=false;loadQuestions('practice',$('practiceLecture').value,'practiceQuestions');});
  $('redoLesson')?.addEventListener('click',async()=>{const lectureId=$('practiceLecture')?.value;if(!lectureId){say('practiceQuestions','اختر الدرس أولًا.',true);return;}if(!confirm('هل تريد مسح إجاباتك المحفوظة وتقدم المراجعة لهذا الدرس فقط؟ لن تتأثر المفضلة أو محاولات الامتحانات.'))return;$('redoLesson').disabled=true;const {data,error}=await db.rpc('reset_my_lesson_progress',{p_lecture_id:Number(lectureId)});$('redoLesson').disabled=false;if(error){say('practiceQuestions',error.message,true);return;}await loadQuestions('practice',lectureId,'practiceQuestions');say('practiceQuestions','تمت إعادة الدرس. يمكنك حل الأسئلة من جديد.');await loadStats();await loadMistakes();});
  $('loadPast')?.addEventListener('click',()=>{if(!$('pastLecture').value){say('pastQuestions','لا توجد أسئلة سنوات سابقة مضافة لهذه المادة بعد.',true);return;}loadQuestions('previous_year',$('pastLecture').value,'pastQuestions');});
  $('startCustomExam')?.addEventListener('click',startExam);
  $('submitCustomExam')?.addEventListener('click',()=>submitExam(false));
  db.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT')initializedForUser=null;if(session&&(event==='SIGNED_IN'||event==='INITIAL_SESSION'))boot();});
  boot();
})();
