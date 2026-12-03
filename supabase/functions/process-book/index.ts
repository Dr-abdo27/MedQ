import { createClient } from 'npm:@supabase/supabase-js@2';
import * as pdfjsLib from 'npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs';
import { Buffer } from 'node:buffer';
import mammoth from 'npm:mammoth@1.9.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

type ParsedTextPage = { page: number | null; text: string };
type ParsedAnswer = { correct: string; explanation: string; reference: string };

function normalizeLines(text: string): string[] {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[\t ]+/g, ' ')
    .replace(/\u2010|\u2011|\u2012|\u2013|\u2014/g, '-')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

async function readPdfPages(bytes: Uint8Array): Promise<ParsedTextPage[]> {
  const task = (pdfjsLib as any).getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const pdf = await task.promise;
  const pages: ParsedTextPage[] = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const rows: Array<{ y: number; x: number; text: string }> = [];
    for (const item of content.items as any[]) {
      if (typeof item.str !== 'string' || !item.str.trim()) continue;
      rows.push({ y: Math.round(item.transform?.[5] || 0), x: Math.round(item.transform?.[4] || 0), text: item.str.trim() });
    }
    rows.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: string[] = [];
    // Group text items by a stable line baseline, not by the immediately
    // preceding token. The old chained 3pt comparison split option markers
    // away from their text (or merged neighboring columns) when PDF glyph
    // baselines drifted slightly across spans.
    let lineAnchorY: number | null = null;
    for (const item of rows) {
      if (lineAnchorY === null || Math.abs(lineAnchorY - item.y) > 4.5) {
        lines.push(item.text);
        lineAnchorY = item.y;
      } else {
        lines[lines.length - 1] += ` ${item.text}`;
      }
    }
    pages.push({ page: pageNo, text: lines.join('\n') });
  }
  return pages;
}

async function readDocxText(bytes: Uint8Array): Promise<ParsedTextPage[]> {
  const mammothApi = (mammoth as any).default ?? mammoth;
  const result = await mammothApi.extractRawText({ buffer: Buffer.from(bytes) });
  const text = String(result?.value || '').trim();
  if (!text) throw new Error('ملف Word لا يحتوي على نص قابل للاستخراج. تأكد أنه DOCX نصي وليس صورًا داخل ملف Word.');
  return [{ page: null, text }];
}

function questionStart(line: string): { number: number; text: string } | null {
  const patterns = [
    /^(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s*[:.)\-]\s*(.*)$/i,
    /^(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s+(.+)$/i,
    /^\(\s*(\d{1,4})\s*\)\s*[.:\-]?\s*(.*)$/,
    /^(\d{1,4})\s*[.)\-:]\s*(.*)$/,
  ];
  for (const pattern of patterns) {
    const match = line.match(pattern);
    if (match && (match[2] || '').trim()) return { number: Number(match[1]), text: match[2].trim() };
  }
  return null;
}

function optionStart(line: string): { key: string; text: string } | null {
  const match = line.match(/^\s*(?:[({]([A-E])o?[)}]|\[([A-E])\]|([A-E])\s*[).:\-])\s*(.*)$/i);
  if (!match) return null;
  return { key: String(match[1] || match[2] || match[3]).toUpperCase(), text: (match[4] || '').trim() };
}

// Split horizontally arranged MCQ choices on the same extracted PDF text line.
// PDF text extraction may interleave two columns (A+C on one line, B+D on the next),
// so each explicit option marker must start its own value instead of being appended
// to the preceding option. Existing single-option/vertical parsing remains below.
function inlineOptionSegments(line: string): Array<{ key: string; text: string }> {
  // Labels may be misread by PDF fonts as mixed brackets, e.g. {c) or (d}.
  // Keep a strict closing punctuation for bare A)/A. labels to avoid splitting prose.
  const marker = /(?:[({]([A-E])o?[)}]|\[([A-E])\]|(?:^|\s)([A-E])\s*[).:\-])\s*/gi;
  const found: Array<{ key: string; start: number; end: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = marker.exec(line)) !== null) {
    const key = String(match[1] || match[2] || match[3] || '').toUpperCase();
    if (!key) continue;
    found.push({ key, start: match.index, end: marker.lastIndex });
  }
  if (found.length < 2) return [];
  return found.map((item, index) => ({
    key: item.key,
    text: line.slice(item.end, found[index + 1]?.start ?? line.length).trim(),
  }));
}

