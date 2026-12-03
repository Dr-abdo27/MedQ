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

type PdfTextItem = { x: number; y: number; width: number; text: string };
type ParsedTextLine = { y: number; x: number; text: string; items: PdfTextItem[] };
type ParsedTextPage = { page: number | null; text: string; lines?: ParsedTextLine[]; height?: number };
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
    const pageHeight = Number(page.view?.[3] - page.view?.[1]) || 842;
    const items: PdfTextItem[] = [];
    for (const item of content.items as any[]) {
      if (typeof item.str !== 'string' || !item.str.trim()) continue;
      const transform = item.transform || [];
      const x = Number(transform[4]) || 0;
      const pdfY = Number(transform[5]) || 0;
      // PDF.js uses a bottom-left origin; convert to top-left coordinates.
      items.push({
        x,
        y: pageHeight - pdfY,
        width: Number(item.width) || 0,
        text: item.str.trim(),
      });
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x);

    const lines: ParsedTextLine[] = [];
    for (const item of items) {
      let line = lines[lines.length - 1];
      if (!line || Math.abs(line.y - item.y) > 2.8) {
        line = { y: item.y, x: item.x, text: '', items: [] };
        lines.push(line);
      }
      line.items.push(item);
      line.x = Math.min(line.x, item.x);
    }
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);
      line.text = line.items.map(item => item.text).join(' ').replace(/\s+/g, ' ').trim();
    }
    pages.push({ page: pageNo, height: pageHeight, lines, text: lines.map(line => line.text).join('\n') });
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
  const match = line.match(/^\s*(?:\(([A-E])o?\)|\[([A-E])\]|\{([A-E])o?\}|([A-E])\s*[).:\-])\s*(.*)$/i);
  if (!match) return null;
  return { key: String(match[1] || match[2] || match[3] || match[4]).toUpperCase(), text: (match[5] || '').trim() };
}

function answerHeading(line: string): boolean {
  return /^(?:mcq\s+answers?|answer\s*key|answers?(?:\s+(?:and|&)\s+explanations?)?|correct\s+answers?|solutions?)\s*[:\-]?\s*$/i.test(line.trim());
}

function answerEntries(line: string): Array<{ number: number; correct: string; explanation: string }> {
  const patterns = [
    /^\s*(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s*[:.)\-]?\s*[\[(]?([A-D])[\])]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
    /^\s*(\d{1,4})\s*[.)\-:]\s*[\[(]?([A-D])[\])]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
    /^\s*(\d{1,4})\s+([A-D])(?:\s*[:.\-]\s*|\s+)?(.*)$/i,
  ];
  for (const pattern of patterns) {
    const match = line.match(pattern);
    if (match) return [{ number: Number(match[1]), correct: match[2].toUpperCase(), explanation: (match[3] || '').trim() }];
  }
  return [];
}


function isPdfLayoutNoise(line: ParsedTextLine, pageHeight: number): boolean {
  const value = line.text.trim();
  if (!value) return true;
  if (line.y < 55 || line.y > pageHeight - 60) return true;
  if (/^(?:mcq\s+answers?|quizosis\s+mcq\s+question\s+bank|locomotor|med\s*2'?s?)$/i.test(value)) return true;
  const letters = value.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase()) return true;
  return false;
}

function parsePdfQuestionPrefix(line: ParsedTextLine): { printedNumber: number | null; text: string } | null {
  if (line.x > 145) return null;
  const match = line.text.match(/^\s*[\(\[\{]\s*(\d{1,3}|[il|])\s*[\)\]\}]?\s*(.*)$/i);
  if (!match) return null;
  const raw = match[1].toLowerCase();
  const printedNumber = /^[0-9]+$/.test(raw) ? Number(raw) : 1;
  return { printedNumber, text: (match[2] || '').trim() };
}

function findOptionMarkers(line: ParsedTextLine): Array<{ key: string; start: number; end: number; x: number }> {
  const text = line.text;
  const pattern = /(?:^|\s)(?:[\(\[\{]([A-E])o?[\)\]\}]|([A-E])\s*[).:\-])(?=\s|$)/gi;
  const found: Array<{ key: string; start: number; end: number; x: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const leadingSpace = /^\s/.test(match[0]) ? 1 : 0;
    const start = match.index + leadingSpace;
    const end = pattern.lastIndex;
    const key = String(match[1] || match[2] || '').toUpperCase();
    let offset = 0, markerX = line.x;
    for (const item of line.items) {
      const itemStart = offset;
      const itemEnd = itemStart + item.text.length;
      if (start >= itemStart && start <= itemEnd) { markerX = item.x; break; }
      offset = itemEnd + 1;
    }
    found.push({ key, start, end, x: markerX });
  }
  return found;
}

