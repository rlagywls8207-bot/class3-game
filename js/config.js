import { createClient } from
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://ddybdjysrazdtyymlbvt.supabase.co/rest/v1/';
const SUPABASE_KEY = 'sb_publishable_QLXfJ7jn_E81rM4FUVvnwQ_konlqdb_';

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);
