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

// A processing problem the admin can act on. It is answered as a normal
// response (HTTP 200, success:false) so the admin form can show the reason and
// the hint instead of a bare "Edge Function returned a non-2xx status code".
class ProcessingError extends Error {
  code: string;
  en: string;
  hintAr: string;
  hintEn: string;
  details: string[];
  constructor(code: string, ar: string, en: string, hintAr = '', hintEn = '', details: string[] = []) {
    super(ar);
    this.name = 'ProcessingError';
    this.code = code;
    this.en = en;
    this.hintAr = hintAr;
    this.hintEn = hintEn;
    this.details = details;
  }
}

type FailureBody = {
  success: false;
  status: 'failed';
  error_code: string;
  error: string;
  error_en: string;
  hint: string;
  hint_en: string;
  generated_count: number;
  duplicate_count: number;
  warnings: string[];
};

const failureBody = (
  code: string,
  ar: string,
  en: string,
  hintAr = '',
  hintEn = '',
  warnings: string[] = [],
): FailureBody => ({
  success: false,
  status: 'failed',
  error_code: code,
  error: ar,
  error_en: en,
  hint: hintAr,
  hint_en: hintEn,
  generated_count: 0,
  duplicate_count: 0,
  warnings,
});

type ParsedTextPage = { page: number | null; text: string };
type ParsedAnswer = { correct: string; explanation: string };

function repairSplitEnglishLigatures(text: string): string {
  // PDF text extraction can expose a ligature as a separate text item, e.g.
  // "de fi ned" or "di ff erent". Repair only known split-word patterns;
  // do not globally join adjacent English words (which can corrupt meaning).
  const repairs: Array<[RegExp, string]> = [
    [/\bde\s+fi\s+ned\b/gi, 'defined'],
    [/\bdi\s+ff\s+erent\b/gi, 'different'],
    [/\bdif\s+fi\s+cult\b/gi, 'difficult'],
    [/\bef\s+fi\s+cient\b/gi, 'efficient'],
    [/\bsuf\s+fi\s+cient\b/gi, 'sufficient'],
    [/\bof\s+fi\s+ce\b/gi, 'office'],
    [/\bin\s+fl\s+ammation\b/gi, 'inflammation'],
    [/\bin\s+fl\s+uence\b/gi, 'influence'],
    [/\bre\s+fl\s+ex\b/gi, 'reflex'],
    [/\bre\s+fl\s+ection\b/gi, 'reflection'],
  ];
  let repaired = text;
  for (const [pattern, replacement] of repairs) repaired = repaired.replace(pattern, replacement);

  // Any other word that is only a ligature fragment is joined back to its
  // neighbours ("a de fi nite region"); after a whole word ("the fi rst") it is
  // joined forwards only, so normal words are never merged.
  const ligatures = new Set(['fi', 'fl', 'ff', 'ffi', 'ffl']);
  const wholeWords = new Set(
    (
      'a an the this that these those of in on at to is it as by or and but for with from be are was were ' +
      'been being has have had not no so if than then also may can will would should could which when where ' +
      'while per vs its our your their his her we you they me my us him them she he do does did up down out ' +
      'off over under about into onto upon one two three all any some more most less many such both each ' +
      'every other same very just only own too yet still even well after before during between within ' +
      'without via there here what who how why'
    ).split(' '),
  );
  let joined = repaired;
  for (let pass = 0; pass < 3; pass++) {
    const parts = joined.split(/(\s+)/);
    let changed = false;
    for (let i = 2; i < parts.length - 1; i += 2) {
      const piece = parts[i];
      if (!ligatures.has(String(piece).toLowerCase())) continue;
      const nextWord = parts[i + 2];
      if (parts[i - 1] !== ' ' || parts[i + 1] !== ' ' || !nextWord) continue;
      if (!/^[A-Za-z]/.test(nextWord)) continue;
      const prevWord = parts[i - 2] || '';
      const joinBack = /[A-Za-z]$/.test(prevWord) && !wholeWords.has(prevWord.toLowerCase().replace(/[^a-z]/g, ''));
      if (joinBack) {
        parts[i - 2] = `${prevWord}${piece}${nextWord}`;
        parts[i - 1] = '';
        parts[i] = '';
      } else {
        parts[i] = `${piece}${nextWord}`;
      }
      parts[i + 1] = '';
      parts[i + 2] = '';
      changed = true;
    }
    const next = parts.join('');
    const settled = !changed || next === joined;
    joined = next;
    if (settled) break;
  }
  return joined;
}

