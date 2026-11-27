(() => {
 const db=window.medqSupabase, form=document.getElementById('resetForm'), msg=document.getElementById('resetMessage'), btn=document.getElementById('resetButton');
 if(!db){msg.textContent='تعذر الاتصال بقاعدة البيانات.';return;}
 db.auth.getSession().then(({data,error})=>{if(error||!data.session)msg.textContent='رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.';});
 form.addEventListener('submit',async e=>{e.preventDefault();const a=document.getElementById('newPassword').value,b=document.getElementById('confirmPassword').value;if(a.length<8){msg.textContent='كلمة المرور يجب أن تكون 8 أحرف على الأقل.';return;}if(a!==b){msg.textContent='كلمتا المرور غير متطابقتين.';return;}btn.disabled=true;const {error}=await db.auth.updateUser({password:a});if(error){msg.textContent=error.message;btn.disabled=false;return;}msg.textContent='تم تغيير كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.';msg.className='message success';setTimeout(()=>location.replace('auth.html'),1200);});
})();
