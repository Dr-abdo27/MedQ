// Page shell: language switching, page navigation and the mobile sidebar.

import { $, esc, isSubjectWidePastLecture, state, t } from "./core.js";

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
    // The rest of the sidebar, the profile page, lesson practice, past-year
    // questions and the exam builder.
    practiceNav: "التدريب على الدروس",
    previousYearsNav: "أسئلة السنوات السابقة",
    profileNav: "الملف الشخصي",
    logout: "تسجيل الخروج",
    practiceTitle: "التدريب على الدروس",
    previousYearsTitle: "أسئلة السنوات السابقة",
    profileTitle: "الملف الشخصي",
    practiceEyebrow: "تدرّب بعد كل درس",
    practiceDesc: "اختر المادة والدرس، ثم أجب عن الأسئلة. ستظهر الإجابة الصحيحة والشرح بعد اختيارك.",
    showAllQuestions: "عرض جميع الأسئلة",
    redoLesson: "↻ حل مرة أخرى",
    pastEyebrow: "أسئلة امتحانات سابقة",
    pastDesc: "تدرّب على الأسئلة المصنفة كأسئلة سنوات سابقة، مع ظهور التصحيح بعد اختيار الإجابة.",
    showPastQuestions: "عرض أسئلة السنوات السابقة",
    accountSettings: "إعدادات الحساب",
    profileDesc: "حدّث بياناتك وصورتك وكلمة المرور.",
    changePhoto: "تغيير الصورة",
    removePhoto: "حذف الصورة",
    fullName: "الاسم الكامل",
    emailAddress: "البريد الإلكتروني",
    semesterLabel: "السمستر",
    saveName: "حفظ الاسم",
    changePasswordTitle: "تغيير كلمة المرور",
    newPassword: "كلمة المرور الجديدة",
    confirmPassword: "تأكيد كلمة المرور",
    updatePassword: "تحديث كلمة المرور",
    notSet: "غير محدد",
    examEyebrow: "أنشئ امتحانك",
    customExamsTitle: "الاختبارات المخصصة",
    examDesc: "اختَر أكثر من مادة وأكثر من درس من سمسترك، وأنشئ امتحانًا يحاكي الامتحان الحقيقي.",
    buildNewExam: "تكوين اختبار جديد",
    examSemesterNote: "السمستر يُحدد تلقائيًا من حسابك.",
    examSourceLabel: "مصدر الأسئلة",
    srcBoth: "التدريب + السنوات السابقة",
    srcPractice: "أسئلة التدريب",
    srcPast: "السنوات السابقة",
    examCountLabel: "عدد الأسئلة",
    examCountPlaceholder: "اكتب العدد المطلوب",
    examDistributionLabel: "توزيع الأسئلة",
    distRandom: "عشوائي",
    distBalanced: "توزيع متساوٍ على الدروس",
    examDifficultyLabel: "الصعوبة",
    allLevels: "كل المستويات",
    levelEasy: "سهل",
    levelMedium: "متوسط",
    levelHard: "صعب",
    examTimeLabel: "مدة الامتحان",
    timeNoTimer: "بدون مؤقت",
    time15: "15 دقيقة",
    time30: "30 دقيقة",
    time45: "45 دقيقة",
    time60: "60 دقيقة",
    time90: "90 دقيقة",
    startExamBtn: "إنشاء وبدء الامتحان",
    examRunnerTitle: "الامتحان",
    examRunnerSub: "لن تظهر الإجابات أو التفسيرات قبل التسليم.",
    submitExam: "تسليم الامتحان",
    examHistoryTitle: "سجل الاختبارات",
    examHistoryDesc: "كل الاختبارات التي سلّمتها ونتائجها السابقة.",
    notifications: "الإشعارات",
    noNotifications: "لا توجد إشعارات جديدة.",
    searchHint: "ابحث في المواد والدروس والأسئلة التي فتحتها.",
    searchNoResults: "لا توجد نتائج مطابقة.",
    kindSubject: "مادة",
    kindLesson: "درس",
    kindQuestion: "سؤال",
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
    practiceNav: "Lesson practice",
    previousYearsNav: "Past-year questions",
    profileNav: "Profile",
    logout: "Sign out",
    practiceTitle: "Lesson practice",
    previousYearsTitle: "Past-year questions",
    profileTitle: "Profile",
    practiceEyebrow: "STUDY AFTER EACH LESSON",
    practiceDesc: "Choose the subject and the lesson, then answer. The correct answer and the explanation appear after you choose.",
    showAllQuestions: "Show all questions",
    redoLesson: "↻ Solve again",
    pastEyebrow: "PAST EXAM QUESTIONS",
    pastDesc: "Practise the questions marked as past-year questions; the correction appears after you choose.",
    showPastQuestions: "Show past-year questions",
    accountSettings: "ACCOUNT SETTINGS",
    profileDesc: "Update your details, photo and password.",
    changePhoto: "Change photo",
    removePhoto: "Remove photo",
    fullName: "Full name",
    emailAddress: "Email address",
    semesterLabel: "Semester",
    saveName: "Save name",
    changePasswordTitle: "Change password",
    newPassword: "New password",
    confirmPassword: "Confirm password",
    updatePassword: "Update password",
    notSet: "Not set",
    examEyebrow: "BUILD YOUR OWN EXAM",
    customExamsTitle: "Custom exams",
    examDesc: "Pick more than one subject and lesson from your semester and build an exam that mirrors the real one.",
    buildNewExam: "Build a new exam",
    examSemesterNote: "Your semester is detected from your account.",
    examSourceLabel: "Question source",
    srcBoth: "Practice + past years",
    srcPractice: "Practice questions",
    srcPast: "Past years",
    examCountLabel: "Number of questions",
    examCountPlaceholder: "Enter the number you need",
    examDistributionLabel: "Question distribution",
    distRandom: "Random",
    distBalanced: "Even across lessons",
    examDifficultyLabel: "Difficulty",
    allLevels: "All levels",
    levelEasy: "Easy",
    levelMedium: "Medium",
    levelHard: "Hard",
    examTimeLabel: "Exam duration",
    timeNoTimer: "No timer",
    time15: "15 minutes",
    time30: "30 minutes",
    time45: "45 minutes",
    time60: "60 minutes",
    time90: "90 minutes",
    startExamBtn: "Create and start the exam",
    examRunnerTitle: "Exam",
    examRunnerSub: "Answers and explanations stay hidden until you submit.",
    submitExam: "Submit exam",
    examHistoryTitle: "Exam history",
    examHistoryDesc: "Every exam you submitted and its result.",
    notifications: "Notifications",
    noNotifications: "No new notifications.",
    searchHint: "Search subjects, lessons and the questions you have opened.",
    searchNoResults: "No matching results.",
    kindSubject: "Subject",
    kindLesson: "Lesson",
    kindQuestion: "Question",
  },
};