function answerHeading(line: string): boolean {
  return /^(?:answer\s*key|answers?(?:\s+(?:and|&)\s+explanations?)?|correct\s+answers?|solutions?)\s*[:\-]?\s*$/i.test(line.trim());
}

function answerEntries(line: string): Array<{ number: number; correct: string; explanation: string }> {
  const patterns = [
    // Explicit labels: Q1: B, Question 1 - (B), etc.
    /^\s*(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s*[:.)\-]?\s*[\[(]?([A-D])[\])]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
    // Numbered legacy layouts: 1. B, 1) B, 1: (B), 1 (B), 1 [B], 1 - B.
    /^\s*(\d{1,4})\s*(?:[.)\-:]\s*)?[\[(]?([A-D])[\])]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
    // Compact keys: 1B, 1-B, or 1 B.
    /^\s*(\d{1,4})\s*[-–—]?\s*([A-D])(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
  ];
  for (const pattern of patterns) {
    const match = line.match(pattern);
    if (match) return [{ number: Number(match[1]), correct: match[2].toUpperCase(), explanation: (match[3] || '').trim() }];
  }
  return [];
}

function parseReadyMcqs(pages: ParsedTextPage[]) {
  const questionLines: Array<{ line: string; page: number | null }> = [];
  const answerLines: Array<{ line: string; page: number | null }> = [];
  for (const page of pages) {
    let inAnswers = false;
    for (const line of normalizeLines(page.text)) {
      if (answerHeading(line)) { inAnswers = true; continue; }
      const explicitPrefixedAnswer = /^(?:question|q)\s*(?:no\.?\s*)?#?\s*\d{1,4}\s*[:.)\-]\s*[\[(]?[A-D](?:[)\]]\s*.*|\s*$)/i.test(line);
      const bareKeyOnly = /^\s*\d{1,4}\s*(?:[.)\-:]?\s*)?[\[(]?[A-D][)\]]?\s*$/i.test(line);
      if (inAnswers || explicitPrefixedAnswer || bareKeyOnly) {
        inAnswers = true;
        answerLines.push({ line, page: page.page });
      } else {
        questionLines.push({ line, page: page.page });
      }
    }
  }

  const starts: Array<{ number: number; text: string; index: number }> = [];
  let activeNumber = 0;
  let activeOptions = new Set<string>();
  questionLines.forEach((item, index) => {
    const explicit = questionStart(item.line);
    if (explicit) {
      starts.push({ ...explicit, index });
      activeNumber = explicit.number;
      activeOptions = new Set<string>();
      return;
    }
    if (!starts.length) return;
    const inlineKeys = inlineOptionSegments(item.line);
    if (inlineKeys.length >= 2) {
      inlineKeys.forEach(part => activeOptions.add(part.key));
      return;
    }
    const option = optionStart(item.line);
    if (option) { activeOptions.add(option.key); return; }
    // Some scanned books omit the number before the next question. Once four
    // distinct option labels have appeared, the next non-option line is a new
    // question; assign the next sequential number instead of swallowing it as
    // part of the previous option.
    if (activeOptions.size >= 4 && item.line.length > 18 && !/^\s*(?:explanation|answer|reference)\s*[:：-]/i.test(item.line)) {
      activeNumber += 1;
      starts.push({ number: activeNumber, text: item.line, index });
      activeOptions = new Set<string>();
    }
  });

  const answerMap = new Map<string, ParsedAnswer>();
  const globalAnswerMap = new Map<number, ParsedAnswer>();
  let currentAnswer: { number: number; page: number | null } | null = null;
  for (const item of answerLines) {
    const line = item.line.trim();
    const entries = answerEntries(line);
    if (entries.length) {
      const entry = entries[0];
      const refMatch = entry.explanation.match(/\[?reference\s*:\s*([^\]]+)\]?/i);
      const parsed: ParsedAnswer = {
        correct: entry.correct,
        explanation: entry.explanation.replace(/\s*\[?reference\s*:.*/i, '').trim(),
        reference: refMatch?.[1]?.trim() || '',
      };
      globalAnswerMap.set(entry.number, parsed);
      answerMap.set(`${item.page ?? 'global'}:${entry.number}`, parsed);
      currentAnswer = { number: entry.number, page: item.page };
      continue;
    }
    if (currentAnswer) {
      const key = `${currentAnswer.page ?? 'global'}:${currentAnswer.number}`;
      const entry = answerMap.get(key) || globalAnswerMap.get(currentAnswer.number);
      if (!entry) continue;
      const refMatch = line.match(/\[?reference\s*:\s*([^\]]+)\]?/i);
      if (refMatch) entry.reference = refMatch[1].trim();
      else entry.explanation = `${entry.explanation}${entry.explanation ? ' ' : ''}${line}`.trim();
    }
  }

  const parsedQuestions: any[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = starts[i + 1]?.index ?? questionLines.length;
    const block = questionLines.slice(start.index, end);
    const options: Record<string, string> = {};
    const questionParts: string[] = [start.text];
    let optionMode = false;
    let localAnswer: ParsedAnswer | null = null;

    for (const item of block.slice(1)) {
      const line = item.line;
      const localAnswerMatch = line.match(/^\s*(?:(?:correct\s+)?(?:answer|ans\.?|key|option)|correct)\s*[:\-]?\s*(?:is\s+)?[\[(]?([A-D])[\])]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i);
      if (localAnswerMatch) {
        localAnswer = { correct: localAnswerMatch[1].toUpperCase(), explanation: (localAnswerMatch[2] || '').trim(), reference: '' };
        continue;
      }
      if (/^\s*explanation\s*[:\-]/i.test(line)) {
        if (localAnswer) localAnswer.explanation = `${localAnswer.explanation}${localAnswer.explanation ? ' ' : ''}${line.replace(/^\s*explanation\s*[:\-]\s*/i, '')}`.trim();
        continue;
      }
      const inlineOptions = inlineOptionSegments(line);
      if (inlineOptions.length >= 2) {
        optionMode = true;
        for (const part of inlineOptions) {
          // If a PDF extraction repeats a label, preserve both text fragments
          // instead of silently discarding one; later validation flags ambiguity.
          options[part.key] = options[part.key]
            ? `${options[part.key]} ${part.text}`.trim()
            : part.text;
        }
        continue;
      }
      const option = optionStart(line);
      if (option) {
        optionMode = true;
        options[option.key] = options[option.key]
          ? `${options[option.key]} ${option.text}`.trim()
          : option.text;
      } else if (optionMode) {
        const last = ['A', 'B', 'C', 'D'].filter(key => options[key] !== undefined).at(-1);
        if (last) options[last] = `${options[last]} ${line}`.trim();
      } else {
        questionParts.push(line);
      }
    }

    const question = questionParts.join(' ').replace(/\s+/g, ' ').trim();
    const optionKeys = ['A', 'B', 'C', 'D'];
    const hasExtraOptions = Object.keys(options).some(key => !optionKeys.includes(key));
    const completeOptions = optionKeys.every(key => typeof options[key] === 'string' && options[key].trim().length > 0) && !hasExtraOptions;
    const page = block[0]?.page ?? null;
    const answer = localAnswer || answerMap.get(`${page ?? 'global'}:${start.number}`) || globalAnswerMap.get(start.number) || null;
    const context = questionLines.slice(Math.max(0, start.index - 15), start.index).map(item => item.line).join(' ');
    parsedQuestions.push({
      number: start.number,
      question,
      options: completeOptions ? optionKeys.map(key => options[key].trim()) : optionKeys.map(key => String(options[key] || '').trim()),
      completeOptions,
      hasExtraOptions,
      page,
      excerpt: block.map(item => item.line).join(' ').slice(0, 1600),
      sectionContext: context,
      answer,
    });
  }

  return { questions: parsedQuestions, warnings: [] as string[] };
}


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Authentication required.' }, 401);
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: 'Invalid login session.' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roleRow } = await admin.from('user_roles').select('role').eq('user_id', authData.user.id).eq('role', 'admin').maybeSingle();
  if (roleRow?.role !== 'admin') return json({ error: 'Admin permission required.' }, 403);

  let jobId: string;
  let visualAnswerKey: Record<string, string> = {};
  try { const payload = await req.json(); jobId = payload.job_id; visualAnswerKey = payload.visual_answer_key && typeof payload.visual_answer_key === 'object' ? payload.visual_answer_key : {}; } catch { return json({ error: 'job_id is required.' }, 400); }
  if (!jobId) return json({ error: 'job_id is required.' }, 400);

  try {
    const { data: job, error: jobError } = await admin.from('book_upload_jobs').select('*').eq('id', jobId).single();
    if (jobError || !job) return json({ error: 'Upload job not found.' }, 404);
    if (job.processing_status === 'completed') return json({ success: true, already_completed: true, generated_count: 0 });
    if (job.uploaded_by !== authData.user.id) return json({ error: 'You can process only a book uploaded by your admin account.' }, 403);
    if (job.processing_status === 'processing') {
      const lastUpdate = new Date(job.updated_at || job.created_at || 0).getTime();
      const stale = Number.isFinite(lastUpdate) && Date.now() - lastUpdate > 15 * 60 * 1000;
      if (!stale) return json({ error: 'This book is already being processed.' }, 409);
      const { error: staleError } = await admin.from('book_upload_jobs').update({
        processing_status: 'failed',
        processing_notes: 'تم اعتبار محاولة المعالجة السابقة متوقفة بعد تجاوز مهلة 15 دقيقة. يمكنك إعادة المحاولة أو حذف الملف.',
        updated_at: new Date().toISOString(),
      }).eq('id', jobId).eq('processing_status', 'processing');
      if (staleError) throw staleError;
      job.processing_status = 'failed';
    }
    if (job.upload_scope === 'single_lesson' && !job.lecture_id) {
      throw new Error('هذا الملف محدد لدرس واحد لكن لم يتم حفظ رقم الدرس. احذف سجل الرفع أو ارفع الملف مرة أخرى بعد اختيار الدرس.');
    }

    const { data: claimedJob, error: claimError } = await admin.from('book_upload_jobs')
      .update({ processing_status: 'processing', processing_notes: 'جارٍ قراءة الملف واستخراج الأسئلة ومفتاح الإجابات. التفسير اختياري ولا يمنع نشر السؤال إذا لم يوجد.', updated_at: new Date().toISOString() })
      .eq('id', jobId).in('processing_status', ['uploaded', 'failed']).select('id').maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return json({ error: 'تعذر بدء المعالجة لأن حالة الملف تغيرت. حدّث القائمة وحاول مرة أخرى.' }, 409);

    const { data: book, error: bookError } = await admin.from('books').select('id,title,original_filename,storage_path').eq('id', job.book_id).single();
    if (bookError || !book) throw new Error('Book record not found.');

    let lectureQuery = admin.from('lectures').select('id,title,subject_id,lecture_order').eq('subject_id', job.subject_id).order('lecture_order');
    if (job.upload_scope === 'single_lesson') lectureQuery = lectureQuery.eq('id', job.lecture_id);
    const { data: queriedLectures, error: lectureError } = await lectureQuery;
    if (lectureError) throw lectureError;
    let lectures = queriedLectures || [];
    const subjectWidePast = job.source_type === 'previous_year' && job.upload_scope !== 'single_lesson';
    if (subjectWidePast) {
      const systemTitle = 'Previous Years — Subject-wide';
      let { data: systemLecture, error: systemError } = await admin.from('lectures')
        .select('id,title,subject_id,lecture_order')
        .eq('subject_id', job.subject_id).eq('title', systemTitle).maybeSingle();
      if (systemError) throw systemError;
      if (!systemLecture) {
        const nextOrder = Math.max(0, ...lectures.map((item: any) => Number(item.lecture_order) || 0)) + 1;
        const created = await admin.from('lectures')
          .insert({ subject_id: job.subject_id, title: systemTitle, lecture_order: nextOrder })
          .select('id,title,subject_id,lecture_order').single();
        if (created.error || !created.data) throw new Error(`تعذر إنشاء مساحة أسئلة السنوات السابقة للمادة: ${created.error?.message || 'unknown error'}`);
        systemLecture = created.data;
      }
      lectures = [systemLecture];
    }
    if (!lectures.length) throw new Error('لا توجد دروس في المادة المختارة. أضف الدروس أولًا ثم ارفع الكتاب.');

    const { data: sourceFile, error: downloadError } = await admin.storage.from('medq-books').download(job.file_path);
    if (downloadError || !sourceFile) throw new Error(`تعذر تنزيل الملف من التخزين: ${downloadError?.message || 'unknown error'}`);
    if (sourceFile.size > 20 * 1024 * 1024) throw new Error('حجم الملف أكبر من 20MB لهذه المعالجة. قسّم الملف إلى أجزاء أصغر ثم ارفعها.');
    const bytes = new Uint8Array(await sourceFile.arrayBuffer());
    const fileName = String(book.original_filename || book.title || job.file_path || '').toLowerCase();
    const extension = fileName.split('.').pop() || '';

    // Existing-question import is deterministic: no Gemini/API key and no question generation.
    if (job.import_mode === 'extract') {
      let pages: ParsedTextPage[];
      if (extension === 'pdf') {
        pages = await readPdfPages(bytes);
        const selectableTextLength = pages.reduce((sum, page) => sum + page.text.replace(/\s/g, '').length, 0);
        if (selectableTextLength < 30) throw new Error('ملف PDF مصوّر ولا يحتوي على نص قابل للاستخراج. هذا الإصدار يعمل دون ذكاء اصطناعي ويحتاج PDF نصيًا قابلًا للتحديد والنسخ.');
      } else if (extension === 'docx') {
        pages = await readDocxText(bytes);
      } else if (extension === 'doc') {
        throw new Error('صيغة DOC القديمة غير مدعومة مباشرة. افتح الملف في Word واحفظه بصيغة DOCX ثم ارفعه مرة أخرى.');
      } else {
        throw new Error('نوع الملف غير مدعوم. الصيغ المدعومة: PDF النصي وDOCX فقط.');
      }
      // Deterministic local extraction only: no AI service, external model, or API key.
      const parsed = parseReadyMcqs(pages);
      // Optional answers detected from blue filled bubbles by the browser's local PDF renderer.
      // Never guess: accept only A-D values and only when the visual reader reports a unique mark.
      for (const q of parsed.questions as any[]) {
        const visual = String(visualAnswerKey[String(q.number)] || '').toUpperCase();
        // Preserve the established text-based answer-key parser. The visual bubble
        // reader is an additional fallback, not an override of an explicit text key.
        const textAnswer = String(q.answer?.correct || '').toUpperCase();
        if (!/^[ABCD]$/.test(textAnswer) && /^[ABCD]$/.test(visual)) {
          q.answer = { ...(q.answer || { explanation: '', reference: '' }), correct: visual };
        }
      }
      const warnings: string[] = [...(parsed.warnings || [])];
      if (!parsed.questions.length) throw new Error('لم يتم التعرف على أسئلة في الملف. جرّب أن يكون كل سؤال في سطر مستقل، والاختيارات في أسطر تبدأ بـ A) أو A. أو (A)، ثم B وC وD.');
      const allowed = lectures || [];
      // Import question text independently from answer-key recognition.
      // A missing/unclear answer must not discard an otherwise complete MCQ.
      const eligible = parsed.questions.filter((q:any)=>{
        const hasQuestion=typeof q.question==='string' && q.question.trim().length>0;
        const hasFourSlots=Array.isArray(q.options) && q.options.length===4;
        const filledOptions=hasFourSlots ? q.options.filter((option:string)=>typeof option==='string' && option.trim().length>0).length : 0;
        if (q.hasExtraOptions) {
          warnings.push(`السؤال رقم ${q.number}: يحتوي على اختيار إضافي خارج A-D؛ تم تخطيه حتى لا نفقد اختيارًا من السؤال.`);
          return false;
        }
        if (!hasQuestion || !hasFourSlots || filledOptions < 2) {
          warnings.push(`السؤال رقم ${q.number}: لم يُحفظ لأن نص السؤال أو معظم الاختيارات غير قابل للاستخراج.`);
          return false;
        }
        return true;
      });
      const publicationMode=job.publication_mode==='auto'?'auto':'review';
      let insertedCount=0, duplicateCount=0, missingAnswerCount=0, incompleteOptionsCount=0;
      const existingQuestionCache=new Map<string,Set<string>>();
      const normalizeQuestion=(value:string)=>String(value||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      for (const q of eligible) {
        let lecture:any=null;
        if(job.upload_scope==='single_lesson') lecture=allowed.find((l:any)=>String(l.id)===String(job.lecture_id));
        else if(subjectWidePast) lecture=allowed[0];
        else if(allowed.length===1) lecture=allowed[0];
        else {
          const context=(q.sectionContext+' '+q.excerpt).toLowerCase();
          const matched=allowed.filter((l:any)=>String(l.title||'').trim().length>2 && context.includes(String(l.title).toLowerCase()));
          if(matched.length===1) lecture=matched[0];
        }
        if(!lecture){warnings.push(`السؤال رقم ${q.number}: تعذر تحديد الدرس التابع له بشكل مؤكد، وتم تخطيه.`);continue;}
        const normalized=normalizeQuestion(q.question);
        const lectureCacheKey=String(lecture.id);
        if(!existingQuestionCache.has(lectureCacheKey)){
          const {data:existingRows,error:dupError}=await admin.from('questions').select('question_text').eq('lecture_id',Number(lecture.id)).limit(5000);
          if(dupError) throw new Error(`Duplicate check failed: ${dupError.message}`);
          existingQuestionCache.set(lectureCacheKey,new Set((existingRows||[]).map((r:any)=>normalizeQuestion(r.question_text)).filter(Boolean)));
        }
        const knownQuestions=existingQuestionCache.get(lectureCacheKey)!;
        if(normalized && knownQuestions.has(normalized)){duplicateCount++;continue;}
        const completeOptions=q.completeOptions===true && q.options.every((option:string)=>typeof option==='string' && option.trim().length>0);
        if(!completeOptions){
          const missing=['A','B','C','D'].filter((key,index)=>!String(q.options[index]||'').trim());
          warnings.push(`السؤال رقم ${q.number}: تم حفظه للمراجعة لكن الاختيارات ${missing.length ? `${missing.join(' و')} ناقصة` : 'تحتاج مراجعة التنسيق'}.`);
          incompleteOptionsCount++;
        }
        const hasAnswer=['A','B','C','D'].includes(String(q.answer?.correct||'').toUpperCase());
        let explanation=String(q.answer?.explanation||'').trim();
        // Book text around an answer can accidentally include the option list.
        // Keep only a clearly separate explanation; explanations are optional.
        const optionMarkers=(explanation.match(/(?:^|\s)(?:\([a-e]\)|[a-e][).:\-])\s+/gi)||[]).length;
        if(optionMarkers>=2 || explanation.length>1800) explanation='';
        const ref=String(q.answer?.reference||'').trim();
        const {data:inserted,error:insertError}=await admin.from('questions').insert({
          lecture_id:Number(lecture.id),question_text:q.question,options:q.options,difficulty:'medium',source_book:book.title,
          source_page:q.page,source_excerpt:String(q.excerpt||'').slice(0,1800)||null,source_type:job.source_type==='previous_year'?'previous_year':'practice',
          source_reference:`Imported from ${book.title} | job:${jobId}${ref?` | Reference: ${ref}`:''}`,
          created_by:authData.user.id,book_id:book.id,explanation_excerpt:explanation||null,status:'pending',review_status:'pending'
        }).select('id').single();
        if(insertError||!inserted) throw new Error(`Question insert failed: ${insertError?.message||'unknown error'}`);
        let answerKeySaved=false;
        if(hasAnswer){
          const {error:keyError}=await admin.from('question_keys').insert({question_id:inserted.id,correct_option:String(q.answer.correct).toUpperCase(),explanation:explanation||null});
          if(keyError){warnings.push(`السؤال رقم ${q.number}: تم حفظ السؤال لكن تعذر حفظ مفتاح إجابته؛ راجعه يدويًا. ${keyError.message}`);missingAnswerCount++;}
          else answerKeySaved=true;
        } else {
          warnings.push(`السؤال رقم ${q.number}: تم حفظ السؤال والاختيارات، لكن الإجابة غير واضحة؛ أكملها يدويًا من مراجعة الأدمن.`);
          missingAnswerCount++;
        }
        // Auto-publish only questions with a successfully stored answer key.
        // Questions without a key remain pending for admin review.
        if(publicationMode==='auto' && answerKeySaved && completeOptions){
          const {error:publishError}=await admin.from('questions').update({status:'approved',review_status:'approved',reviewed_by:authData.user.id,reviewed_at:new Date().toISOString()}).eq('id',inserted.id);
          if(publishError) throw new Error(`Question was extracted with its answer key but could not be auto-published: ${publishError.message}`);
        }
        insertedCount++;
        if(normalized) knownQuestions.add(normalized);
      }
      if(!insertedCount && !duplicateCount) throw new Error(`لم يتم استيراد أي سؤال مكتمل النص والاختيارات. ${warnings.slice(0,12).join(' | ')}`);
      const note=`اكتمل استخراج الأسئلة الموجودة: ${insertedCount} سؤالًا جديدًا، وتم تجاوز ${duplicateCount} سؤال مكرر، ويوجد ${missingAnswerCount} سؤالًا يحتاج مراجعة الإجابة و${incompleteOptionsCount} سؤالًا يحتاج استكمال الاختيارات. ${publicationMode==='auto'?'تم نشر الأسئلة التي اكتمل مفتاح إجابتها فقط، وبقيت الأسئلة الأخرى قيد المراجعة.':'تم إرسال الأسئلة إلى قائمة انتظار مراجعة الأدمن.'}${warnings.length?` ملاحظات: ${warnings.slice(0,20).join(' | ')}`:''}`;
      await admin.from('book_upload_jobs').update({processing_status:'completed',processing_notes:note,updated_at:new Date().toISOString()}).eq('id',jobId);
      return json({success:true,generated_count:insertedCount,duplicate_count:duplicateCount,publication_mode:publicationMode,warnings,note});
    }
    throw new Error('طريقة المعالجة غير مدعومة. ارفع ملف أسئلة جاهز واختر استخراج الأسئلة الموجودة فقط.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      if (jobId!) await admin.from('book_upload_jobs').update({ processing_status: 'failed', processing_notes: message, updated_at: new Date().toISOString() }).eq('id', jobId!);
    } catch { /* preserve the original error */ }
    return json({ error: message }, 500);
  }
});

