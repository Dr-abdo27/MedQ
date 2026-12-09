// Sign-in screen shown inside index.html until a Supabase session exists.
// auth.html is the standalone version of the same form.

import { db } from "./config.js";
import { state, t } from "./core.js";
import { registerServiceWorker, setupInstallButton } from "./ui.js";

let screen = null;
let mode = "login";
let handling = false;
let shell = null;

function buildScreen() {
  const node = document.createElement("section");
  node.id = "medq-auth-screen";
  node.dir = document.documentElement.dir || "rtl";
  node.innerHTML = `
    <div id="medq-auth-card">
      <div style="font-size:13px;letter-spacing:3px;color:#5de0d0;margin-bottom:12px">MEDICAL LEARNING PLATFORM</div>
      <h1>MedQ</h1>
      <button id="medq-install-app" type="button" style="width:100%;margin:8px 0 14px;padding:11px;border:1px solid #4d8d99;border-radius:10px;background:#173b52;color:#dffaf5;cursor:pointer;font-weight:700">تثبيت MedQ على الهاتف</button>
      <p id="medq-auth-subtitle">سجّل الدخول للمتابعة إلى منصة التعلم الطبي.</p>
      <form id="medq-auth-form">
        <div id="medq-name-wrap" hidden>
          <label for="medq-full-name">الاسم الكامل</label>
          <input id="medq-full-name" type="text" autocomplete="name" />
        </div>
        <div id="medq-invite-wrap" hidden><label for="medq-invite-code">كود الانضمام</label><input id="medq-invite-code" type="text" autocomplete="off" /></div>
        <div id="medq-semester-wrap" hidden>
          <label for="medq-semester">السمستر الدراسي</label>
          <select id="medq-semester" style="box-sizing:border-box;width:100%;padding:13px;border-radius:10px;border:1px solid #36516d;background:#091a2d;color:white">
            <option value="">اختر السمستر</option>
            ${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}">Semester ${i + 1}</option>`).join("")}
          </select>
        </div>
        <label for="medq-email">البريد الإلكتروني</label>
        <input id="medq-email" type="email" autocomplete="email" required />
        <label for="medq-password">كلمة المرور</label>
        <input id="medq-password" type="password" autocomplete="current-password" minlength="8" required />
        <button id="medq-auth-submit" type="submit">تسجيل الدخول</button>
        <button id="medq-forgot" type="button">نسيت كلمة المرور؟</button>
      </form>
      <button id="medq-auth-toggle" type="button">إنشاء حساب طالب جديد</button>
      <div id="medq-auth-message" role="status" aria-live="polite"></div>
    </div>`;
  document.body.insertBefore(node, document.body.firstChild);
  return node;
}

function message(text, isError = false) {
  const node = screen.querySelector("#medq-auth-message");
  node.textContent = text;
  node.style.color = isError ? "#ff9b9b" : "#f5c66a";
}

function setMode(next) {
  mode = next;
  const signup = mode === "signup";
  const nameWrap = screen.querySelector("#medq-name-wrap");
  const semesterWrap = screen.querySelector("#medq-semester-wrap");
  const inviteWrap = screen.querySelector("#medq-invite-wrap");
  const nameInput = screen.querySelector("#medq-full-name");
  const semesterInput = screen.querySelector("#medq-semester");
  const inviteInput = screen.querySelector("#medq-invite-code");
  const passwordInput = screen.querySelector("#medq-password");
  const submitButton = screen.querySelector("#medq-auth-submit");
  const toggleButton = screen.querySelector("#medq-auth-toggle");
  const forgotButton = screen.querySelector("#medq-forgot");
  const subtitle = screen.querySelector("#medq-auth-subtitle");
  nameWrap.hidden = !signup;
  semesterWrap.hidden = !signup;
  inviteWrap.hidden = !signup;
  inviteInput.required = signup;
  nameInput.required = signup;
  semesterInput.required = signup;
  forgotButton.hidden = signup;
  passwordInput.autocomplete = signup ? "new-password" : "current-password";
  submitButton.textContent = signup ? "إنشاء الحساب" : "تسجيل الدخول";
  toggleButton.textContent = signup ? "لديك حساب بالفعل؟ تسجيل الدخول" : "إنشاء حساب طالب جديد";
  subtitle.textContent = signup
    ? "أنشئ حساب طالب جديدًا للبدء في استخدام MedQ."
    : "سجّل الدخول للمتابعة إلى منصة التعلم الطبي.";
  message("");
}

async function loadProfileAndRole(user) {
  const [{ data: profile }, { data: roleRow, error: roleError }] = await Promise.all([
    db
      .from("profiles")
      .select("full_name,preferred_language,semester_id,avatar_path")
      .eq("id", user.id)
      .maybeSingle(),
    db.from("user_roles").select("role").eq("user_id", user.id),
  ]);
  if (roleError) throw new Error("تعذر التحقق من صلاحيات الحساب. تأكد من تنفيذ سياسات قاعدة البيانات.");

  state.currentUserIsAdmin = (roleRow || []).some((row) => row.role === "admin");

  const displayName = profile?.full_name || user.user_metadata?.full_name || "Student";
  const initial = (displayName.trim()[0] || "S").toUpperCase();
  const nameNode = document.getElementById("profileName");
  const emailNode = document.getElementById("profileEmail");
  const avatarNode = document.getElementById("profileAvatar");
  const topAvatarNode = document.querySelector(".top-actions .avatar.small");
  if (nameNode) nameNode.textContent = displayName;
  if (emailNode) emailNode.textContent = user.email || "";
  if (avatarNode) avatarNode.textContent = initial;
  if (topAvatarNode) topAvatarNode.textContent = initial;
  if (profile?.avatar_path && avatarNode) {
    const { data: avatarData } = await db.storage
      .from("medq-avatars")
      .createSignedUrl(profile.avatar_path, 3600);
    if (avatarData?.signedUrl) {
      avatarNode.innerHTML = `<img src="${avatarData.signedUrl}" alt="Profile avatar">`;
      if (topAvatarNode) topAvatarNode.innerHTML = `<img src="${avatarData.signedUrl}" alt="Profile avatar">`;
    }
  }

  const adminLink = document.querySelector('.nav-link[data-page="admin"]');
  const usersLink = document.querySelector('.nav-link[data-page="users"]');
  if (adminLink) adminLink.hidden = !state.currentUserIsAdmin;
  if (usersLink) usersLink.hidden = !state.currentUserIsAdmin;
  // A student has nothing under the "الإدارة" heading, so it stays hidden too.
  const managementCaption = document.querySelector(".nav-caption");
  if (managementCaption) managementCaption.hidden = !state.currentUserIsAdmin;

  screen.style.display = "none";
  shell.style.display = "";
  screen.remove();
  addLogoutButton();
}

function showScreen(text) {
  if (!screen.isConnected) document.body.insertBefore(screen, document.body.firstChild);
  screen.style.display = "grid";
  setMode("login");
  if (text) message(text);
}

function addLogoutButton() {
  if (document.getElementById("medq-logout")) return;
  const actions = document.querySelector(".top-actions");
  if (!actions) return;
  const button = document.createElement("button");
  button.id = "medq-logout";
  button.type = "button";
  button.textContent = t("تسجيل الخروج", "Sign out");
  button.addEventListener("click", async () => {
    button.disabled = true;
    const { error } = await db.auth.signOut();
    if (error) {
      button.disabled = false;
      alert("تعذر تسجيل الخروج: " + error.message);
      return;
    }
    state.currentUserIsAdmin = false;
    shell.style.display = "none";
    button.remove();
    showScreen("تم تسجيل الخروج.");
  });
  actions.appendChild(button);
}

async function handleSubmit(event) {
  event.preventDefault();
  if (handling) return;
  handling = true;
  const submitButton = screen.querySelector("#medq-auth-submit");
  const emailInput = screen.querySelector("#medq-email");
  const passwordInput = screen.querySelector("#medq-password");
  submitButton.disabled = true;
  submitButton.textContent = "يرجى الانتظار...";
  message("");

  try {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (mode === "signup") {
      const fullName = screen.querySelector("#medq-full-name").value.trim();
      const semesterId = Number(screen.querySelector("#medq-semester").value);
      const inviteCode = screen.querySelector("#medq-invite-code").value.trim().toUpperCase();
      if (!inviteCode) throw new Error("أدخل كود الانضمام الذي حصلت عليه من الإدارة.");
      if (!fullName) throw new Error("اكتب الاسم الكامل.");
      if (!Number.isInteger(semesterId) || semesterId < 1 || semesterId > 10)
        throw new Error("اختر السمستر الدراسي.");
      const { data, error } = await db.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName, semester_number: semesterId, invitation_code: inviteCode } },
      });
      if (error) throw error;
      if (data.session && data.user) {
        // The profile row itself is created by a database trigger.
        await db.from("profiles").update({ full_name: fullName }).eq("id", data.user.id);
        await loadProfileAndRole(data.user);
      } else {
        message("تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلًا في Supabase، أكّد بريدك أولًا ثم سجّل الدخول.");
        setMode("login");
      }
    } else {
      const { data, error } = await db.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await loadProfileAndRole(data.user);
    }
  } catch (error) {
    message(error.message || "حدث خطأ أثناء تنفيذ الطلب.", true);
  } finally {
    handling = false;
    submitButton.disabled = false;
    if (screen.isConnected) submitButton.textContent = mode === "signup" ? "إنشاء الحساب" : "تسجيل الدخول";
  }
}

async function restoreSession() {
  try {
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (data.session?.user) await loadProfileAndRole(data.session.user);
    else screen.style.display = "grid";
  } catch (error) {
    screen.style.display = "grid";
    message(error.message || "تعذر استعادة جلسة الدخول.", true);
  }
}

export function initAuthGate() {
  shell = document.querySelector(".app-shell");
  if (!db || !shell) {
    document.body.insertAdjacentHTML(
      "afterbegin",
      '<div style="padding:20px;font-family:Arial;color:#b42318">MedQ connection is not configured. Check supabase-config.js and make sure the Supabase CDN script loads.</div>',
    );
    if (shell) shell.style.display = "none";
    return;
  }

  state.currentUserIsAdmin = false;
  shell.style.display = "none";
  screen = buildScreen();

  setupInstallButton(screen.querySelector("#medq-install-app"));
  registerServiceWorker();

  // Login mode first, so the hidden signup fields are never required on submit.
  setMode("login");

  const emailInput = screen.querySelector("#medq-email");
  screen
    .querySelector("#medq-auth-toggle")
    .addEventListener("click", () => setMode(mode === "login" ? "signup" : "login"));

  screen.querySelector("#medq-forgot").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const email = emailInput.value.trim();
    if (!email) {
      message("اكتب بريدك الإلكتروني أولًا.", true);
      return;
    }
    button.disabled = true;
    const redirectTo = new URL("reset-password.html", window.location.href).href;
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo });
    message(error ? error.message : "إذا كان البريد مسجلًا، ستصلك رسالة لاستعادة كلمة المرور.");
    button.disabled = false;
  });

  screen.querySelector("#medq-auth-form").addEventListener("submit", handleSubmit);

  db.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      state.currentUserIsAdmin = false;
      shell.style.display = "none";
      if (!screen.isConnected) document.body.insertBefore(screen, document.body.firstChild);
      screen.style.display = "grid";
      setMode("login");
    }
  });

  restoreSession();
}
