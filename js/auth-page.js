// Standalone sign-in page (auth.html). The app shows the same form inline;
// this page is used for direct links and password-reset redirects.

import { db } from "./config.js";
import { registerServiceWorker, setupInstallButton } from "./ui.js";

setupInstallButton(document.getElementById("authInstallButton"));
registerServiceWorker();

const form = document.getElementById("authForm");
const nameWrap = document.getElementById("nameWrap");
const semesterWrap = document.getElementById("semesterWrap");
const inviteWrap = document.getElementById("inviteWrap");
const inviteCode = document.getElementById("inviteCode");
const semester = document.getElementById("semesterId");
const message = document.getElementById("authMessage");
const loginTab = document.getElementById("loginTab");
const signupTab = document.getElementById("signupTab");
const nameInput = document.getElementById("fullName");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const submit = document.getElementById("submitButton");
let mode = "login";

// The sign-in page follows the language the student already chose in the app,
// instead of dropping an English session onto an Arabic login screen.
const AUTH_TEXT = {
  ar: {
    docTitle: "MedQ | تسجيل الدخول",
    brandSub: "منصة التعلم الطبي",
    eyebrow: "التعلم الطبي",
    loginTitle: "مرحبًا بعودتك",
    loginSubtitle: "سجّل الدخول لمتابعة تقدمك الدراسي.",
    signupTitle: "إنشاء حساب طالب",
    signupSubtitle: "اختر السمستر المرتبط بحسابك. لن تتمكن من تغيير السمستر بنفسك.",
    loginTab: "تسجيل الدخول",
    signupTab: "إنشاء حساب",
    nameLabel: "الاسم الكامل",
    namePlaceholder: "اكتب اسمك",
    inviteLabel: "كود الانضمام",
    invitePlaceholder: "أدخل كود الدعوة",
    semesterLabel: "السمستر الدراسي",
    semesterPlaceholder: "اختر السمستر",
    emailLabel: "البريد الإلكتروني",
    passwordLabel: "كلمة المرور",
    passwordPlaceholder: "8 أحرف على الأقل",
    submitLogin: "تسجيل الدخول",
    submitSignup: "إنشاء الحساب",
    install: "تثبيت MedQ على الهاتف",
    foot: "حسابك مرتبط بسمستر واحد. استعادة كلمة المرور متاحة عبر البريد الإلكتروني.",
    backLink: "العودة إلى معاينة الموقع",
    forgot: "نسيت كلمة المرور؟",
    working: "جارٍ تنفيذ الطلب...",
    resetSent: "إذا كان البريد مسجلًا، ستصلك رسالة لاستعادة كلمة المرور.",
    created: "تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلًا في Supabase، أكّد بريدك ثم سجّل الدخول.",
    noDb: "تعذر الاتصال بقاعدة البيانات. راجع إعدادات Supabase.",
    needName: "اكتب الاسم الكامل.",
    needInvite: "أدخل كود الانضمام الذي حصلت عليه من الإدارة.",
    needSemester: "اختر واحدًا من السمسترات العشرة.",
    generic: "حدث خطأ غير متوقع.",
    forgotNoEmail: "لاستعادة كلمة المرور اكتب بريدك في النموذج ثم اضغط الرابط مرة أخرى، أو أكمل الاستعادة من صفحة الاستعادة.",
  },
  en: {
    docTitle: "MedQ | Sign in",
    brandSub: "Medical Learning Platform",
    eyebrow: "MEDICAL LEARNING",
    loginTitle: "Welcome back",
    loginSubtitle: "Sign in to follow your study progress.",
    signupTitle: "Create a student account",
    signupSubtitle: "Choose the semester linked to your account. You cannot change it yourself later.",
    loginTab: "Sign in",
    signupTab: "Create account",
    nameLabel: "Full name",
    namePlaceholder: "Type your name",
    inviteLabel: "Invitation code",
    invitePlaceholder: "Enter the invitation code",
    semesterLabel: "Semester",
    semesterPlaceholder: "Choose a semester",
    emailLabel: "Email",
    passwordLabel: "Password",
    passwordPlaceholder: "8 characters at least",
    submitLogin: "Sign in",
    submitSignup: "Create account",
    install: "Install MedQ on your phone",
    foot: "Your account belongs to one semester. Password recovery is available by email.",
    backLink: "Back to the site preview",
    forgot: "Forgot your password?",
    working: "Sending the request...",
    resetSent: "If the address is registered, a recovery email is on its way.",
    created: "Account created. If email confirmation is on in Supabase, confirm your email then sign in.",
    noDb: "Could not reach the database. Check the Supabase settings.",
    needName: "Type your full name.",
    needInvite: "Enter the invitation code you received from the administration.",
    needSemester: "Choose one of the ten semesters.",
    generic: "Something went wrong.",
    forgotNoEmail: "To recover your password, type your email in the form and press the link again, or finish the recovery on the recovery page.",
  },
};
const authLang = localStorage.getItem("medq-language") === "en" ? "en" : "ar";
const L = (key) => AUTH_TEXT[authLang][key] || AUTH_TEXT.ar[key] || "";

