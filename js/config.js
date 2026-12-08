// Supabase project connection. The publishable key is meant to run in the
// browser; never put a service_role key in this file.

const SUPABASE_URL = "https://sxrvqwtlsvddqeikzovz.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_IvD3O00tjrz7L5TBnP7gJw_lSVqOA62";

export const configReady = SUPABASE_URL.startsWith("https://") && !SUPABASE_PUBLISHABLE_KEY.includes("YOUR_");

export const db = configReady ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) : null;
