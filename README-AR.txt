MedQ - نسخة 3 (2026-12-10)

اول حاجة: الملفات الخمسة دول ارفعهم على جيت هوب بنفس المسارات، و service-worker.js خليه آخر ملف:

index.html
js/admin.js
js/catalog.js
js/ui.js
service-worker.js

تاني حاجة: ملف supabase/functions/process-book/index.ts
الكود ده مش بيتحدث لما تعمل كوميت على جيت هوب. لازم تفتح سوبابيز > Edge Functions > process-book > وتعمل Deploy للكود الجديد.
لو ما عملتش Deploy، السيرفر هيفضل شغال بالنسخة القديمة اللي فيها مشكلة الرفع.

اللي اتغير: ١٠ مشاكل من مراجعة الأدمن + رسائل أخطاء الرفع.
