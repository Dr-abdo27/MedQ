// Shared state and the small helpers every other module uses.

export const state = {
  subjects: [],
  lectures: [],
  semesters: [],
  examId: null,
  examQuestions: [],
  examAnswers: {},
  timerId: null,
  initializedForUser: null,
  currentUserIsAdmin: false,
  activeAdminSemesterId: null,
  studentSemesterId: null,
  cachedAdminUsers: [],
  currentAdminUserId: null,
  // Session caches: no repeated reads while the student moves between screens.
  lessonQuestionCache: new Map(),
  lessonProgressCache: new Map(),
  favoriteQuestionIds: new Set(),
  favoritesCacheReady: false,
  favoriteRowsCache: null,
  wrongRowsCache: null,
  wrongRowsCacheDirty: true,
  learningStatsDirty: true,
  statsLoadedForUser: null,
  // One shared request per read, so a double click never sends two identical RPCs.
  statsReadInFlight: null,
  mistakesReadInFlight: null,
  favoritesReadInFlight: null,
};

export const $ = (id) => document.getElementById(id);

export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export const say = (id, text, bad = false) => {
  const n = $(id);
  if (n) {
    n.textContent = text;
    n.style.color = bad ? "#b42318" : "";
  }
};

export const isSubjectWidePastLecture = (lecture) =>
  String(lecture?.title || "").startsWith("Previous Years — Subject-wide");

export const optionLabel = (i, value) =>
  `<span class="opt-key">${"ABCD"[i]}</span><span class="opt-text">${esc(value)}</span>`;

export const keyLetter = (v) => {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v).trim().toUpperCase();
  if (/^[ABCD]$/.test(s)) return s;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= 3 ? "ABCD"[n] : "";
};

export const isStaleProcessingJob = (job) => {
  if (job?.processing_status !== "processing") return false;
  const stamp = new Date(job.updated_at || job.created_at || 0).getTime();
  return Number.isFinite(stamp) && Date.now() - stamp > 15 * 60 * 1000;
};

// Picks the Arabic or English wording for the language the page is showing.
export const t = (ar, en) => (document.documentElement.lang === "en" ? en : ar);

// PDF extraction split words at a ligature ("de fi nite", "the fl uid"). A word
// that is only a ligature fragment is joined back to its neighbours; a fragment
// that follows a whole word ("the fi rst") is joined forwards only.
const LIGATURE_PIECES = new Set(["fi", "fl", "ff", "ffi", "ffl"]);
const WHOLE_WORDS = new Set(
  (
    "a an the this that these those of in on at to is it as by or and but for with from be are was were " +
    "been being has have had not no so if than then also may can will would should could which when where " +
    "while per vs its our your their his her we you they me my us him them she he do does did up down out " +
    "off over under about into onto upon one two three all any some more most less many such both each " +
    "every other same very just only own too yet still even well after before during between within " +
    "without via there here what who how why"
  ).split(" "),
);

export function repairLigatures(value) {
  let text = String(value ?? "");
  if (!text || text.length < 4) return text;
  for (let pass = 0; pass < 3; pass++) {
    const parts = text.split(/(\s+)/);
    let changed = false;
    // The loop starts at 0 so a text that opens with the fragment ("fl exion")
    // is joined too; only the pieces after the first one need a word in front.
    for (let i = 0; i < parts.length - 1; i += 2) {
      const piece = parts[i];
      if (!LIGATURE_PIECES.has(String(piece).toLowerCase())) continue;
      const nextWord = parts[i + 2];
      if (parts[i + 1] !== " " || !nextWord) continue;
      if (i > 0 && parts[i - 1] !== " ") continue;
      if (!/^[A-Za-z]/.test(nextWord)) continue;
      const prevWord = parts[i - 2] || "";
      const canJoinBack =
        /[A-Za-z]$/.test(prevWord) && !WHOLE_WORDS.has(prevWord.toLowerCase().replace(/[^a-z]/g, ""));
      if (canJoinBack) {
        parts[i - 2] = `${prevWord}${piece}${nextWord}`;
        parts[i - 1] = "";
        parts[i] = "";
      } else {
        parts[i] = `${piece}${nextWord}`;
      }
      parts[i + 1] = "";
      parts[i + 2] = "";
      changed = true;
    }
    const next = parts.join("");
    text = next;
    if (!changed) break;
  }
  return text;
}