const pageTitles = {
  dashboard: "dashboard",
  subjects: "subjectsTitle",
  practice: "practiceTitle",
  "previous-years": "previousYearsTitle",
  quiz: "quizTitle",
  mistakes: "mistakesTitle",
  favorites: "favoritesTitle",
  progress: "progressTitle",
  profile: "profileTitle",
  admin: "adminTitle",
  users: "users",
};

export function setLanguage(lang) {
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === "ar" ? "rtl" : "ltr";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    // The sidebar name is the student's own name, never a translated label.
    if (el.id === "profileName") return;
    const key = el.dataset.i18n;
    if (translations[lang][key]) el.textContent = translations[lang][key];
  });
  document.querySelectorAll("[data-placeholder]").forEach((el) => {
    const key = el.dataset.placeholder;
    el.placeholder = translations[lang][key] || "";
  });
  const select = $("language");
  if (select) select.value = lang;
  const logout = $("medq-logout");
  if (logout) logout.textContent = translations[lang].logout;
  const notifications = $("notificationsButton");
  if (notifications) notifications.setAttribute("aria-label", translations[lang].notifications);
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
    const key = pageTitles[name];
    if (title && key) title.textContent = translations[lang]?.[key] || translations.ar[key] || name;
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

  initGlobalSearch();
  initNotifications();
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

// Header search. It filters what the page already holds (subjects, lessons and
// the questions opened in this session), so typing never sends a request.
let searchPanel = null;
let searchMatches = [];

function closeSearchPanel() {
  if (searchPanel) {
    searchPanel.remove();
    searchPanel = null;
  }
  const input = $("globalSearch");
  if (input) input.setAttribute("aria-expanded", "false");
}

