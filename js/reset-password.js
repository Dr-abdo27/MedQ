// Standalone page reached from the password-reset email.

import { db } from "./config.js";

const form = document.getElementById("resetForm");
const message = document.getElementById("resetMessage");
const button = document.getElementById("resetButton");

if (!db) {
  message.textContent = "تعذر الاتصال بقاعدة البيانات.";
} else {
  db.auth.getSession().then(({ data, error }) => {
    if (error || !data.session)
      message.textContent = "رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = document.getElementById("newPassword").value;
    const confirmation = document.getElementById("confirmPassword").value;
    if (password.length < 8) {
      message.textContent = "كلمة المرور يجب أن تكون 8 أحرف على الأقل.";
      return;
    }
    if (password !== confirmation) {
      message.textContent = "كلمتا المرور غير متطابقتين.";
      return;
    }
    button.disabled = true;
    const { error } = await db.auth.updateUser({ password });
    if (error) {
      message.textContent = error.message;
      button.disabled = false;
      return;
    }
    message.textContent = "تم تغيير كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.";
    message.className = "message success";
    setTimeout(() => location.replace("auth.html"), 1200);
  });
}
