import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'طريقة الطلب غير مسموحة.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: 'إعدادات وظيفة الحذف غير مكتملة على Supabase.' }, 500);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'يجب تسجيل الدخول بحساب مسؤول.' }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: 'جلسة تسجيل الدخول غير صالحة.' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerRole, error: callerRoleError } = await admin
    .from('user_roles').select('role').eq('user_id', authData.user.id).eq('role', 'admin').maybeSingle();
  if (callerRoleError) return json({ error: 'تعذر التحقق من صلاحية المسؤول.' }, 500);
  if (callerRole?.role !== 'admin') return json({ error: 'هذه العملية متاحة للمسؤولين فقط.' }, 403);

  let targetId = '';
  try {
    const body = await req.json();
    targetId = String(body?.user_id || '');
  } catch {
    return json({ error: 'معرّف المستخدم غير صالح.' }, 400);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) {
    return json({ error: 'معرّف المستخدم غير صالح.' }, 400);
  }
  if (targetId === authData.user.id) {
    return json({ error: 'لا يمكنك حذف حسابك الإداري الذي تستخدمه حاليًا.' }, 403);
  }

  const { data: targetAuth, error: targetError } = await admin.auth.admin.getUserById(targetId);
  if (targetError || !targetAuth.user) return json({ error: 'الحساب المطلوب غير موجود.' }, 404);

  const { data: targetRoles, error: targetRolesError } = await admin
    .from('user_roles').select('role').eq('user_id', targetId);
  if (targetRolesError) return json({ error: 'تعذر التحقق من دور الحساب المطلوب.' }, 500);
  const targetIsAdmin = (targetRoles || []).some((row) => row.role === 'admin');
  if (targetIsAdmin) {
    return json({ error: 'ألغِ صلاحية الأدمن لهذا الحساب أولًا من زر ON/OFF، ثم احذفه. لا يتم حذف حسابات الأدمن مباشرة.' }, 403);
  }

  // Preserve platform content and audit history while removing the account.
  // Student-owned learning records with ON DELETE CASCADE are removed by Auth deletion.
  const cleanupSteps = [
    () => admin.from('questions').update({ created_by: null }).eq('created_by', targetId),
    () => admin.from('questions').update({ reviewed_by: null }).eq('reviewed_by', targetId),
    () => admin.from('invitation_codes').update({ created_by: null }).eq('created_by', targetId),
    // Keep used_at intact so a previously consumed invitation code cannot be reused.
    () => admin.from('invitation_codes').update({ used_by: null }).eq('used_by', targetId),
    // Books and upload jobs remain available; ownership is reassigned to the acting admin.
    () => admin.from('books').update({ uploaded_by: authData.user.id }).eq('uploaded_by', targetId),
    () => admin.from('book_upload_jobs').update({ uploaded_by: authData.user.id }).eq('uploaded_by', targetId),
  ];

  for (const cleanup of cleanupSteps) {
    const { error } = await cleanup();
    if (error) {
      return json({
        error: 'لم يتم حذف الحساب. تعذر تجهيز بعض السجلات المرتبطة به للحذف الآمن.',
        details: error.message,
      }, 500);
    }
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(targetId);
  if (deleteError) {
    return json({
      error: 'تعذر حذف الحساب. لم يؤكد Supabase اكتمال الحذف.',
      details: deleteError.message,
    }, 500);
  }

  return json({ success: true, deleted_user_id: targetId });
});