function searchIndex() {
  const items = [];
  (state.subjects || []).forEach((subject) =>
    items.push({
      kind: "subject",
      title: subject.name || "",
      detail: subject.description || "",
      subjectId: subject.id,
    }),
  );
  (state.lectures || []).forEach((lecture) => {
    const subject = state.subjects.find((x) => String(x.id) === String(lecture.subject_id));
    items.push({
      kind: "lesson",
      title: isSubjectWidePastLecture(lecture)
        ? t("كل أسئلة السنوات السابقة للمادة", "All past-year questions for the subject")
        : lecture.title || "",
      detail: subject?.name || "",
      lectureId: lecture.id,
      sourceType: isSubjectWidePastLecture(lecture) ? "previous_year" : "practice",
    });
  });
  state.lessonQuestionCache.forEach((rows) =>
    (rows || []).forEach((question) =>
      items.push({
        kind: "question",
        title: question.question_text || "",
        detail: (question.options || []).join(" · "),
        questionId: question.id,
        lectureId: question.lecture_id,
        sourceType: question.source_type === "previous_year" ? "previous_year" : "practice",
      }),
    ),
  );
  return items;
}

function searchResultRow(item, index) {
  const kind =
    item.kind === "subject"
      ? translations[document.documentElement.lang].kindSubject
      : item.kind === "lesson"
        ? translations[document.documentElement.lang].kindLesson
        : translations[document.documentElement.lang].kindQuestion;
  const detail = String(item.detail || "").slice(0, 110);
  return `<button type="button" data-search-index="${index}" style="display:block;width:100%;text-align:start;border:0;background:transparent;padding:9px 10px;border-radius:9px;cursor:pointer;font:inherit"><span style="display:inline-block;font-size:10px;font-weight:700;color:#2c86b9;background:#eaf4fb;border-radius:6px;padding:2px 7px;margin-inline-end:8px">${esc(kind)}</span><b style="font-size:13px;color:#102b46">${esc(item.title)}</b>${detail ? `<small style="display:block;margin-top:4px;color:#6f7e92;font-size:11px;line-height:1.6">${esc(detail)}</small>` : ""}</button>`;
}

