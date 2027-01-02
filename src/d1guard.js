import { clampInt } from "./util.js";

// ---------- D1 用量计量 + 每日护栏（2027-01 加；Lin：「D1 每天得确保够用」）----------
// 免费档：读 500 万行/天、写 10 万行/天，UTC 0 点重置（developers.cloudflare.com/d1/platform/pricing）。
// 计量：每条语句 D1 都回 meta.rows_read/rows_written，包一层 env.DB 累加，不多发查询。
// 落盘：settings.d1_usage_v1 一行，每个 Cron 任务结束写一次；用户请求的用量先攒在本 isolate，
// 满 2 万读/500 写或 10 分钟才顺手写一次（isolate 被回收会丢最多 10 分钟的账，是近似值、偏低不偏高）。
// 护栏：当天累计达到读或写上限的 70% 时，可选后台活（搜不到补采、搜索自动采网页、二字组回填、
// 播放检测、网页维护/潮剧扩充）跳过；用户的列表/搜索/详情/订阅永不拦。变量 D1_DAILY_READ_LIMIT /
// D1_DAILY_WRITE_LIMIT 可改上限（升级付费档时用）。
export const D1_FREE_DAILY_READS = 5000000;
export const D1_FREE_DAILY_WRITES = 100000;
export const D1_GUARD_RATIO = 0.7;
export function d1Limits(env) {
  return {
    reads: clampInt(env && env.D1_DAILY_READ_LIMIT, D1_FREE_DAILY_READS, 1000, 1e12),
    writes: clampInt(env && env.D1_DAILY_WRITE_LIMIT, D1_FREE_DAILY_WRITES, 100, 1e12),
  };
}
export function utcDay() { return new Date().toISOString().slice(0, 10); }
export function createD1Meter() { return { reads: 0, writes: 0, queries: 0 }; }
export function meterAdd(meter, meta) {
  meter.queries++;
  if (!meta) return;
  meter.reads += Number(meta.rows_read) || 0;
  meter.writes += Number(meta.rows_written) || 0;
}
// 语句包装：bind/all/run/first/raw 与原生同语义；first 改走 all 拿 meta（D1 的 first 本就不改 SQL、扫的行一样）
export function meterStmt(stmt, meter) {
  return {
    __raw: stmt,
    bind(...args) { return meterStmt(stmt.bind(...args), meter); },
    async all() { const r = await stmt.all(); meterAdd(meter, r && r.meta); return r; },
    async run() { const r = await stmt.run(); meterAdd(meter, r && r.meta); return r; },
    async first(col) {
      const r = await stmt.all();
      meterAdd(meter, r && r.meta);
      const row = r && r.results && r.results.length ? r.results[0] : null;
      if (!row) return null;
      if (col === undefined) return row;
      if (!(col in row)) throw new Error("D1_COLUMN_NOTFOUND: Column not found (" + col + ")");
      return row[col];
    },
    raw(opts) { return stmt.raw(opts); },
  };
}
export function meterDb(db, meter) {
  return {
    __rawDb: db,
    prepare(sql) { return meterStmt(db.prepare(sql), meter); },
    async batch(stmts) {
      const res = await db.batch(stmts.map((x) => (x && x.__raw) ? x.__raw : x));
      for (const r of res || []) meterAdd(meter, r && r.meta);
      return res;
    },
    exec(q) { return db.exec(q); },
  };
}
export function rawEnvOf(env) { return (env && env.__rawEnv) || env; }
export function meteredEnv(env, meter) {
  const raw = rawEnvOf(env);
  if (!raw || !raw.DB) return raw;
  const e = Object.create(raw);
  Object.defineProperty(e, "DB", { value: meterDb(raw.DB, meter), enumerable: true });
  Object.defineProperty(e, "__rawEnv", { value: raw });
  return e;
}
export let d1UsageCache = { at: 0, value: null };
// 模块外不能给 import 进来的 let 赋值，要清缓存走这个函数
export function resetD1UsageCache() { d1UsageCache = { at: 0, value: null }; }
export async function getD1Usage(env) {
  if (d1UsageCache.value && Date.now() - d1UsageCache.at < 60000) return d1UsageCache.value;
  const raw = rawEnvOf(env);
  let v = null;
  try {
    const row = await raw.DB.prepare("SELECT value FROM settings WHERE key='d1_usage_v1'").first();
    v = row && row.value ? JSON.parse(row.value) : null;
  } catch { v = null; }
  if (!v || v.day !== utcDay()) v = { day: utcDay(), reads: 0, writes: 0, bg_reads: 0, bg_writes: 0 };
  d1UsageCache = { at: Date.now(), value: v };
  return v;
}
// 一条 UPSERT…RETURNING 完成累加并拿回最新累计（1 读 1 写）；跨天自动从 0 起
export async function flushD1Usage(env, meter, job, background) {
  if (!meter || (!meter.reads && !meter.writes)) return null;
  const raw = rawEnvOf(env);
  if (!raw || !raw.DB) return null;
  const r = meter.reads, w = meter.writes;
  meter.reads = 0; meter.writes = 0; meter.queries = 0;
  const day = utcDay();
  const br = background ? r : 0, bw = background ? w : 0;
  const jobKey = String(job || "other").replace(/[^a-z0-9_]/gi, "_");
  const fresh = JSON.stringify({ day, reads: r, writes: w, bg_reads: br, bg_writes: bw, ["r_" + jobKey]: r, ["w_" + jobKey]: w });
  try {
    const row = await raw.DB.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('d1_usage_v1', ?1, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET updated_at=datetime('now'), value = CASE WHEN json_valid(settings.value) AND json_extract(settings.value,'$.day') = ?2 THEN json_set(settings.value, " +
      "'$.reads', CAST(COALESCE(json_extract(settings.value,'$.reads'),0) + ?3 AS INTEGER), " +
      "'$.writes', CAST(COALESCE(json_extract(settings.value,'$.writes'),0) + ?4 AS INTEGER), " +
      "'$.bg_reads', CAST(COALESCE(json_extract(settings.value,'$.bg_reads'),0) + ?5 AS INTEGER), " +
      "'$.bg_writes', CAST(COALESCE(json_extract(settings.value,'$.bg_writes'),0) + ?6 AS INTEGER), " +
      "?7, CAST(COALESCE(json_extract(settings.value, ?7),0) + ?3 AS INTEGER), " +
      "?8, CAST(COALESCE(json_extract(settings.value, ?8),0) + ?4 AS INTEGER)) ELSE ?1 END RETURNING value"
    ).bind(fresh, day, r, w, br, bw, "$.r_" + jobKey, "$.w_" + jobKey).first();
    const v = row && row.value ? JSON.parse(row.value) : null;
    if (v) d1UsageCache = { at: Date.now(), value: v };
    return v;
  } catch (e) {
    console.error("zxys-collect d1 usage flush failed", e && e.message ? e.message : e);
    return null;
  }
}
export async function d1BudgetExceeded(env) {
  try {
    const u = await getD1Usage(env);
    const lim = d1Limits(rawEnvOf(env));
    return u.day === utcDay() && (u.reads >= lim.reads * D1_GUARD_RATIO || u.writes >= lim.writes * D1_GUARD_RATIO);
  } catch { return true; }
}
// 后台任务统一入口：guarded=true 的是可选活，超 70% 跳过；都计量，结束时写一次总账
export async function runD1Job(env, name, guarded, fn) {
  const raw = rawEnvOf(env);
  if (guarded && await d1BudgetExceeded(raw)) {
    console.log("zxys-collect d1 guard: skip " + name + " (今日 D1 用量已过 " + Math.round(D1_GUARD_RATIO * 100) + "%)");
    return { skipped: true, reason: "d1_budget" };
  }
  const meter = createD1Meter();
  try { return await fn(meteredEnv(raw, meter)); }
  finally { await flushD1Usage(raw, meter, name, true); }
}
// 用户请求（含管理操作）的用量：isolate 级攒账，门槛到了顺手落盘
export const userD1Meter = createD1Meter();
export let userD1FlushAt = Date.now();
export function maybeFlushUserD1(env, ctx) {
  const m = userD1Meter;
  if (!m.reads && !m.writes) return;
  if (m.reads < 20000 && m.writes < 500 && Date.now() - userD1FlushAt < 600000) return;
  userD1FlushAt = Date.now();
  const p = flushD1Usage(env, m, "user", false).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}
