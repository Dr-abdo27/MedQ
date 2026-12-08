// Page shell: language switching, page navigation and the mobile sidebar.

import { $, state } from "./core.js";

const translations = {
  ar: {
    student: "طالب",
    dashboard: "الرئيسية",
    subjects: "المواد والمحاضرات",
    quiz: "الاختبارات",
    mistakes: "إجاباتي الخاطئة",
    wrongQuestions: "سؤال خاطئ",
    favorites: "المفضلة",
    progress: "التقدم الدراسي",
    management: "الإدارة",
    admin: "لوحة الإدارة",
    users: "المستخدمين",
    usersDescription: "إدارة صلاحيات المسؤولين والطلاب. البريد الإلكتروني يظهر للمسؤولين فقط.",
    usersAccounts: "حسابات المنصة",
    usersAccountsSub: "المسؤولون في مجموعة مستقلة أعلى القائمة، ثم الطلاب.",
    usersSearch: "بحث بالاسم أو البريد",
    usersSearchPlaceholder: "اكتب الاسم أو البريد الإلكتروني",
    needHelp: "تحتاج مساعدة؟",
    support: "مركز المساعدة والدعم",
    workspace: "مساحة التعلم",
    searchPlaceholder: "ابحث عن سؤال أو مادة...",
    welcomeBack: "مرحبًا بعودتك",
    welcomeTitle: "جاهز تكمل رحلتك في الطب؟",
    welcomeSub: "تابع تقدمك وراجع نقاط الضعف وابدأ اختبارك التالي.",
    startQuiz: "ابدأ اختبارًا جديدًا",
    solvedQuestions: "الأسئلة التي تم حلها",
    thisWeek: "هذا الأسبوع",
    accuracy: "نسبة الإجابات الصحيحة",
    needsReview: "تحتاج إلى مراجعة",
    reviewWeak: "أسئلة في قائمة المراجعة",
    activeSubjects: "المواد النشطة",
    thisSemester: "هذا الفصل الدراسي",
    weeklyActivity: "النشاط الأسبوعي",
    weeklySub: "نظرة عامة على أدائك",
    sat: "السبت",
    sun: "الأحد",
    mon: "الإثنين",
    tue: "الثلاثاء",
    wed: "الأربعاء",
    thu: "الخميس",
    fri: "الجمعة",
    subjectProgress: "تقدم المواد",
    subjectProgressSub: "مستواك في المواد الحالية",
    viewAll: "عرض الكل",
    continueLearning: "أكمل التعلم",
    continueSub: "تابع من حيث توقفت",
    allSubjects: "كل المواد",
    continue: "متابعة",
    quickReview: "مراجعة سريعة",
    quickReviewSub: "لا تترك أخطاءك دون مراجعة",
    mistakesWaiting: "لديك أسئلة تنتظر المراجعة",
    mistakesHint: "راجع الإجابات الصحيحة والتفسيرات من المراجع.",
    reviewMistakes: "مراجعة الإجابات الخاطئة",
    yourLibrary: "مكتبتك الدراسية",
    subjectsTitle: "المواد والمحاضرات",
    subjectsDesc: "اختر مادة للوصول إلى محاضراتها وأسئلتها.",
    semester: "الفصل الدراسي",
    completion: "نسبة الإنجاز",
    viewLectures: "عرض المحاضرات",
    practice: "تدرب واختبر نفسك",
    quizTitle: "الاختبارات",
    quizDesc: "أنشئ اختبارًا يناسب خطتك الدراسية.",
    buildTest: "إنشاء اختبار مخصص",
    buildTestSub: "حدد نطاق الاختبار قبل البدء",
    subject: "المادة",
    lecture: "المحاضرة",
    numberQuestions: "عدد الأسئلة",
    difficulty: "مستوى الصعوبة",
    createTest: "إنشاء الاختبار",
    demoNote: "يتم إنشاء الاختبار من الأسئلة المعتمدة في سمسترك.",
    recentTests: "اختباراتك السابقة",
    recentTestsSub: "يمكنك مراجعة النتيجة أو إعادة المحاولة",
    sampleQuestion: "مثال على شكل السؤال",
    sampleQuestionSub: "المحتوى الطبي يبقى باللغة الإنجليزية دائمًا",
    learnFromErrors: "تعلم من أخطائك",
    mistakesTitle: "إجاباتي الخاطئة",
    mistakesDesc: "اختر مادة لمراجعة الأسئلة التي أجبت عنها بشكل غير صحيح.",
    chooseSubject: "اختر المادة",
    chooseSubjectSub: "ستظهر الأسئلة الخاطئة الخاصة بالمادة المختارة.",
    yourAnswer: "إجابتك",
    correctAnswer: "الإجابة الصحيحة",
    savedForLater: "احتفظ بها للرجوع إليها",
    favoritesTitle: "الأسئلة المفضلة",
    favoritesDesc: "كل الأسئلة التي تحفظها ستجدها هنا.",
    favoritesEmpty: "لم تحفظ أسئلة بعد",
    favoritesEmptySub: "يمكنك الضغط على علامة القلب بجانب أي سؤال لإضافته إلى المفضلة.",
    exploreQuestions: "استكشف الأسئلة",
    performance: "أداؤك بالأرقام",
    progressTitle: "التقدم الدراسي",
    progressDesc: "تابع مستواك وحدد المواد التي تحتاج إلى تركيز أكبر.",
    totalAttempts: "إجمالي المحاولات",
    correctAnswers: "إجابات صحيحة",
    incorrectAnswers: "إجابات خاطئة",
    studyStreak: "أيام الاستمرار",
    keepGoing: "استمر!",
    performanceBySubject: "الأداء حسب المادة",
    performanceBySubjectSub: "نسبة الإجابات الصحيحة في كل مادة",
    adminWorkspace: "مساحة إدارة المنصة",
    adminTitle: "لوحة الإدارة",
    adminDesc: "إدارة المحتوى ومتابعة جودة بنك الأسئلة.",
    registeredStudents: "الطلاب المسجلون",
    publishedQuestions: "الأسئلة المنشورة",
    pendingReview: "بانتظار المراجعة",
    needsApproval: "تحتاج اعتماد المسؤول",
    uploadedBooks: "الكتب المرفوعة",
    mostMissed: "الأسئلة الأكثر خطأً",
    mostMissedSub: "أسئلة تحتاج إلى مراجعة جودة أو شرح",
    contentManagement: "إدارة المحتوى",
    contentManagementSub: "أدوات مبدئية للمسؤول",
    uploadBook: "رفع كتاب PDF",
    uploadHint: "اختر ملف PDF من جهازك لرفعه إلى مكتبة الإدارة.",
    reviewQuestions: "مراجعة الأسئلة المعلقة",
    adminSecurityNote:
      "تُطبق صلاحيات الإدارة من خلال Supabase وRLS. لا تنشر المنصة قبل اختبار حساب الطالب والأدمن.",
    footerNote: "منصة تعليمية طبية",
  },
  en: {
    student: "Student",
    dashboard: "Dashboard",
    subjects: "Subjects & Lectures",
    quiz: "Quizzes",
    mistakes: "Wrong Answers",
    wrongQuestions: "wrong questions",
    favorites: "Favorites",
    progress: "My Progress",
    management: "MANAGEMENT",
    admin: "Admin Panel",
    users: "Users",
    usersDescription:
      "Manage administrator and student access. Email addresses are visible to administrators only.",
    usersAccounts: "Platform accounts",
    usersAccountsSub: "Administrators appear in a separate group above students.",
    usersSearch: "Search by name or email",
    usersSearchPlaceholder: "Enter a name or email address",
    needHelp: "Need help?",
    support: "Help center & support",
    workspace: "Learning workspace",
    searchPlaceholder: "Search questions or subjects...",
    welcomeBack: "WELCOME BACK",
    welcomeTitle: "Ready to continue your medical journey?",
    welcomeSub: "Track progress, review weak areas, and start your next quiz.",
    startQuiz: "Start a new quiz",
    solvedQuestions: "Questions solved",
    thisWeek: "this week",
    accuracy: "Answer accuracy",
    needsReview: "Need review",
    reviewWeak: "Questions in your review list",
    activeSubjects: "Active subjects",
    thisSemester: "This semester",
    weeklyActivity: "Weekly activity",
    weeklySub: "An overview of your performance",
    sat: "Sat",
    sun: "Sun",
    mon: "Mon",
    tue: "Tue",
    wed: "Wed",
    thu: "Thu",
    fri: "Fri",
    subjectProgress: "Subject progress",
    subjectProgressSub: "Your current subject performance",
    viewAll: "View all",
    continueLearning: "Continue learning",
    continueSub: "Pick up where you left off",
    allSubjects: "All subjects",
    continue: "Continue",
    quickReview: "Quick review",
    quickReviewSub: "Do not leave mistakes unreviewed",
    mistakesWaiting: "You have questions waiting for review",
    mistakesHint: "Review correct answers and textbook explanations.",
    reviewMistakes: "Review wrong answers",
    yourLibrary: "YOUR STUDY LIBRARY",
    subjectsTitle: "Subjects & Lectures",
    subjectsDesc: "Choose a subject to access its lectures and questions.",
    semester: "Semester",
    completion: "Completion",
    viewLectures: "View lectures",
    practice: "PRACTICE & TEST YOURSELF",
    quizTitle: "Quizzes",
    quizDesc: "Create a quiz that fits your study plan.",
    buildTest: "Build a custom quiz",
    buildTestSub: "Set your quiz scope before starting",
    subject: "Subject",
    lecture: "Lecture",
    numberQuestions: "Number of questions",
    difficulty: "Difficulty",
    createTest: "Create quiz",
    demoNote: "The exam is generated from approved questions in your semester.",
    recentTests: "Recent quizzes",
    recentTestsSub: "Review your score or try again",
    sampleQuestion: "Question preview",
    sampleQuestionSub: "Medical content always remains in English",
    learnFromErrors: "LEARN FROM YOUR MISTAKES",
    mistakesTitle: "Wrong Answers",
    mistakesDesc: "Choose a subject to review questions you previously answered incorrectly.",
    chooseSubject: "Choose a subject",
    chooseSubjectSub: "Wrong answers from the selected subject will appear here.",
    yourAnswer: "Your answer",
    correctAnswer: "Correct answer",
    savedForLater: "SAVED FOR LATER",
    favoritesTitle: "Favorite Questions",
    favoritesDesc: "All questions you save will appear here.",
    favoritesEmpty: "No saved questions yet",
    favoritesEmptySub: "Tap the heart icon beside a question to add it to favorites.",
    exploreQuestions: "Explore questions",
    performance: "YOUR PERFORMANCE",
    progressTitle: "My Progress",
    progressDesc: "Track your performance and identify subjects that need more focus.",
    totalAttempts: "Total attempts",
    correctAnswers: "Correct answers",
    incorrectAnswers: "Incorrect answers",
    studyStreak: "Study streak",
    keepGoing: "Keep it up!",
    performanceBySubject: "Performance by subject",
    performanceBySubjectSub: "Correct answer rate in each subject",
    adminWorkspace: "ADMIN WORKSPACE",
    adminTitle: "Admin Panel",
    adminDesc: "Manage content and monitor question-bank quality.",
    registeredStudents: "Registered students",
    publishedQuestions: "Published questions",
    pendingReview: "Pending review",
    needsApproval: "Require admin approval",
    uploadedBooks: "Uploaded books",
    mostMissed: "Most-missed questions",
    mostMissedSub: "Questions that may need quality or explanation review",
    contentManagement: "Content management",
    contentManagementSub: "Initial admin tools",
    uploadBook: "Upload a PDF book",
    uploadHint: "Choose a PDF file to upload to the admin library.",
    reviewQuestions: "Review pending questions",
    adminSecurityNote:
      "Admin permissions are enforced by Supabase RLS. Test both student and admin accounts before public launch.",
    footerNote: "Medical learning platform",
  },
};