async function openSearchResult(item) {
  closeSearchPanel();
  const input = $("globalSearch");
  if (input) input.value = "";
  if (item.kind === "subject") {
    showPage("subjects");
    return;
  }
  const source = item.sourceType === "previous_year" ? "previous_year" : "practice";
  const subjectSelect = $(source === "previous_year" ? "pastSubject" : "practiceSubject");
  const lectureSelect = $(source === "previous_year" ? "pastLecture" : "practiceLecture");
  if (lectureSelect && item.lectureId) {
    const lecture = state.lectures.find((x) => String(x.id) === String(item.lectureId));
    if (subjectSelect && lecture) subjectSelect.value = String(lecture.subject_id);
    const { fillLectureSelect } = await import("./catalog.js");
    fillLectureSelect(subjectSelect?.value || "", lectureSelect);
    if (![...lectureSelect.options].some((option) => option.value === String(item.lectureId)))
      lectureSelect.insertAdjacentHTML(
        "beforeend",
        `<option value="${esc(item.lectureId)}">${esc(lecture?.title || "")}</option>`,
      );
    lectureSelect.value = String(item.lectureId);
    if ($("redoLesson")) $("redoLesson").disabled = false;
  }
  const { loadQuestions } = await import("./practice.js");
  showPage(source === "previous_year" ? "previous-years" : "practice");
  await loadQuestions(source, item.lectureId, source === "previous_year" ? "pastQuestions" : "practiceQuestions");
  if (item.questionId) {
    const card = document.querySelector(`[data-question-card="${item.questionId}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

export function initGlobalSearch() {
  const input = $("globalSearch");
  if (!input) return;
  input.setAttribute("autocomplete", "off");
  input.setAttribute("aria-expanded", "false");

  const run = () => {
    const query = input.value.trim().toLowerCase();
    const rect = input.getBoundingClientRect();
    closeSearchPanel();
    const panel = document.createElement("div");
    panel.id = "globalSearchResults";
    panel.dir = document.documentElement.dir || "rtl";
    panel.style.cssText = `position:fixed;top:${Math.round(rect.bottom + 8)}px;left:${Math.round(rect.left)}px;width:${Math.max(320, Math.round(rect.width))}px;max-height:60vh;overflow:auto;z-index:9000;background:#fff;border:1px solid #e3ebf3;border-radius:12px;box-shadow:0 18px 40px rgba(15,36,58,.16);padding:8px;text-align:start`;
    if (!query) {
      searchMatches = [];
      panel.innerHTML = `<p style="margin:8px 10px;color:#6f7e92;font-size:12px;line-height:1.7">${esc(translations[document.documentElement.lang].searchHint)}</p>`;
    } else {
      searchMatches = searchIndex()
        .filter((item) => `${item.title} ${item.detail}`.toLowerCase().includes(query))
        .slice(0, 12);
      panel.innerHTML = searchMatches.length
        ? searchMatches.map(searchResultRow).join("")
        : `<p style="margin:8px 10px;color:#6f7e92;font-size:12px">${esc(translations[document.documentElement.lang].searchNoResults)}</p>`;
      panel.querySelectorAll("[data-search-index]").forEach((button) =>
        button.addEventListener("click", () => openSearchResult(searchMatches[Number(button.dataset.searchIndex)])),
      );
    }
    document.body.appendChild(panel);
    searchPanel = panel;
    input.setAttribute("aria-expanded", "true");
  };

  input.addEventListener("input", run);
  input.addEventListener("focus", () => {
    if (input.value.trim()) run();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeSearchPanel();
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (!searchMatches.length) run();
    if (searchMatches.length) openSearchResult(searchMatches[0]);
  });
  document.addEventListener("click", (event) => {
    if (!searchPanel) return;
    if (searchPanel.contains(event.target) || event.target === input) return;
    closeSearchPanel();
  });
  window.addEventListener("resize", closeSearchPanel);
  document.addEventListener(
    "scroll",
    (event) => {
      if (searchPanel && event.target instanceof Node && searchPanel.contains(event.target)) return;
      closeSearchPanel();
    },
    true,
  );
}

// The bell in the header shows what is waiting for the student. It reads the
// lists already loaded in this session, so opening it sends no request.
let noticePanel = null;

export function refreshNotifications() {
  const button = $("notificationsButton");
  if (!button) return;
  const count = Array.isArray(state.wrongRowsCache) ? state.wrongRowsCache.length : 0;
  const dot = button.querySelector("i");
  if (dot) dot.hidden = count === 0;
  button.setAttribute("aria-label", t("الإشعارات", "Notifications"));
}

function closeNotices() {
  if (noticePanel) {
    noticePanel.remove();
    noticePanel = null;
  }
  $("notificationsButton")?.setAttribute("aria-expanded", "false");
}

function initNotifications() {
  const button = $("notificationsButton");
  if (!button) return;
  refreshNotifications();
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (noticePanel) {
      closeNotices();
      return;
    }
    const rect = button.getBoundingClientRect();
    const count = Array.isArray(state.wrongRowsCache) ? state.wrongRowsCache.length : 0;
    const panel = document.createElement("div");
    panel.id = "medqNotifications";
    panel.dir = document.documentElement.dir || "rtl";
    panel.style.cssText = `position:fixed;top:${Math.round(rect.bottom + 8)}px;left:${Math.max(12, Math.round(rect.left - 236))}px;width:300px;z-index:9000;background:#fff;border:1px solid #e3ebf3;border-radius:12px;box-shadow:0 18px 40px rgba(15,36,58,.16);padding:14px;text-align:start`;
    const heading = `<b style="display:block;font-size:13px;color:#102b46;margin-bottom:9px">${esc(t("الإشعارات", "Notifications"))}</b>`;
    const waiting = count
      ? `<p style="margin:0 0 11px;font-size:12px;line-height:1.8;color:#4a5a6d">${esc(
          t(
            `لديك ${count} سؤالًا في قائمة الإجابات الخاطئة.`,
            `You have ${count} question(s) in your wrong-answers list.`,
          ),
        )}</p><button type="button" id="medqOpenMistakes" style="border:1px solid #d9e5e9;background:#fff;color:#269b8e;border-radius:8px;padding:8px 13px;font-weight:700;font-size:11px;cursor:pointer">${esc(
          t("مراجعة الإجابات الخاطئة", "Review wrong answers"),
        )}</button>`
      : `<p style="margin:0;font-size:12px;color:#6f7e92;line-height:1.8">${esc(t("لا توجد إشعارات جديدة.", "No new notifications."))}</p>`;
    panel.innerHTML = heading + waiting;
    document.body.appendChild(panel);
    noticePanel = panel;
    button.setAttribute("aria-expanded", "true");
    $("medqOpenMistakes")?.addEventListener("click", async () => {
      closeNotices();
      showPage("mistakes");
      const { loadMistakes } = await import("./review.js");
      loadMistakes();
    });
  });
  document.addEventListener("click", (event) => {
    if (noticePanel && !noticePanel.contains(event.target)) closeNotices();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeNotices();
  });
}
