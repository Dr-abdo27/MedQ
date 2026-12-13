// Client-side request shaping for Supabase. Nothing here touches the schema,
// the policies or the RPC bodies; it only decides how often the browser asks.
//
//  - One session read. auth.getSession() answers from the stored session;
//    auth.getUser() is a network call to /auth/v1/user. Everything that only
//    needs the id now uses the session, and getUser() stays where the answer
//    must be fresh for an admin action.
//  - One shared profile and role read per app open, instead of one per screen.
//  - A catalog cache (memory + localStorage, keyed by user and semester) that
//    paints the last known catalog at once and refreshes quietly behind it.
//  - singleFlight: an identical request already in the air is joined, not
//    repeated.
//  - A short cache for two cheap counts that do not change minute to minute.
//
// Never cached, on purpose: submitting an answer, submitting an exam, the exam
// review, the spaced-repetition queue and a lesson's saved progress. Those
// decide what is graded and what the student sees next, so they read live.

import { db } from "./config.js";

const PREFIX = "medq-cache:";

// The catalog holds subjects and lectures: the same rows all day, so it lives
// as long as the offline lesson cache does. The background refresh runs once at
// the start of a visit and then not again for an hour, so moving between
// screens never costs a request.
export const CATALOG_TTL = 24 * 60 * 60 * 1000;
export const CATALOG_MIN_AGE = 24 * 60 * 60 * 1000;
// The profile row is one small row: a day is fine, and saving it drops the
// cached copy immediately.
export const PROFILE_TTL = 24 * 60 * 60 * 1000;
// A promotion or a demotion should not linger in the interface, so the role
// keeps its own shorter life even though the profile row lives an hour.
export const ROLE_TTL = 10 * 60 * 1000;
// Two cheap counts that must stay honest for approvals and invitations.
export const COUNT_TTL = 60 * 1000;
export const ADMIN_USERS_TTL = 60 * 1000;

const memory = new Map();
const inFlight = new Map();
let sessionUserId = null;
let sessionRead = null;

export function singleFlight(key, run) {
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = Promise.resolve()
    .then(run)
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

export async function currentUserId() {
  if (sessionUserId) return sessionUserId;
  if (!sessionRead) {
    sessionRead = db.auth
      .getSession()
      .then(({ data }) => {
        sessionUserId = data?.session?.user?.id || null;
        return sessionUserId;
      })
      .catch(() => null);
  }
  return sessionRead;
}

export function cacheKey(...parts) {
  return PREFIX + parts.filter((part) => part !== undefined && part !== null && part !== "").join(":");
}

export function cacheAge(key) {
  const item = memory.get(key);
  if (item) return Date.now() - item.savedAt;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return Infinity;
    const stored = JSON.parse(raw);
    return stored?.savedAt ? Date.now() - stored.savedAt : Infinity;
  } catch (_) {
    return Infinity;
  }
}

export function cacheGet(key, ttl) {
  const item = memory.get(key);
  if (item) {
    if (Date.now() - item.savedAt < ttl) return item.value;
    memory.delete(key);
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored.savedAt !== "number") return null;
    if (Date.now() - stored.savedAt >= ttl) {
      localStorage.removeItem(key);
      return null;
    }
    memory.set(key, stored);
    return stored.value;
  } catch (_) {
    return null;
  }
}

// The last copy even after its time is up: a screen paints from it while the
// fresh rows are already on their way.
export function cachePeek(key) {
  const item = memory.get(key);
  if (item) return item.value;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored.savedAt !== "number") return null;
    memory.set(key, stored);
    return stored.value;
  } catch (_) {
    return null;
  }
}

export function cachePut(key, value) {
  const stored = { savedAt: Date.now(), value };
  memory.set(key, stored);
  try {
    localStorage.setItem(key, JSON.stringify(stored));
  } catch (_) {
    // A full or blocked storage only costs the next visit its head start.
  }
}

// Drops every cached entry whose key mentions `fragment` (all of them when it
// is omitted): used on logout, on a semester switch and after an admin edit.
export function cacheDrop(fragment) {
  const matches = (key) => key.startsWith(PREFIX) && (!fragment || key.includes(fragment));
  [...memory.keys()].filter(matches).forEach((key) => memory.delete(key));
  try {
    Object.keys(localStorage)
      .filter(matches)
      .forEach((key) => localStorage.removeItem(key));
  } catch (_) {}
}

export function clearUserCaches() {
  memory.clear();
  inFlight.clear();
  sessionUserId = null;
  sessionRead = null;
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX) || key.startsWith("medq-favorite-ids:"))
      .forEach((key) => localStorage.removeItem(key));
  } catch (_) {}
}

export function forgetProfile() {
  cacheDrop("profile");
  cacheDrop("role");
}

export async function getMyProfile() {
  const userId = await currentUserId();
  if (!userId) return null;
  const key = cacheKey("profile", userId);
  const cached = cacheGet(key, PROFILE_TTL);
  if (cached) return cached;
  return singleFlight("profile:" + userId, async () => {
    const { data } = await db
      .from("profiles")
      .select("full_name,preferred_language,semester_id,avatar_path")
      .eq("id", userId)
      .maybeSingle();
    if (data) cachePut(key, data);
    return data || null;
  });
}

export async function getMyRole() {
  const userId = await currentUserId();
  if (!userId) return false;
  const key = cacheKey("role", userId);
  const cached = cacheGet(key, ROLE_TTL);
  if (cached !== null) return cached;
  return singleFlight("role:" + userId, async () => {
    const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
    if (error) throw error;
    const admin = (data || []).some((row) => row.role === "admin");
    cachePut(key, admin);
    return admin;
  });
}

// The admin user list, shared by the two places that ask for it while the admin
// panel opens. Short lived, and dropped after a change that edits the list.
export async function getAdminUsers() {
  const userId = await currentUserId();
  const key = cacheKey("admin-users", userId);
  const cached = cacheGet(key, ADMIN_USERS_TTL);
  if (cached) return { data: cached, error: null };
  return singleFlight("admin-users:" + userId, async () => {
    const { data, error } = await db.rpc("admin_list_users");
    if (!error) cachePut(key, data || []);
    return { data, error };
  });
}