const pageTitles = {
  dashboard: "dashboard",
  subjects: "subjectsTitle",
  quiz: "quizTitle",
  mistakes: "mistakesTitle",
  favorites: "favoritesTitle",
  progress: "progressTitle",
  admin: "adminTitle",
  users: "users",
};

export function setLanguage(lang) {
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === "ar" ? "rtl" : "ltr";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (translations[lang][key]) el.textContent = translations[lang][key];
  });
  document.querySelectorAll("[data-placeholder]").forEach((el) => {
    const key = el.dataset.placeholder;
    el.placeholder = translations[lang][key] || "";
  });
  const select = $("language");
  if (select) select.value = lang;
  localStorage.setItem("medq-language", lang);
}

// Single navigation entry point: shows one page, keeps the sidebar in sync and
// blocks the admin screens for students.
export function showPage(name, options = {}) {
  if ((name === "admin" || name === "users") && !state.currentUserIsAdmin) {
    const lang = document.documentElement.lang;
    alert(
      lang === "ar"
        ? "ليس لديك صلاحية الوصول إلى لوحة الإدارة."
        : "You are not authorized to access the admin panel.",
    );
    return;
  }
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  $("page-" + name)?.classList.add("active");
  document
    .querySelectorAll(".nav-link")
    .forEach((b) => b.classList.toggle("active", b.dataset.page === name));
  // Opening a lesson keeps the subjects title in the breadcrumb.
  if (options.updateTitle !== false) {
    const title = $("pageTitle");
    const lang = document.documentElement.lang;
    if (title) title.textContent = translations[lang]?.[pageTitles[name]] || name;
  }
  closeSidebar();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

let backdrop = null;
let bodyLocked = false;
const mobileQuery = window.matchMedia("(max-width: 760px)");

function setSidebar(open) {
  const sidebar = $("sidebar");
  const toggle = $("mobileMenu");
  if (!sidebar || !toggle) return;
  open = Boolean(open && mobileQuery.matches);
  if (open) {
    if (!bodyLocked) {
      // Lock the page without fixing the body: a fixed body made the mobile
      // viewport jump and leave a ghost trail when the drawer closed.
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      bodyLocked = true;
    }
    if (!backdrop) {
      backdrop = document.createElement("button");
      backdrop.type = "button";
      backdrop.className = "mobile-sidebar-backdrop";
      backdrop.setAttribute("aria-label", "إغلاق القائمة الجانبية");
      backdrop.addEventListener("click", () => setSidebar(false));
      document.body.appendChild(backdrop);
    }
    sidebar.classList.add("open");
    document.body.classList.add("mobile-sidebar-open");
    sidebar.setAttribute("aria-hidden", "false");
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "إغلاق القائمة الجانبية");
    $("sidebarClose")?.focus({ preventScroll: true });
    return;
  }
  sidebar.classList.remove("open");
  document.body.classList.remove("mobile-sidebar-open");
  sidebar.setAttribute("aria-hidden", mobileQuery.matches ? "true" : "false");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", "فتح القائمة الجانبية");
  if (backdrop) {
    backdrop.remove();
    backdrop = null;
  }
  if (bodyLocked) {
    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";
    bodyLocked = false;
  }
}

