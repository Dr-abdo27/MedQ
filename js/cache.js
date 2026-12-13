// Lesson cache. Keeps the questions of a lesson and the student's answers in
// memory, plus a 12 hour copy in IndexedDB, so moving between screens does not
// re-read the same rows. Only question text and options are stored, never keys.

export const LESSON_CACHE_TTL = 12 * 60 * 60 * 1000;

export function openMedQCache() {
  return new Promise((resolve) => {
    if (!("indexedDB" in window)) return resolve(null);
    const request = indexedDB.open("MedQLocalCache", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("lessonQuestions"))
        request.result.createObjectStore("lessonQuestions", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export async function getPersistentLesson(key) {
  const storeDb = await openMedQCache();
  if (!storeDb) return null;
  return new Promise((resolve) => {
    const request = storeDb
      .transaction("lessonQuestions", "readonly")
      .objectStore("lessonQuestions")
      .get(key);
    request.onsuccess = () => {
      const item = request.result;
      resolve(item && Date.now() - item.savedAt < LESSON_CACHE_TTL ? item.rows : null);
    };
    request.onerror = () => resolve(null);
  });
}

export async function savePersistentLesson(key, rows) {
  const storeDb = await openMedQCache();
  if (!storeDb) return;
  try {
    storeDb
      .transaction("lessonQuestions", "readwrite")
      .objectStore("lessonQuestions")
      .put({ key, rows, savedAt: Date.now() });
  } catch (_) {}
}

// Signing out takes the offline lesson copy with it; the next account starts
// with an empty store instead of someone else's rows.
export function clearLessonCache() {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase("MedQLocalCache");
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    } catch (_) {
      resolve();
    }
  });
}
