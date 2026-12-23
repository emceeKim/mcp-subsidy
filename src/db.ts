// Supabase 클라이언트 (ETF Insight 프로젝트 공용, subsidy_ 접두 테이블)
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { LIMITS } from "./limits.js";

let _client: SupabaseClient | null = null;

export function hasDb(): boolean {
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function db(): SupabaseClient {
  if (_client) return _client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 미설정");
  _client = createClient(url, key, {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(LIMITS.dbTimeoutMs) }),
    },
  });
  return _client;
}

export const T = {
  services: "subsidy_services",
  conditions: "subsidy_conditions",
  syncLog: "subsidy_sync_log",
  searches: "subsidy_searches",
} as const;
