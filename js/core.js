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

export const optionLabel = (i, value) => `${"ABCD"[i]}. ${value}`;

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