function applyAuthLanguage() {
  document.documentElement.lang = authLang;
  document.documentElement.dir = authLang === "ar" ? "rtl" : "ltr";
  document.title = L("docTitle");
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el && value) el.textContent = value;
  };
  setText("authBrandSub", L("brandSub"));
  setText("authEyebrow", L("eyebrow"));
  setText("loginTab", L("loginTab"));
  setText("signupTab", L("signupTab"));
  setText("nameLabel", L("nameLabel"));
  setText("inviteLabel", L("inviteLabel"));
  setText("semesterLabel", L("semesterLabel"));
  setText("emailLabel", L("emailLabel"));
  setText("passwordLabel", L("passwordLabel"));
  setText("authInstallButton", L("install"));
  setText("authFoot", L("foot"));
  setText("authBackLink", L("backLink"));
  const placeholder = (id, value) => {
    const el = document.getElementById(id);
    if (el && value) el.placeholder = value;
  };
  placeholder("fullName", L("namePlaceholder"));
  placeholder("inviteCode", L("invitePlaceholder"));
  placeholder("password", L("passwordPlaceholder"));
  const semesterFirst = document.querySelector("#semesterId option[value='']");
  if (semesterFirst) semesterFirst.textContent = L("semesterPlaceholder");
  setMode(mode);
}

const say = (text, ok = false) => {
  message.textContent = text;
  message.className = "message" + (ok ? " success" : "");
};

function setMode(next) {
  mode = next;
  const signup = mode === "signup";
  nameWrap.hidden = !signup;
  semesterWrap.hidden = !signup;
  inviteWrap.hidden = !signup;
  inviteCode.required = signup;
  nameInput.required = signup;
  semester.required = signup;
  loginTab.classList.toggle("active", !signup);
  signupTab.classList.toggle("active", signup);
  document.getElementById("authTitle").textContent = signup ? L("signupTitle") : L("loginTitle");
  document.getElementById("authSubtitle").textContent = signup ? L("signupSubtitle") : L("loginSubtitle");
  submit.textContent = signup ? L("submitSignup") : L("submitLogin");
  say("");
}

if (!db) {
  say(L("noDb"));
} else {
  loginTab.addEventListener("click", () => setMode("login"));
  signupTab.addEventListener("click", () => setMode("signup"));

  const forgot = document.createElement("button");
  forgot.type = "button";
  forgot.className = "forgot-link";
  forgot.textContent = L("forgot");
  form.insertBefore(forgot, submit);
  forgot.addEventListener("click", async () => {
    const email = emailInput.value.trim();
    if (!email) {
      // Nothing to send to yet: open the recovery form instead of a dead end.
      window.location.href = "reset-password.html";
      return;
    }
    forgot.disabled = true;
    const { error } = await db.auth.resetPasswordForEmail(email, {
      redirectTo: new URL("reset-password.html", window.location.href).href,
    });
    say(error ? error.message : L("resetSent"), !error);
    forgot.disabled = false;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    say(L("working"));
    try {
      const email = emailInput.value.trim();
      const password = passwordInput.value;
      if (mode === "signup") {
        const fullName = nameInput.value.trim();
        const semesterId = Number(semester.value);
        const invitationCode = inviteCode.value.trim().toUpperCase();
        if (!fullName) throw new Error(L("needName"));
        if (!invitationCode) throw new Error(L("needInvite"));
        if (!Number.isInteger(semesterId) || semesterId < 1 || semesterId > 10)
          throw new Error(L("needSemester"));
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName, semester_id: semesterId, invitation_code: invitationCode },
          },
        });
        if (error) throw error;
        if (data.session) {
          location.replace("index.html");
          return;
        }
        say(L("created"), true);
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        location.replace("index.html");
      }
    } catch (error) {
      say(error.message || L("generic"));
    } finally {
      submit.disabled = false;
    }
  });
}

applyAuthLanguage();
