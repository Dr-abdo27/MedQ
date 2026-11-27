const SUPABASE_URL = "https://sxrvqwtlsvddqeikzovz.supabase.co";

const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_IvD3O00tjrz7L5TBnP7gJw_lSVqOA62";

window.medqSupabase = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);