function normalizePdfOptionRecords(records: Array<{ key: string; text: string; x: number }>): {
  options: Record<string, string>; hasExtraOptions: boolean; ambiguous: boolean;
} {
  const normalized = records.map(record => ({ ...record }));
  const keys = normalized.map(record => record.key);
  const unique = new Set(keys);
  // This PDF's embedded font map occasionally exposes the printed "(a)" as "(e)".
  // Normalize only the unambiguous four-label pattern E/B/C/D with no A present.
  if (normalized.length === 4 && !unique.has('A') && ['B', 'C', 'D', 'E'].every(key => unique.has(key))) {
    const firstE = normalized.find(record => record.key === 'E');
    if (firstE) firstE.key = 'A';
  }
  // In this source, one printed "(d)" is encoded as "(a)". Correct only the
  // exact four-marker A/B/C/A pattern; otherwise leave duplicate labels for review.
  const after = normalized.map(record => record.key);
  if (normalized.length === 4 && !after.includes('D') &&
      ['A', 'B', 'C'].every(key => after.includes(key)) &&
      after.filter(key => key === 'A').length === 2 && after[3] === 'A') {
    normalized[3].key = 'D';
  }

  const options: Record<string, string> = {};
  let ambiguous = false;
  const normalizedTexts = new Set<string>();
  for (const record of normalized) {
    const normalizedText = record.text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').trim();
    if (normalizedText && normalizedTexts.has(normalizedText)) ambiguous = true;
    if (normalizedText) normalizedTexts.add(normalizedText);
  }
  for (const record of normalized) {
    if (!['A', 'B', 'C', 'D', 'E'].includes(record.key)) { ambiguous = true; continue; }
    if (options[record.key] !== undefined) { ambiguous = true; continue; }
    options[record.key] = record.text.trim();
  }
  const hasExtraOptions = Object.keys(options).some(key => !['A', 'B', 'C', 'D'].includes(key));
  return { options, hasExtraOptions, ambiguous };
}