function normalizeLines(text: string): string[] {
  return repairSplitEnglishLigatures(text)
    .replace(/\u00a0/g, ' ')
    .replace(/[\t ]+/g, ' ')
    .replace(/\u2010|\u2011|\u2012|\u2013|\u2014/g, '-')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function letterCount(text: string): number {
  return (text.match(/[A-Za-z\u0600-\u06FF]/g) || []).length;
}

function readableRatio(text: string): number {
  const dense = text.replace(/\s/g, '');
  if (!dense) return 0;
  const good = (dense.match(/[A-Za-z\u0600-\u06FF0-9]/g) || []).length;
  return good / dense.length;
}

// OCR noise such as "= Sine =", ": :O@O®O )f :©O@O", "OOOOD®D || @®OOO" is not
// text: too few real letters, or too many symbols between them. Real question
// and option lines stay well above these limits.
function isNoiseLine(line: string): boolean {
  const text = line.trim();
  if (!text) return true;
  if (letterCount(text) < 3) return true;
  if (readableRatio(text) < 0.72) return true;
  if (/[®©]{1}/.test(text) && readableRatio(text) < 0.85) return true;
  if (/\|{2,}/.test(text) && readableRatio(text) < 0.85) return true;
  return false;
}

// Running headers and footers repeat at the top or bottom of several pages
// ("Quizosis MCQ question bank ... Locomotor"). Detect them from repetition
// instead of hard-coding one book's wording, then cut them out of any line
// they were merged into.
function boilerplateKey(line: string): string {
  return line
    .toLowerCase()
    .replace(/[0-9]+/g, ' ')
    .replace(/[^\p{L}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectBoilerplate(pages: ParsedTextPage[]): string[][] {
  const counts = new Map<string, number>();
  for (const page of pages) {
    const lines = normalizeLines(page.text);
    const edges = [...lines.slice(0, 2), ...lines.slice(-2)];
    const seen = new Set<string>();
    for (const line of edges) {
      const key = boilerplateKey(line);
      if (key.length < 8 || seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const phrases: string[][] = [];
  for (const [key, count] of counts) {
    if (count < 2) continue;
    const words = key.split(' ').filter(word => word.length >= 3);
    if (words.length) phrases.push(words);
  }
  return phrases;
}

function stripBoilerplate(line: string, phrases: string[][]): string {
  let out = line;
  for (const words of phrases) {
    const lower = () => out.toLowerCase();
    let index = lower().indexOf(words[0]);
    while (index >= 0) {
      let cursor = index + words[0].length;
      let complete = true;
      for (const word of words.slice(1)) {
        const found = lower().indexOf(word, cursor);
        if (found < 0 || found - cursor > 40) { complete = false; break; }
        cursor = found + word.length;
      }
      if (complete) { out = out.slice(0, index).trim(); break; }
      index = lower().indexOf(words[0], index + 1);
    }
  }
  return out.trim();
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
    let lastY: number | null = null;
    for (const item of rows) {
      if (lastY === null || Math.abs(lastY - item.y) > 3) lines.push(item.text);
      else lines[lines.length - 1] += ` ${item.text}`;
      lastY = item.y;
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

function questionStart(line: string): { number: number | null; text: string } | null {
  const trimmed = line.trim();
  if (optionStart(trimmed)) return null;
  const numbered = [
    /^(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s*[:.)\-]\s*(.*)$/i,
    /^(?:question|q)\s*(?:no\.?\s*)?#?\s*(\d{1,4})\s+(.+)$/i,
    /^\(\s*(\d{1,4})\s*\)\s*[.:\-]?\s*(.*)$/,
    /^[{\[]\s*(\d{1,4})\s*[}\]]\s*[.:\-]?\s*(.*)$/,
    /^(\d{1,4})\s*[.)\-:]\s*(.*)$/,
    /^(\d{1,4})\s*[)\]}]\s*(.*)$/,
  ];
  for (const pattern of numbered) {
    const match = trimmed.match(pattern);
    if (match && letterCount(match[2] || '') >= 3) return { number: Number(match[1]), text: match[2].trim() };
  }
  // The scan lost the number itself but kept its brackets: "{) Which one ...".
  const lost = trimmed.match(/^[(\[{]\s*[)\]}.:]?\s*[.:\-]?\s+(.+)$/);
  if (lost && letterCount(lost[1]) >= 8) return { number: null, text: lost[1].trim() };
  // Two-column OCR order puts the number at the end of the line.
  const trailing = trimmed.match(/^(.{15,}?)\s*[(\[{]\s*(\d{1,4})\s*[)\]}]\s*$/);
  if (trailing && letterCount(trailing[1]) >= 8) return { number: Number(trailing[2]), text: trailing[1].trim() };
  return null;
}

function optionStart(line: string): { key: string; text: string } | null {
  // Brackets are often mismatched by OCR: "{c) text", "(c} text", "[c) text".
  const match = line.match(/^\s*(?:[(\[{]\s*([A-E])\s*[o0]?\s*[)\]}.:]\s*|([A-E])\s*[).:\-]\s+)(.*)$/i);
  if (!match) return null;
  return { key: String(match[1] || match[2]).toUpperCase(), text: (match[3] || '').trim() };
}

function answerHeading(line: string): boolean {
  return /^(?:answer\s*key|answers?(?:\s+(?:and|&)\s+explanations?)?|correct\s+answers?|solutions?|mcq\s+answers?)\s*[:\-]?\s*$/i.test(line.trim());
}

// A key line may hold one entry ("1. B"), a row of entries ("1-a 2-b 3-c")
// or a whole table row read left to right ("1 a | 6 b | 11 c").
function answerEntries(line: string): Array<{ number: number; correct: string; explanation: string }> {
  const pairPattern = /(^|[\s,;|•·])(?:(?:question|q)\s*(?:no\.?\s*)?#?\s*)?[(\[{]?\s*(\d{1,4})\s*[)\]}.:\-]?\s*[(\[{]?\s*([A-Ea-e])\s*[)\]}.,;]?(?=$|[\s,;|•·])/g;
  const matches: Array<{ start: number; end: number; number: number; correct: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = pairPattern.exec(line)) !== null) {
    const leading = match[1]?.length || 0;
    const start = match.index + leading;
    matches.push({
      start,
      end: match.index + match[0].length,
      number: Number(match[2]),
      correct: match[3].toUpperCase(),
    });
    if (pairPattern.lastIndex <= match.index) pairPattern.lastIndex = match.index + 1;
  }
  return matches.map((entry, index) => {
    const next = matches[index + 1];
    const explanation = line.slice(entry.end, next ? next.start : line.length)
      .replace(/^[\s,;|]+|[\s,;|]+$/g, '').trim();
    return { number: entry.number, correct: entry.correct, explanation };
  });
}

// Keys are often printed one value per line ("1" then "B"), so join a bare
// number line with the bare letter line that follows it (or the reverse).
function mergeVerticalKeyPairs(lines: string[]): string[] {
  const merged: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const bareNumber = lines[i].match(/^[(\[{]?\s*(\d{1,4})\s*[)\]}.:\-]?$/);
    const nextBareLetter = (lines[i + 1] || '').match(/^[(\[{]?\s*([A-Ea-e])\s*[)\]}.,:;]?$/);
    if (bareNumber && nextBareLetter) { merged.push(`${bareNumber[1]} ${nextBareLetter[1]}`); i++; continue; }
    const bareLetter = lines[i].match(/^[(\[{]?\s*([A-Ea-e])\s*[)\]}.,:;]?$/);
    const nextBareNumber = (lines[i + 1] || '').match(/^[(\[{]?\s*(\d{1,4})\s*[)\]}.:\-]?$/);
    if (bareLetter && nextBareNumber) { merged.push(`${nextBareNumber[1]} ${bareLetter[1]}`); i++; continue; }
    merged.push(lines[i]);
  }
  return merged;
}

// Split a physical line that holds several options ("A) x  B) y  C) z  D) w")
// into one entry per option. Markers must run in order A,B,C,D so ordinary
// text such as "vitamin A." is not cut.
function splitInlineOptions(line: string): { stem: string; options: Array<{ key: string; text: string }> } | null {
  const markerRe = /(?:^|[\s\u00a0])(?:[(\[{]\s*([A-E])\s*[o0]?\s*[)\]}.:]|([A-E])\s*[).:\-])(?=\s|$)/gi;
  const found: Array<{ key: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = markerRe.exec(line)) !== null) {
    const key = String(m[1] || m[2]).toUpperCase();
    const lead = m[0].length - m[0].trimStart().length;
    found.push({ key, start: m.index + lead, end: m.index + m[0].length });
  }
  const order = ['A', 'B', 'C', 'D', 'E'];
  let chain: typeof found = [];
  for (let i = 0; i < found.length; i++) {
    const cand = [found[i]];
    for (let j = i + 1; j < found.length; j++) {
      const want = order[order.indexOf(cand[cand.length - 1].key) + 1];
      if (found[j].key === want) cand.push(found[j]);
    }
    if (cand.length > chain.length) chain = cand;
  }
  if (chain.length < 2) {
    const bracketed = found.filter(f => /^[\s\u00a0]*[(\[{]/.test(line.slice(f.start, f.end)));
    const keys = new Set(bracketed.map(f => f.key));
    if (bracketed.length >= 2 && keys.size === bracketed.length && bracketed.every(f => f.key <= 'D') && /^\S{0,10}$/.test(line.slice(0, bracketed[0].start).trim())) chain = bracketed;
  }
  if (chain.length < 2) return null;
  const options = chain.map((c, i) => ({
    key: c.key,
    text: line.slice(c.end, i + 1 < chain.length ? chain[i + 1].start : line.length).trim(),
  }));
  return { stem: line.slice(0, chain[0].start).trim(), options };
}

// A scan can merge a fragment of the answer-key table or a page margin into the
// end of an option line ("... increase movements mw 1OO@O |"). Those fragments
// are symbols and OCR debris, not text: cut the tail at the first junk token.
// "@", "®", "|" and friends never appear in question text; "=", "/" and "\"
// do ("Hb 12 g/dL", "PaO2 < 60"), so those only count when the token is mostly
// symbols.
const JUNK_CHAR = /[@®©«»|]/;

function isJunkToken(token: string): boolean {
  const value = token.trim();
  if (!value) return true;
  if (JUNK_CHAR.test(value)) return true;
  if (/^[\p{P}\p{S}]+$/u.test(value)) return true;
  if (!/[\p{L}\p{N}]/u.test(value)) return true;
  if (readableRatio(value) < 0.6) return true;
  const soft = (value.match(/[=~^\\\/]/g) || []).length;
  if (soft && soft / value.length > 0.5) return true;
  return false;
}

function cutTrailingJunk(text: string): string {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const tokens = value.split(' ');
  let end = tokens.length;
  while (end > 0 && isJunkToken(tokens[end - 1])) end--;
  if (end === tokens.length) return value;
  // A short vowel-less token glued to the removed debris is page-margin noise
  // too ("mw", "Th"), never a word that ends an option.
  while (end > 1) {
    const token = tokens[end - 1];
    if (/^[A-Za-z]{1,3}$/.test(token) && !/[aeiouyAEIOUY]/.test(token)) end--;
    else break;
  }
  return tokens.slice(0, end).join(' ').trim();
}

const OPTION_ORDER = ['A', 'B', 'C', 'D'];

// An option must read as text. A run of symbols or OCR garbage is dropped and
// the option is stored empty instead of storing junk.
function usableOptionText(text: string): string {
  const value = cutTrailingJunk(String(text || '').replace(/\s+/g, ' ').trim());
  if (!value) return '';
  // Short answers are legitimate options ("C1", "T1", "A"), so only a value
  // with no letter at all, or with stray symbols, is rejected as junk.
  const compact = /^[A-Za-z0-9][A-Za-z0-9\s.,;:'"()\/%+\-]*$/;
  if (letterCount(value) < 1) return '';
  if (letterCount(value) < 2 && !compact.test(value)) return '';
  if (readableRatio(value) < 0.72) return '';
  if (/\|{2,}/.test(value) || /[®©]/.test(value)) return '';
  return value;
}

function parseReadyMcqs(pages: ParsedTextPage[]) {
  const boilerplate = detectBoilerplate(pages);
  const questionLines: Array<{ line: string; page: number | null; used?: boolean }> = [];
  const answerLines: Array<{ line: string; page: number | null }> = [];
  const bareNumberLine = /^[([{]?\s*\d{1,4}\s*[)\]}.:\-]?$/;
  const bareLetterLine = /^[([{]?\s*[A-Ea-e]\s*[)\]}.,:;]?$/;
  for (const page of pages) {
    let inAnswers = false;
    const pageLines = normalizeLines(page.text);
    const cleaned = pageLines.map(rawLine => stripBoilerplate(rawLine, boilerplate));
    for (let lineIndex = 0; lineIndex < pageLines.length; lineIndex++) {
      const line = cleaned[lineIndex];
      const isEdge = lineIndex < 1 || lineIndex >= pageLines.length - 2;
      const numberedLine = /^(?:(?:question|q)\s*(?:no\.?\s*)?#?\s*)?[([{]?\s*\d{1,4}\s*[)\]}.:\-]?(?:\s|$)/i.test(line);
      const edgeNoise = isEdge && !numberedLine && (
        /[=<>~^|@®©«»]/.test(line) ||
        line.split(/\s+/).filter(Boolean).length < 3 ||
        !/(?:^|\s)[a-z\u0600-\u06FF]{3,}/.test(line)
      );
      if (!line) continue;
      // A line that carries an option marker, a question number or the key
      // heading is structure, not noise, even when it is short.
      const structured = !!optionStart(line) || bareNumberLine.test(line) || bareLetterLine.test(line) || numberedLine ||
        (/\d/.test(line) && answerEntries(line).length > 0) || answerHeading(line) || !!questionStart(line);
      if (!structured && (isNoiseLine(line) || edgeNoise)) continue;
      if (answerHeading(line)) { inAnswers = true; continue; }
      // A key printed one value per line: the number and its letter sit on
      // separate lines and are read as one entry.
      if (!inAnswers && bareNumberLine.test(line) && bareLetterLine.test(cleaned[lineIndex + 1] || '')) {
        answerLines.push({ line, page: page.page });
        answerLines.push({ line: cleaned[lineIndex + 1], page: page.page });
        inAnswers = true;
        lineIndex++;
        continue;
      }
      const explicitPrefixedAnswer = /^(?:question|q)\s*(?:no\.?\s*)?#?\s*\d{1,4}\s*[:.)\-]\s*[\[(]?[A-D](?:[)\]]\s*.*|\s*$)/i.test(line);
      const bareKeyOnly = /^\s*[([{]?\s*\d{1,4}\s*[)\]}.:\-]?\s*[([{]?[A-D][)\]}.,;]?\s*$/i.test(line);
      if (inAnswers || explicitPrefixedAnswer || bareKeyOnly) {
        inAnswers = true;
        answerLines.push({ line, page: page.page });
      } else {
        questionLines.push({ line, page: page.page });
      }
    }
  }

  const starts: Array<{ number: number | null; text: string; index: number; final: number; trusted: boolean }> = [];
  let optionProgress = 0;
  questionLines.forEach((item, index) => {
    if (item.used) return;
    // The number alone on one line and the question text on the next.
    const loneNumber = item.line.match(/^(?:(?:question|q)\s*(?:no\.?\s*)?#?\s*)?[([{]?\s*(\d{1,4})\s*[)\]}.:\-]?$/i);
    const following = questionLines[index + 1];
    if (loneNumber && following && !following.used && !optionStart(following.line) &&
        !splitInlineOptions(following.line) && letterCount(following.line) >= 3) {
      following.used = true;
      starts.push({ number: Number(loneNumber[1]), text: following.line, index, final: 0, trusted: false });
      optionProgress = 0;
      return;
    }
    const explicit = questionStart(item.line);
    if (explicit) {
      // "(4) Secondary" is an OCR-read "(d) Secondary", not a new question:
      // a single digit right after A-C of the current question, with a short
      // text that is not a question.
      const misreadOption = explicit.number !== null && explicit.number <= 9 && optionProgress === 3 &&
        explicit.text.length < 40 && !/\?\s*$/.test(explicit.text);
      if (misreadOption) { optionProgress += 1; return; }
      starts.push({ ...explicit, index, final: 0, trusted: false });
      optionProgress = 0;
      splitInlineOptions(explicit.text)?.options.forEach(() => { optionProgress += 1; });
      return;
    }
    if (!starts.length) return;
    const inlineSplit = splitInlineOptions(item.line);
    if (inlineSplit) { optionProgress += inlineSplit.options.length; return; }
    if (optionStart(item.line)) { optionProgress += 1; return; }
    if (/^\s*[(\[{]\s*[0-9oOlI]\s*[)\]}]\s*\S/.test(item.line) && optionProgress >= 2) { optionProgress += 1; return; }
    // A scan can drop the number before a question. After three or four
    // options, the next real sentence starts the next question.
    if (optionProgress >= 3 && letterCount(item.line) >= 6 && /(?:^|\s)[a-z\u0600-\u06FF]{3,}/.test(item.line) && !/^\s*(?:(?:correct\s+)?(?:answer|ans\.?|key|option)|explanation|correct|reference)\s*[:\-：]/i.test(item.line)) {
      starts.push({ number: null, text: item.line, index, final: 0, trusted: false });
      optionProgress = 0;
    }
  });

  // Number the questions. A number that goes backwards is either a repaired
  // digit ("23" read as "2") or unreadable; only a unique repair is trusted,
  // because a wrong number would attach the wrong answer key.
  let prevNumber = 0;
  let prevTrusted = false;
  starts.forEach((start, i) => {
    if (start.number !== null && start.number > prevNumber) {
      start.final = start.number; start.trusted = true; prevNumber = start.final; prevTrusted = true; return;
    }
    if (start.number !== null) {
      const nextExplicit = starts.slice(i + 1).find(s => s.number !== null && s.number > prevNumber)?.number ?? null;
      const candidates = [10, 20, 30, 40, 50, 60, 70, 80, 90]
        .map(k => start.number! + k)
        .filter(v => v > prevNumber && (nextExplicit === null || v < nextExplicit));
      if (candidates.length === 1) { start.final = candidates[0]; start.trusted = true; prevNumber = start.final; prevTrusted = true; return; }
    }
    // An explicit number that could not be repaired is not trusted either.
    start.final = prevNumber + 1;
    start.trusted = start.number === null && (prevNumber === 0 || prevTrusted);
    prevNumber = start.final;
    prevTrusted = start.trusted;
  });

  const answerMap = new Map<string, ParsedAnswer>();
  const globalAnswerMap = new Map<number, ParsedAnswer>();
  const answerPages = new Map<string, string[]>();
  for (const item of answerLines) {
    const pageKey = String(item.page ?? 'global');
    if (!answerPages.has(pageKey)) answerPages.set(pageKey, []);
    answerPages.get(pageKey)!.push(item.line.trim());
  }
  for (const [pageKey, rawLines] of answerPages) {
    let currentAnswer: { number: number; page: string } | null = null;
    for (const line of mergeVerticalKeyPairs(rawLines)) {
      if (!line || readableRatio(line) < 0.5) continue;
      const entries = answerEntries(line);
      if (entries.length) {
        for (const entry of entries) {
          const parsed: ParsedAnswer = {
            correct: entry.correct,
            explanation: entry.explanation.replace(/\s*\[?reference\s*:.*/i, '').trim(),
          };
          globalAnswerMap.set(entry.number, parsed);
          answerMap.set(`${pageKey}:${entry.number}`, parsed);
          currentAnswer = { number: entry.number, page: pageKey };
        }
        continue;
      }
      if (currentAnswer) {
        const entry = answerMap.get(`${currentAnswer.page}:${currentAnswer.number}`) || globalAnswerMap.get(currentAnswer.number);
        if (!entry) continue;
        const refMatch = line.match(/\[?reference\s*:\s*([^\]]+)\]?/i);
        if (!refMatch) entry.explanation = `${entry.explanation}${entry.explanation ? ' ' : ''}${line}`.trim();
      }
    }
  }

  const parsedQuestions: any[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = starts[i + 1]?.index ?? questionLines.length;
    const block = questionLines.slice(start.index, end);
    const options: Record<string, string> = {};
    const assigned = new Set<string>();
    const questionParts: string[] = [start.text];
    let optionMode = false;
    let localAnswer: ParsedAnswer | null = null;
    const assign = (key: string, text: string) => {
      let target = key;
      if (assigned.has(target)) {
        const free = OPTION_ORDER.find(k => !assigned.has(k));
        if (!free) return;
        target = free;
      }
      options[target] = usableOptionText(text);
      assigned.add(target);
    };
    const startInline = splitInlineOptions(start.text);
    if (startInline) {
      questionParts[0] = startInline.stem;
      optionMode = true;
      for (const o of startInline.options) assign(o.key, o.text);
    }
    for (const item of block.slice(1)) {
      if (item.used) continue;
      const line = item.line;
      const localAnswerMatch = line.match(/^\s*(?:(?:correct\s+)?(?:answer|ans\.?|key|option)|correct)\s*[:\-]?\s*(?:is\s+)?[\[({]?([A-D])[\])}]?(?:\s*[:.\-]\s*|\s+)?(.*)$/i);
      if (localAnswerMatch) {
        localAnswer = { correct: localAnswerMatch[1].toUpperCase(), explanation: (localAnswerMatch[2] || '').trim() };
        continue;
      }
      if (/^\s*explanation\s*[:\-]/i.test(line)) {
        if (localAnswer) localAnswer.explanation = `${localAnswer.explanation}${localAnswer.explanation ? ' ' : ''}${line.replace(/^\s*explanation\s*[:\-]\s*/i, '')}`.trim();
        continue;
      }
      const inline = splitInlineOptions(line);
      if (inline) {
        if (inline.stem && !optionMode) questionParts.push(inline.stem);
        optionMode = true;
        for (const o of inline.options) assign(o.key, o.text);
        continue;
      }
      const option = optionStart(line);
      if (option) { optionMode = true; assign(option.key, option.text); continue; }
      const numericOption = line.match(/^\s*[(\[{]\s*[0-9oOlI]\s*[)\]}]\s*(\S.*)$/);
      if (numericOption && assigned.size >= 2) {
        const free = OPTION_ORDER.find(k => !assigned.has(k));
        if (free) { optionMode = true; assign(free, numericOption[1]); continue; }
      }
      if (optionMode) {
        const last = [...OPTION_ORDER].reverse().find(key => assigned.has(key));
        if (last) {
          const combined = `${options[last] || ''} ${line}`.trim();
          const cleaned = usableOptionText(combined);
          if (cleaned) options[last] = cleaned;
        }
      } else {
        questionParts.push(line);
      }
    }

    const question = cutTrailingJunk(questionParts.join(' ').replace(/\s+/g, ' ').trim());
    const hasExtraOptions = [...assigned].some(key => !OPTION_ORDER.includes(key));
    const optionTexts = OPTION_ORDER.map(key => String(options[key] || '').trim());
    const completeOptions = !hasExtraOptions && optionTexts.every(text => text.length > 0);
    const page = block[0]?.page ?? null;
    const keyedAnswer = start.trusted
      ? (answerMap.get(`${page ?? 'global'}:${start.final}`) || globalAnswerMap.get(start.final) || null)
      : null;
    const answer = localAnswer || keyedAnswer;
    parsedQuestions.push({
      number: start.final,
      numberTrusted: start.trusted,
      question,
      options: optionTexts,
      completeOptions,
      hasExtraOptions,
      page,
      excerpt: block.map(item => item.line).join(' ').slice(0, 1600),
      sectionContext: questionLines.slice(Math.max(0, start.index - 15), start.index).map(item => item.line).join(' '),
      answer: answer && /^[A-D]$/.test(answer.correct) ? answer : null,
    });
  }

  // A block of symbol garbage after the last question is not a question:
  // drop it instead of reporting it as an unreadable one.
  const questions = parsedQuestions.filter((q: any) =>
    /(?:^|\s)[a-z\u0600-\u06FF]{3,}/.test(q.question) || q.options.some((option: string) => !!option));
  return { questions, warnings: [] as string[] };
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
      throw new ProcessingError(
        'lesson_missing',
        'هذا الملف محدد لدرس واحد لكن لم يتم حفظ رقم الدرس. احذف سجل الرفع أو ارفع الملف مرة أخرى بعد اختيار الدرس.',
        'This file is set to a single lesson but the lesson was not saved. Delete the upload record or upload the file again after choosing the lesson.',
        'اختر الدرس من قائمة الرفع قبل رفع الملف، أو اختر نطاق المادة كلها.',
        'Choose the lesson in the upload form before uploading, or choose the whole subject.',
      );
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
    if (!lectures.length) {
      throw new ProcessingError(
        'no_lessons',
        'لا توجد دروس في المادة المختارة. أضف الدروس أولًا ثم ارفع الكتاب.',
        'The chosen subject has no lessons. Add the lessons first, then upload the book.',
        'افتح قسم المواد والدروس وأضف درسًا واحدًا على الأقل للمادة، ثم ارفع الملف مرة أخرى.',
        'Open Subjects & Lessons, add at least one lesson to the subject, then upload the file again.',
      );
    }

    const { data: sourceFile, error: downloadError } = await admin.storage.from('medq-books').download(job.file_path);
    if (downloadError || !sourceFile) {
      throw new ProcessingError(
        'file_download_failed',
        `تعذر تنزيل الملف من التخزين: ${downloadError?.message || 'unknown error'}`,
        `The file could not be downloaded from storage: ${downloadError?.message || 'unknown error'}`,
        'احذف سجل الرفع وارفع الملف مرة أخرى.',
        'Delete the upload record and upload the file again.',
      );
    }
    if (sourceFile.size > 20 * 1024 * 1024) {
      throw new ProcessingError(
        'file_too_large',
        'حجم الملف أكبر من 20MB لهذه المعالجة. قسّم الملف إلى أجزاء أصغر ثم ارفعها.',
        'The file is larger than 20MB for this processing. Split it into smaller parts and upload them.',
        'اقسم الملف إلى أجزاء أقل من 20 ميجابايت وارفع كل جزء لوحده.',
        'Split the file into parts under 20MB and upload each part on its own.',
      );
    }
    const bytes = new Uint8Array(await sourceFile.arrayBuffer());
    const fileName = String(book.original_filename || book.title || job.file_path || '').toLowerCase();
    const extension = fileName.split('.').pop() || '';

    // Existing-question import is deterministic: no Gemini/API key and no question generation.
    if (job.import_mode === 'extract') {
      let pages: ParsedTextPage[];
      if (extension === 'pdf') {
        try {
          pages = await readPdfPages(bytes);
        } catch {
          throw new ProcessingError(
            'file_unreadable',
            'لم أستطع قراءة ملف الـ PDF. الملف تالف أو محمي بكلمة سر أو لم يكتمل رفعه.',
            'The PDF could not be read. It is damaged, password-protected or was not uploaded completely.',
            'نزّل الملف من المصدر تاني وارفعه من جديد، وشيل أي حماية بكلمة سر قبل الرفع.',
            'Download the file again from its source and upload it once more, and remove any password protection before uploading.',
          );
        }
        const selectableTextLength = pages.reduce((sum, page) => sum + page.text.replace(/\s/g, '').length, 0);
        if (selectableTextLength < 30) {
          throw new ProcessingError(
            'no_selectable_text',
            'ملف PDF مصوّر ولا يحتوي على نص قابل للاستخراج. هذا الإصدار يعمل دون ذكاء اصطناعي ويحتاج PDF نصيًا قابلًا للتحديد والنسخ.',
            'This PDF is a scan without selectable text. This version works without AI and needs a text PDF you can select and copy.',
            'لو الملف صور أو سكانر، حوّله إلى PDF نصي (Searchable PDF) أو ارفعه بصيغة DOCX.',
            'If the file is images or a scan, convert it to a searchable text PDF, or upload it as DOCX.',
          );
        }
      } else if (extension === 'docx') {
        try {
          pages = await readDocxText(bytes);
        } catch {
          throw new ProcessingError(
            'file_unreadable',
            'لم أستطع قراءة ملف Word. الملف تالف أو محمي بكلمة سر أو لم يكتمل رفعه.',
            'The Word file could not be read. It is damaged, password-protected or was not uploaded completely.',
            'افتح الملف في Word واحفظه بصيغة DOCX من جديد، وشيل أي حماية بكلمة سر، ثم ارفعه.',
            'Open the file in Word, save it again as DOCX, remove any password protection, then upload it.',
          );
        }
      } else if (extension === 'doc') {
        throw new ProcessingError(
          'unsupported_file_type',
          'صيغة DOC القديمة غير مدعومة مباشرة. افتح الملف في Word واحفظه بصيغة DOCX ثم ارفعه مرة أخرى.',
          'The old DOC format is not supported. Open the file in Word, save it as DOCX and upload it again.',
          'في Word: ملف > حفظ باسم > Word Document (*.docx).',
          'In Word: File > Save As > Word Document (*.docx).',
        );
      } else {
        throw new ProcessingError(
          'unsupported_file_type',
          'نوع الملف غير مدعوم. الصيغ المدعومة: PDF النصي وDOCX فقط.',
          'This file type is not supported. Supported types: text PDF and DOCX only.',
          'ارفع الملف بصيغة PDF نصي أو DOCX.',
          'Upload the file as a text PDF or a DOCX.',
        );
      }
      // Deterministic local extraction only: no AI service, external model, or API key.
      const parsed = parseReadyMcqs(pages);
      // Optional answers detected from blue filled bubbles by the browser's local PDF renderer.
      // Never guess: accept only A-D values and only when the visual reader reports a unique mark.
      for (const q of parsed.questions as any[]) {
        // The bubble table is keyed by the printed question number, so a
        // question whose number could not be read reliably must not take a
        // bubble answer: it would wear another question's answer.
        if (q.numberTrusted === false) continue;
        const visual = String(visualAnswerKey[String(q.number)] || '').toUpperCase();
        // Preserve the established text-based answer-key parser. The visual bubble
        // reader is an additional fallback, not an override of an explicit text key.
        const textAnswer = String(q.answer?.correct || '').toUpperCase();
        if (!/^[ABCD]$/.test(textAnswer) && /^[ABCD]$/.test(visual)) {
          q.answer = { ...(q.answer || { explanation: '' }), correct: visual };
        }
      }
      const warnings: string[] = [...(parsed.warnings || [])];
      if (!parsed.questions.length) {
        throw new ProcessingError(
          'no_questions_found',
          'لم أجد أي سؤال في الملف.',
          'No questions were found in this file.',
          'اتأكد إن كل سؤال مكتوب كنص (مش صورة)، وفيه ٤ اختيارات ومفتاح إجابات، والسؤال وكل اختيار في سطر لوحده يبدأ بـ A) أو A. أو (A).',
          'Check that every question is real text (not an image), that it has four options and an answer key, and that the question and each option sit on their own line starting with A), A. or (A).',
        );
      }
      const allowed = lectures || [];
      // Import question text independently from answer-key recognition.
      // A missing/unclear answer must not discard an otherwise complete MCQ.
      const eligible = parsed.questions.filter((q:any)=>{
        const hasQuestion=typeof q.question==='string' && q.question.trim().length>0;
        const hasFourSlots=Array.isArray(q.options) && q.options.length===4;
        const filledOptions=hasFourSlots ? q.options.filter((option:string)=>typeof option==='string' && option.trim().length>0).length : 0;
        if (q.hasExtraOptions) {
          warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: يحتوي على اختيار إضافي خارج A-D؛ تم تخطيه حتى لا نفقد اختيارًا من السؤال.`);
          return false;
        }
        if (!hasQuestion || !hasFourSlots || filledOptions < 2) {
          warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: لم يُحفظ لأن نص السؤال أو معظم الاختيارات غير قابل للاستخراج.`);
          return false;
        }
        return true;
      });
      const publicationMode=job.publication_mode==='auto'?'auto':'review';
      let insertedCount=0, duplicateCount=0, missingAnswerCount=0, incompleteOptionsCount=0, backfilledKeyCount=0;
      const existingQuestionCache=new Map<string,Map<string,number>>();
      // Save an answer key as a letter, retrying as a numeric index (0-3) for
      // databases whose question_keys.correct_option column is numeric.
      const insertAnswerKey=async(questionId:number,letter:string,explanation:string|null)=>{
        const first=await admin.from('question_keys').insert({question_id:questionId,correct_option:letter,explanation});
        if(!first.error) return {ok:true,error:''};
        const second=await admin.from('question_keys').insert({question_id:questionId,correct_option:String('ABCD'.indexOf(letter)),explanation});
        return second.error?{ok:false,error:second.error.message}:{ok:true,error:''};
      };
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
        if(!lecture){warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: تعذر تحديد الدرس التابع له بشكل مؤكد، وتم تخطيه.`);continue;}
        const normalized=normalizeQuestion(q.question);
        const lectureCacheKey=String(lecture.id);
        if(!existingQuestionCache.has(lectureCacheKey)){
          const {data:existingRows,error:dupError}=await admin.from('questions').select('id,question_text').eq('lecture_id',Number(lecture.id)).limit(5000);
          if(dupError) throw new Error(`Duplicate check failed: ${dupError.message}`);
          const byNormalized=new Map<string,number>();
          for(const r of existingRows||[]){const key=normalizeQuestion(r.question_text);if(key&&!byNormalized.has(key))byNormalized.set(key,Number(r.id));}
          existingQuestionCache.set(lectureCacheKey,byNormalized);
        }
        const knownQuestions=existingQuestionCache.get(lectureCacheKey)!;
        if(normalized && knownQuestions.has(normalized)){
          duplicateCount++;
          // A question saved by an older import may exist without its answer key.
          // When the same question is parsed again with a readable key, backfill it.
          const dupLetter=['A','B','C','D'].includes(String(q.answer?.correct||'').toUpperCase())?String(q.answer.correct).toUpperCase():'';
          const existingId=knownQuestions.get(normalized);
          if(dupLetter&&existingId){
            const {data:existingKey}=await admin.from('question_keys').select('question_id').eq('question_id',existingId).maybeSingle();
            if(!existingKey){
              const backfill=await insertAnswerKey(existingId,dupLetter,null);
              if(backfill.ok) backfilledKeyCount++;
              else warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: موجود مسبقًا وتعذر حفظ مفتاح إجابته مرة أخرى. ${backfill.error}`);
            }
          }
          continue;
        }
        const completeOptions=q.completeOptions===true && q.options.every((option:string)=>typeof option==='string' && option.trim().length>0);
        // An unreadable option means the file does not contain a usable
        // question: it is still inserted, with the empty option left empty and
        // no answer key, and the admin pending list skips it.
        const hasAnswer=completeOptions && ['A','B','C','D'].includes(String(q.answer?.correct||'').toUpperCase());
        if(!completeOptions){
          const missing=['A','B','C','D'].filter((key,index)=>!String(q.options[index]||'').trim());
          warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: الاختيارات ${missing.length ? `${missing.join(' و')} غير مقروءة` : 'تحتاج مراجعة التنسيق'}؛ تم حفظه باختيار فارغ وبدون مفتاح إجابة.`);
          incompleteOptionsCount++;
        }
        let explanation=String(q.answer?.explanation||'').trim();
        // Book text around an answer can accidentally include the option list.
        // Keep only a clearly separate explanation; explanations are optional.
        const optionMarkers=(explanation.match(/(?:^|\s)(?:\([a-e]\)|[a-e][).:\-])\s+/gi)||[]).length;
        if(optionMarkers>=2 || explanation.length>1800) explanation='';
        const {data:inserted,error:insertError}=await admin.from('questions').insert({
          lecture_id:Number(lecture.id),question_text:q.question,options:q.options,difficulty:'medium',source_book:book.title,
          source_page:q.page,source_type:job.source_type==='previous_year'?'previous_year':'practice',
          source_reference:`Imported from ${book.title} | job:${jobId}`,
          created_by:authData.user.id,book_id:book.id,explanation_excerpt:explanation||null,status:'pending',review_status:'pending'
        }).select('id').single();
        if(insertError||!inserted) throw new Error(`Question insert failed: ${insertError?.message||'unknown error'}`);
        let answerKeySaved=false;
        if(hasAnswer){
          const keySave=await insertAnswerKey(inserted.id,String(q.answer.correct).toUpperCase(),explanation||null);
          if(!keySave.ok){warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: تم حفظ السؤال لكن تعذر حفظ مفتاح إجابته؛ راجعه يدويًا. ${keySave.error}`);missingAnswerCount++;}
          else answerKeySaved=true;
        } else {
          warnings.push(`السؤال رقم ${q.number}${q.numberTrusted===false?' (رقم تقريبي)':''}: لم يُعثر على إجابته في الملف؛ حُفظ بدون مفتاح إجابة.`);
          missingAnswerCount++;
        }
        // Auto-publish only questions with a successfully stored answer key.
        // Questions without a key remain pending for admin review.
        if(publicationMode==='auto' && answerKeySaved && completeOptions){
          const {error:publishError}=await admin.from('questions').update({status:'approved',review_status:'approved',reviewed_by:authData.user.id,reviewed_at:new Date().toISOString()}).eq('id',inserted.id);
          if(publishError) throw new Error(`Question was extracted with its answer key but could not be auto-published: ${publishError.message}`);
        }
        insertedCount++;
        if(normalized) knownQuestions.set(normalized,Number(inserted.id));
      }
      if(!insertedCount && !duplicateCount) {
        throw new ProcessingError(
          'no_importable_questions',
          'لقيت أسئلة في الملف بس مفيش سؤال منهم مكتمل: النص أو الاختيارات الأربعة ناقصة أو مش مقروءة.',
          'The file contains questions, but none of them is complete: the question text or its four options are missing or unreadable.',
          'اتأكد إن السؤال مكتوب كنص وفيه ٤ اختيارات كل واحد في سطر لوحده، وإن الصفحة مش صورة سكانر.',
          'Check that the question is real text with four options, each on its own line, and that the page is not a scanned image.',
          warnings.slice(0, 12),
        );
      }
      const note=`اكتمل استخراج الأسئلة الموجودة: ${insertedCount} سؤالًا جديدًا، وتم تجاوز ${duplicateCount} سؤال مكرر${backfilledKeyCount?`، وتم استكمال مفتاح الإجابة لـ${backfilledKeyCount} سؤالًا محفوظًا مسبقًا بدون مفتاح`:''}، ويوجد ${missingAnswerCount} سؤالًا بدون مفتاح إجابة (${incompleteOptionsCount} منها باختيارات ناقصة لن تظهر في قائمة المراجعة). ${publicationMode==='auto'?'تم نشر الأسئلة التي اكتمل مفتاح إجابتها فقط.':'تم إرسال الأسئلة المكتملة إلى قائمة انتظار مراجعة الأدمن.'}${warnings.length?` ملاحظات: ${warnings.slice(0,20).join(' | ')}`:''}`;
      await admin.from('book_upload_jobs').update({processing_status:'completed',processing_notes:note,updated_at:new Date().toISOString()}).eq('id',jobId);
      return json({success:true,generated_count:insertedCount,duplicate_count:duplicateCount,publication_mode:publicationMode,warnings,note});
    }
    throw new ProcessingError(
      'unsupported_mode',
      'طريقة المعالجة غير مدعومة. ارفع ملف أسئلة جاهز واختر استخراج الأسئلة الموجودة فقط.',
      'This processing mode is not supported. Upload a ready question file and choose to extract the questions it contains.',
      'اختَر "رفع ملف أسئلة جاهز" من لوحة الإدارة.',
      'Choose "Upload a ready question file" in the admin workspace.',
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Every failure answers with a normal response the admin form can show:
    // a specific reason, a short hint, and the same text stored on the job so
    // the uploaded-books list carries it too. An unparseable file never
    // surfaces as a raw server status.
    const failure = error instanceof ProcessingError
      ? failureBody(error.code, message, error.en, error.hintAr, error.hintEn, error.details)
      : failureBody(
        'processing_failed',
        `تعذر إكمال معالجة الملف: ${message}`,
        `The file could not be processed: ${message}`,
        'حاول تاني. لو نفس الخطأ اتكرر، ابعت اسم الملف للمسؤول.',
        'Try again. If the same error comes back, send the file name to the administrator.',
      );
    try {
      if (jobId!) {
        const note = [failure.error, failure.hint].filter(Boolean).join(' ');
        await admin.from('book_upload_jobs').update({ processing_status: 'failed', processing_notes: note, updated_at: new Date().toISOString() }).eq('id', jobId!);
      }
    } catch { /* preserve the original error */ }
    return json(failure, 200);
  }
});

