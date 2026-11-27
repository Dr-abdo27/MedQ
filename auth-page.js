(() => {
  const db = window.medqSupabase;
  if (!db) { document.getElementById('authMessage').textContent = 'تعذر الاتصال بقاعدة البيانات. راجع إعدادات Supabase.'; return; }
  const form = document.getElementById('authForm');
  const nameWrap = document.getElementById('nameWrap');
  const semesterWrap = document.getElementById('semesterWrap');
  const semester = document.getElementById('semesterId');
  const message = document.getElementById('authMessage');
  const loginTab = document.getElementById('loginTab');
  const signupTab = document.getElementById('signupTab');
  const nameInput = document.getElementById('fullName');
  const emailInput = document.getElementById('email');
  const passwordInput = document.getElementById('password');
  const submit = document.getElementById('submitButton');
  let mode = 'login';
  const say = (t, ok=false) => { message.textContent=t; message.className='message'+(ok?' success':''); };
  function setMode(next) {
    mode=next; const signup=mode==='signup';
    nameWrap.hidden=!signup; semesterWrap.hidden=!signup;
    nameInput.required=signup; semester.required=signup;
    loginTab.classList.toggle('active',!signup); signupTab.classList.toggle('active',signup);
    document.getElementById('authTitle').textContent=signup?'إنشاء حساب طالب':'مرحبًا بعودتك';
    document.getElementById('authSubtitle').textContent=signup?'اختر السمستر المرتبط بحسابك. لن تتمكن من تغيير السمستر بنفسك.':'سجّل الدخول لمتابعة تقدمك الدراسي.';
    submit.textContent=signup?'إنشاء الحساب':'تسجيل الدخول'; say('');
  }
  loginTab.addEventListener('click',()=>setMode('login'));
  signupTab.addEventListener('click',()=>setMode('signup'));
  const forgot=document.createElement('button'); forgot.type='button'; forgot.className='forgot-link'; forgot.textContent='نسيت كلمة المرور؟';
  form.insertBefore(forgot,submit);
  forgot.addEventListener('click',async()=>{
    const email=emailInput.value.trim(); if(!email){say('اكتب بريدك الإلكتروني أولًا.');return;}
    forgot.disabled=true;
    const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:new URL('reset-password.html',window.location.href).href});
    say(error?error.message:'إذا كان البريد مسجلًا، ستصلك رسالة لاستعادة كلمة المرور.',!error); forgot.disabled=false;
  });
  form.addEventListener('submit',async e=>{
    e.preventDefault(); submit.disabled=true; say('جارٍ تنفيذ الطلب...');
    try {
      const email=emailInput.value.trim(), password=passwordInput.value;
      if(mode==='signup'){
        const fullName=nameInput.value.trim(), semesterId=Number(semester.value);
        if(!fullName) throw new Error('اكتب الاسم الكامل.');
        if(!Number.isInteger(semesterId)||semesterId<1||semesterId>10) throw new Error('اختر واحدًا من السمسترات العشرة.');
        const {data,error}=await db.auth.signUp({email,password,options:{data:{full_name:fullName,semester_id:semesterId}}});
        if(error) throw error;
        if(data.session){location.replace('index.html');return;}
        say('تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلًا في Supabase، أكّد بريدك ثم سجّل الدخول.',true);
      } else {
        const {error}=await db.auth.signInWithPassword({email,password}); if(error) throw error;
        location.replace('index.html');
      }
    } catch(err){say(err.message||'حدث خطأ غير متوقع.');}
    finally{submit.disabled=false;}
  });
})();