function closeSidebar() {
  setSidebar(false);
}

export function initShell() {
  setLanguage(localStorage.getItem("medq-language") || "ar");

  document
    .querySelectorAll(".nav-link")
    .forEach((b) => b.addEventListener("click", () => showPage(b.dataset.page)));
  document
    .querySelectorAll("[data-go]")
    .forEach((b) => b.addEventListener("click", () => showPage(b.dataset.go)));
  $("language")?.addEventListener("change", (e) => setLanguage(e.target.value));

  const mobileToggle = $("mobileMenu");
  mobileToggle?.setAttribute("aria-controls", "sidebar");
  mobileToggle?.setAttribute("aria-expanded", "false");
  mobileToggle?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setSidebar(!document.body.classList.contains("mobile-sidebar-open"));
  });
  $("sidebarClose")?.addEventListener("click", (event) => {
    event.preventDefault();
    setSidebar(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.body.classList.contains("mobile-sidebar-open")) {
      setSidebar(false);
      mobileToggle?.focus({ preventScroll: true });
    }
  });
  const onBreakpointChange = () => setSidebar(false);
  if (mobileQuery.addEventListener) mobileQuery.addEventListener("change", onBreakpointChange);
  else mobileQuery.addListener(onBreakpointChange);
  setSidebar(false);

  const desktopToggle = $("desktopSidebarToggle");
  desktopToggle?.addEventListener("click", () => {
    const collapsed = document.body.classList.toggle("sidebar-collapsed");
    desktopToggle.setAttribute("aria-label", collapsed ? "إظهار القائمة الجانبية" : "إخفاء القائمة الجانبية");
    desktopToggle.setAttribute("aria-expanded", String(!collapsed));
  });

  $("globalSearch")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.value.trim()) {
      showPage("quiz");
      document.querySelector(".live-question-list")?.scrollIntoView({ behavior: "smooth" });
    }
  });
}

// Registers the service worker so the site installs as an app and keeps the
// shell available offline.
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () =>
    navigator.serviceWorker
      .register("./service-worker.js")
      .catch((error) => console.warn("PWA service worker:", error)),
  );
}

// "Install MedQ" button used by both sign-in screens.
export function setupInstallButton(button) {
  if (!button) return;
  let deferredPrompt = null;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
  });
  if (window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone) {
    button.textContent = "MedQ مثبت بالفعل";
    button.disabled = true;
    return;
  }
  button.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      return;
    }
    if (isIOS) {
      alert(
        "لتثبيت MedQ على iPhone أو iPad: اضغط زر المشاركة في Safari، ثم اختر Add to Home Screen (إضافة إلى الشاشة الرئيسية).",
      );
      return;
    }
    alert(
      "إذا لم يظهر خيار التثبيت الآن، افتح الموقع من Chrome أو المتصفح المدعوم، ثم افتح قائمة المتصفح واختر تثبيت التطبيق أو Add to Home screen.",
    );
  });
}
