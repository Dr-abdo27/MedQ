// Add your own Supabase Project URL and anon/public key below.
// Never paste a service_role or secret key into this browser file.
const SUPABASE_URL = "https://sxrvqwtlsvddqeikzovz.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_IvD3O00tjrz7L5TBnP7gJw_lSVqOA62";
const medqConfigReady = SUPABASE_URL.startsWith("https://") && !SUPABASE_PUBLISHABLE_KEY.includes("YOUR_");
window.medqSupabase = medqConfigReady
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;
