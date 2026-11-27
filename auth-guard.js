// Optional Supabase session gate for the MedQ prototype.
(async function () {
  const cfg = window.MEDQ_SUPABASE_CONFIG || {};
  const ready = cfg.url && cfg.anonKey && !cfg.url.includes("YOUR_") && !cfg.anonKey.includes("YOUR_");
  if (!ready || !window.supabase) {
    console.info("MedQ is running in demo mode: Supabase credentials are not configured.");
    return;
  }
  const adminLinkBeforeCheck = document.querySelector('[data-page="admin"]');
  if (adminLinkBeforeCheck) adminLinkBeforeCheck.hidden = true;
  const client = window.supabase.createClient(cfg.url, cfg.anonKey);
  const { data: { session }, error } = await client.auth.getSession();
  if (error || !session) {
    window.location.replace("auth.html");
    return;
  }
  window.MEDQ = { supabase: client, session, profile: null, isAdmin: false };
  const [{ data: profile }, { data: roles }] = await Promise.all([
    client.from("profiles").select("full_name,preferred_language").eq("id", session.user.id).maybeSingle(),
    client.from("user_roles").select("role").eq("user_id", session.user.id)
  ]);
  window.MEDQ.profile = profile;
  window.MEDQ.isAdmin = (roles || []).some(item => item.role === "admin");

  const emailLabel = document.querySelector(".profile-mini small");
  if (emailLabel) emailLabel.textContent = session.user.email || "";
  const nameLabel = document.querySelector(".profile-mini b");
  if (nameLabel && profile?.full_name) nameLabel.textContent = profile.full_name;
  const adminLink = document.querySelector('[data-page="admin"]');
  if (adminLink) adminLink.hidden = !window.MEDQ.isAdmin;

  const logout = document.createElement("button");
  logout.type = "button";
  logout.className = "medq-logout";
  logout.textContent = document.documentElement.lang === "ar" ? "تسجيل الخروج" : "Sign out";
  logout.addEventListener("click", async () => {
    await client.auth.signOut();
    window.location.replace("auth.html");
  });
  document.querySelector(".top-actions")?.appendChild(logout);
})();
