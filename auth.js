(() => {
  "use strict";

  const client = window.medqSupabase;
  const shell = document.querySelector(".app-shell");

  if (!client || !shell) {
    document.body.insertAdjacentHTML("afterbegin",
      '<div style="padding:20px;font-family:Arial;color:#b42318">MedQ connection is not configured. Check supabase-config.js and make sure the Supabase CDN script loads.</div>');
    if (shell) shell.style.display = "none";
    return;
  }

  window.medqUserRole = null;
  shell.style.display = "none";

  const authStyle = document.createElement("style");
  authStyle.textContent = `
    #medq-auth-screen{min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at top left,#164e63 0,transparent 38%),#071426;color:#eef6ff;font-family:Arial,sans-serif}
    #medq-auth-card{width:min(100%,430px);background:#10233b;border:1px solid rgba(148,190,210,.22);border-radius:22px;padding:30px;box-shadow:0 22px 70px #0005}
    #medq-auth-card h1{margin:0 0 8px;font-size:28px}#medq-auth-card p{color:#b7c8d9;line-height:1.7}
    #medq-auth-card label{display:block;margin:16px 0 7px;color:#dce9f5;font-size:14px}
    #medq-auth-card input{box-sizing:border-box;width:100%;padding:13px 14px;border-radius:10px;border:1px solid #36516d;background:#091a2d;color:white;font-size:15px;outline:none}
    #medq-auth-card input:focus{border-color:#25c4b2}
    #medq-auth-submit{width:100%;margin-top:22px;padding:13px;border:0;border-radius:10px;background:#18a999;color:#04201e;font-weight:700;font-size:16px;cursor:pointer}
    #medq-auth-toggle{width:100%;margin-top:14px;padding:10px;border:0;background:transparent;color:#66ded0;cursor:pointer}
    #medq-forgot{display:block;margin:10px 0 0 auto;border:0;background:transparent;color:#8edbd4;cursor:pointer;font-size:13px}
    #medq-auth-message{min-height:24px;margin:12px 0 0;color:#f5c66a;font-size:14px}
    #medq-logout{border:1px solid #557087;border-radius:9px;background:transparent;color:inherit;padding:8px 12px;cursor:pointer;margin-inline-start:8px}
    @media(max-width:600px){#medq-auth-card{padding:23px}}
  `;
  document.head.appendChild(authStyle);

  const screen = document.createElement("section");
  screen.id = "medq-auth-screen";
  screen.dir = document.documentElement.dir || "rtl";
  screen.innerHTML = `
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
            ${Array.from({length:10},(_,i)=>`<option value="${i+1}">Semester ${i+1}</option>`).join("")}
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
  document.body.insertBefore(screen, document.body.firstChild);

  // PWA install is available before sign-in so visitors can install MedQ first.
  let deferredInstallPrompt = null;
  const installButton = screen.querySelector("#medq-install-app");
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });
  if (window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone) {
    if (installButton) {
      installButton.textContent = "MedQ مثبت بالفعل";
      installButton.disabled = true;
    }
  }
  installButton?.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      return;
    }
    if (isIOS) {
      alert("لتثبيت MedQ على iPhone أو iPad: اضغط زر المشاركة في Safari، ثم اختر Add to Home Screen (إضافة إلى الشاشة الرئيسية).");
    } else {
      alert("إذا لم يظهر خيار التثبيت الآن، افتح الموقع من Chrome أو المتصفح المدعوم، ثم افتح قائمة المتصفح واختر تثبيت التطبيق أو Add to Home screen.");
    }
  });
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch((error) => console.warn("PWA service worker:", error)));
  }

  const form = screen.querySelector("#medq-auth-form");
  const nameWrap = screen.querySelector("#medq-name-wrap");
  const nameInput = screen.querySelector("#medq-full-name");
  const semesterWrap = screen.querySelector("#medq-semester-wrap");
  const semesterInput = screen.querySelector("#medq-semester");
  const inviteWrap = screen.querySelector("#medq-invite-wrap");
  const inviteInput = screen.querySelector("#medq-invite-code");
  const emailInput = screen.querySelector("#medq-email");
  const passwordInput = screen.querySelector("#medq-password");
  const submitButton = screen.querySelector("#medq-auth-submit");
  const toggleButton = screen.querySelector("#medq-auth-toggle");
  const forgotButton = screen.querySelector("#medq-forgot");
  const message = screen.querySelector("#medq-auth-message");
  const subtitle = screen.querySelector("#medq-auth-subtitle");
  let mode = "login";
  let handling = false;

  function setMessage(text, isError = false) {
    message.textContent = text;
    message.style.color = isError ? "#ff9b9b" : "#f5c66a";
  }

  function setMode(nextMode) {
    mode = nextMode;
    const signup = mode === "signup";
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
    setMessage("");
  }

  // Apply login mode immediately so hidden signup-only fields are not required.
  // Otherwise mobile browsers may block form submission before the submit handler runs.
  setMode("login");

  toggleButton.addEventListener("click", () => setMode(mode === "login" ? "signup" : "login"));
  forgotButton.addEventListener("click", async () => {
    const email = emailInput.value.trim();
    if (!email) { setMessage("اكتب بريدك الإلكتروني أولًا.", true); return; }
    forgotButton.disabled = true;
    const redirectTo = new URL("reset-password.html", window.location.href).href;
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    setMessage(error ? error.message : "إذا كان البريد مسجلًا، ستصلك رسالة لاستعادة كلمة المرور.");
    forgotButton.disabled = false;
  });

  async function loadProfileAndRole(user) {
    const [{ data: profile }, { data: roleRow, error: roleError }] = await Promise.all([
      client.from("profiles").select("full_name,preferred_language,semester_id,avatar_path").eq("id", user.id).maybeSingle(),
      client.from("user_roles").select("role").eq("user_id", user.id)
    ]);

    if (roleError) {
      throw new Error("تعذر التحقق من صلاحيات الحساب. تأكد من تنفيذ سياسات قاعدة البيانات.");
    }

    const role = (roleRow || []).some(row => row.role === "admin") ? "admin" : "student";
    window.medqUserRole = role;

    const displayName = profile?.full_name || user.user_metadata?.full_name || "Student";
    const nameNode = document.getElementById("profileName");
    const emailNode = document.getElementById("profileEmail");
    const avatarNode = document.getElementById("profileAvatar");
    const topAvatarNode = document.querySelector(".top-actions .avatar.small");
    if (nameNode) nameNode.textContent = displayName;
    if (emailNode) emailNode.textContent = user.email || "";
    if (avatarNode) avatarNode.textContent = (displayName.trim()[0] || "S").toUpperCase();
    if (topAvatarNode) topAvatarNode.textContent = (displayName.trim()[0] || "S").toUpperCase();
    if (profile?.avatar_path && avatarNode) {
      const { data: avatarData } = await client.storage.from("medq-avatars").createSignedUrl(profile.avatar_path, 3600);
      if (avatarData?.signedUrl) { avatarNode.innerHTML = `<img src="${avatarData.signedUrl}" alt="Profile avatar">`; if(topAvatarNode)topAvatarNode.innerHTML=`<img src="${avatarData.signedUrl}" alt="Profile avatar">`; }
    }

    const adminLink = document.querySelector('.nav-link[data-page="admin"]');
    const usersLink = document.querySelector('.nav-link[data-page="users"]');
    if (adminLink) adminLink.hidden = role !== "admin";
    if (usersLink) usersLink.hidden = role !== "admin";

    screen.style.display = "none";
    shell.style.display = "";
    screen.remove();
    addLogoutButton();
  }

  function addLogoutButton() {
    if (document.getElementById("medq-logout")) return;
    const actions = document.querySelector(".top-actions");
    if (!actions) return;
    const button = document.createElement("button");
    button.id = "medq-logout";
    button.type = "button";
    button.textContent = "تسجيل الخروج";
    button.addEventListener("click", async () => {
      button.disabled = true;
      const { error } = await client.auth.signOut();
      if (error) {
        button.disabled = false;
        alert("تعذر تسجيل الخروج: " + error.message);
      } else {
        window.medqUserRole = null;
        shell.style.display = "none";
        document.body.insertBefore(screen, document.body.firstChild);

  // PWA install is available before sign-in so visitors can install MedQ first.
  let deferredInstallPrompt = null;
  const installButton = screen.querySelector("#medq-install-app");
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });
  if (window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone) {
    if (installButton) {
      installButton.textContent = "MedQ مثبت بالفعل";
      installButton.disabled = true;
    }
  }
  installButton?.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      return;
    }
    if (isIOS) {
      alert("لتثبيت MedQ على iPhone أو iPad: اضغط زر المشاركة في Safari، ثم اختر Add to Home Screen (إضافة إلى الشاشة الرئيسية).");
    } else {
      alert("إذا لم يظهر خيار التثبيت الآن، افتح الموقع من Chrome أو المتصفح المدعوم، ثم افتح قائمة المتصفح واختر تثبيت التطبيق أو Add to Home screen.");
    }
  });
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch((error) => console.warn("PWA service worker:", error)));
  }
        screen.style.display = "grid";
        setMode("login");
        setMessage("تم تسجيل الخروج.");
        button.remove();
      }
    });
    actions.appendChild(button);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (handling) return;
    handling = true;
    submitButton.disabled = true;
    submitButton.textContent = "يرجى الانتظار...";
    setMessage("");

    try {
      const email = emailInput.value.trim();
      const password = passwordInput.value;
      if (mode === "signup") {
        const fullName = nameInput.value.trim();
        const semesterId = Number(semesterInput.value);
        const inviteCode = inviteInput.value.trim().toUpperCase();
        if (!inviteCode) throw new Error("أدخل كود الانضمام الذي حصلت عليه من الإدارة.");
        if (!fullName) throw new Error("اكتب الاسم الكامل.");
        if (!Number.isInteger(semesterId) || semesterId < 1 || semesterId > 10) throw new Error("اختر السمستر الدراسي.");
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName, semester_number: semesterId, invitation_code: inviteCode } }
        });
        if (error) throw error;

        if (data.session && data.user) {
          // The profile row is created by the database trigger.
          await client.from("profiles").update({ full_name: fullName }).eq("id", data.user.id);
          await loadProfileAndRole(data.user);
        } else {
          setMessage("تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلًا في Supabase، أكّد بريدك أولًا ثم سجّل الدخول.");
          setMode("login");
        }
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await loadProfileAndRole(data.user);
      }
    } catch (error) {
      setMessage(error.message || "حدث خطأ أثناء تنفيذ الطلب.", true);
    } finally {
      handling = false;
      submitButton.disabled = false;
      if (screen.isConnected) {
        submitButton.textContent = mode === "signup" ? "إنشاء الحساب" : "تسجيل الدخول";
      }
    }
  });

  async function restoreSession() {
    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data.session?.user) {
        await loadProfileAndRole(data.session.user);
      } else {
        screen.style.display = "grid";
      }
    } catch (error) {
      screen.style.display = "grid";
      setMessage(error.message || "تعذر استعادة جلسة الدخول.", true);
    }
  }

  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      window.medqUserRole = null;
      shell.style.display = "none";
      if (!screen.isConnected) document.body.insertBefore(screen, document.body.firstChild);
      screen.style.display = "grid";
      setMode("login");
    }
  });

  restoreSession();
})();