function parsePdfLayoutMcqs(pages: ParsedTextPage[]) {
  type WorkingQuestion = {
    printedNumber: number | null;
    questionParts: string[];
    optionRecords: Array<{ key: string; text: string; x: number }>;
    optionMode: boolean;
    firstOptionX: number | null;
    page: number | null;
    excerptLines: string[];
  };
  const parsedQuestions: any[] = [];
  const warnings: string[] = [];
  const textualAnswers = new Map<number, ParsedAnswer>();
  let readingAnswers = false;
  let current: WorkingQuestion | null = null;
  let pendingQuestionLines: string[] = [];

  const finalize = () => {
    if (!current) return;
    const normalized = normalizePdfOptionRecords(current.optionRecords);
    const optionKeys = ['A', 'B', 'C', 'D'];
    const options = optionKeys.map(key => String(normalized.options[key] || '').trim());
    const completeOptions = options.every(value => value.length > 0) &&
      !normalized.hasExtraOptions && !normalized.ambiguous;
    const question = current.questionParts.join(' ').replace(/\s+/g, ' ').trim();
    if (question || current.optionRecords.length) {
      const sequenceNumber = parsedQuestions.length + 1;
      parsedQuestions.push({
        number: sequenceNumber,
        printedNumber: current.printedNumber,
        sequenceNumber,
        question,
        options,
        completeOptions,
        hasExtraOptions: normalized.hasExtraOptions,
        ambiguousOptions: normalized.ambiguous,
        page: current.page,
        excerpt: current.excerptLines.join(' ').slice(0, 1600),
        sectionContext: '',
        answer: null,
      });
      if (normalized.ambiguous) warnings.push(`السؤال رقم ${sequenceNumber}: علامات الاختيارات أو نصوصها متكررة أو غير متوافقة؛ يحتاج مراجعة قبل الاعتماد.`);
    }
    current = null;
  };

  const startQuestion = (line: ParsedTextLine, printedNumber: number | null, text: string, pageNo: number | null) => {
    current = {
      printedNumber,
      questionParts: [...pendingQuestionLines, text].filter(Boolean),
      optionRecords: [],
      optionMode: false,
      firstOptionX: null,
      page: pageNo,
      excerptLines: [...pendingQuestionLines, line.text],
    };
    pendingQuestionLines = [];
  };

  for (const page of pages) {
    const pageHeight = page.height || 842;
    let inVisualAnswerSection = false;
    for (const line of page.lines || []) {
      if (answerHeading(line.text)) {
        finalize();
        readingAnswers = true;
        inVisualAnswerSection = true;
        continue;
      }
      if (readingAnswers) {
        const entries = answerEntries(line.text);
        for (const entry of entries) {
          textualAnswers.set(entry.number, {
            correct: entry.correct,
            explanation: entry.explanation,
            reference: '',
          });
        }
        continue;
      }
      if (inVisualAnswerSection || isPdfLayoutNoise(line, pageHeight)) continue;
      const prefix = parsePdfQuestionPrefix(line);
      if (prefix) {
        finalize();
        startQuestion(line, prefix.printedNumber, prefix.text, page.page);
        continue;
      }

      const markers = findOptionMarkers(line);
      if (markers.length) {
        if (!current) startQuestion(line, null, '', page.page);
        if (current) {
          current.optionMode = true;
          current.excerptLines.push(line.text);
          for (let index = 0; index < markers.length; index++) {
            const marker = markers[index];
            const next = markers[index + 1];
            const rawText = line.text.slice(marker.end, next ? next.start : line.text.length).trim();
            current.optionRecords.push({ key: marker.key, text: rawText, x: marker.x });
            if (current.firstOptionX === null || marker.x < current.firstOptionX) current.firstOptionX = marker.x;
          }
        }
        continue;
      }

      if (!current) {
        pendingQuestionLines.push(line.text);
        continue;
      }

      if (current.optionMode) {
        // In this book layout, question text starts at the left question margin;
        // wrapped option text is indented after the option-label margin.
        const questionMargin = (current.firstOptionX ?? line.x) + 6;
        if (line.x <= questionMargin) {
          finalize();
          startQuestion(line, null, line.text, page.page);
        } else {
          const last = current.optionRecords[current.optionRecords.length - 1];
          if (last) last.text = `${last.text} ${line.text}`.trim();
          current.excerptLines.push(line.text);
        }
      } else {
        current.questionParts.push(line.text);
        current.excerptLines.push(line.text);
      }
    }
  }
  finalize();

  const printedNumberCounts = new Map<number, number>();
  for (const question of parsedQuestions) {
    if (Number.isFinite(question.printedNumber)) {
      const key = Number(question.printedNumber);
      printedNumberCounts.set(key, (printedNumberCounts.get(key) || 0) + 1);
    }
  }
  for (const question of parsedQuestions) {
    const printed = Number(question.printedNumber);
    if (Number.isFinite(printed) && printedNumberCounts.get(printed) === 1) {
      question.answer = textualAnswers.get(printed) || null;
    }
  }

  return { questions: parsedQuestions, warnings };
}

function parseReadyMcqs(pages: ParsedTextPage[]) {
  if (pages.some(page => Array.isArray(page.lines) && page.lines.length)) return parsePdfLayoutMcqs(pages);
  const questionLines: Array<{ line: string; page: number | null }> = [];
  const answerLines: Array<{ line: string; page: number | null }> = [];
  for (const page of pages) {
    let inAnswers = false;
    for (const line of normalizeLines(page.text)) {
      if (answerHeading(line)) { inAnswers = true; continue; }
      const explicitPrefixedAnswer = /^(?:question|q)\s*(?:no\.?\s*)?#?\s*\d{1,4}\s*[:.)\-]\s*[\[(]?[A-D](?:[)\]]\s*.*|\s*$)/i.test(line);
      const bareKeyOnly = /^\d{1,4}\s*[.)\-:]\s*[\[(]?[A-D][)\]]?\s*$/i.test(line);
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
      const option = optionStart(line);
      if (option) {
        optionMode = true;
        options[option.key] = option.text;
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
      printedNumber: start.number,
      sequenceNumber: parsedQuestions.length + 1,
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
        const visual = String(visualAnswerKey[String(q.sequenceNumber ?? q.number)] || '').toUpperCase();
        if (/^[ABCD]$/.test(visual)) q.answer = { ...(q.answer || { explanation: '', reference: '' }), correct: visual };
      }
      const warnings: string[] = [...(parsed.warnings || [])];
      if (!parsed.questions.length) throw new Error('لم يتم التعرف على أسئلة في الملف. تأكد من أن ملف PDF يحتوي على نص قابل للاستخراج.');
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

