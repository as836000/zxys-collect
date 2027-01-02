// ---------- Cron（*/30）：按 30 分钟槽位分派采集/维护/回填/检测/直播刷新，全部经 D1 计量与护栏 ----------
import { backfillItemGrams, refreshListCounts } from "./catalog/queries.js";
import { runD1Job } from "./d1guard.js";
import { refreshLiveCache } from "./live.js";
import { runPlayChecks } from "./playcheck.js";
import { syncCronBatch } from "./sync.js";
import { requireDb } from "./util.js";
import { runWebMaintenance } from "./web/tasks.js";

export async function handleScheduled(event, env, ctx) {
  const run = (async () => {
    try {
      requireDb(env);
      // D1 止血（2026-12-19 Lin：没看一集就要打满）：闲时接近零读。
      // 采集+网页维护 6 小时一轮（2026-12-22 Lin 定：D1 日读约25%，加密到约50%），播放检测仍一天一次；其余轮次直接返回不查库。
      const slot = Math.floor((event && event.scheduledTime ? event.scheduledTime : Date.now()) / (30 * 60 * 1000));
      // D1 护栏（2027-01）：每个任务计量并写一次当天总账；可选活（维护/回填/检测）当天用量过 70% 跳过，采集同步与计数刷新照跑。
      if (slot % 12 === 0) {
        await runD1Job(env, "cron_sync", false, (e) => syncCronBatch(e));
        await runD1Job(env, "cron_web", true, (e) => runWebMaintenance(e));
        try { await runD1Job(env, "cron_counts", false, (e) => refreshListCounts(e)); } catch {}
      }
      if (slot % 4 === 0) await runD1Job(env, "cron_grams", true, (e) => backfillItemGrams(e, 150)); // 二字组存量回填：每 2 小时 150 条，写额度内慢慢补完自动切换
      // 播放检测+测速（2027-01-02）：免费档每次调用外部请求上限 50，一轮只能实查约 12–20 条（预算见 playcheck.js），
      // 所以除了 slot%4==2，slot%4==0 里不跑采集（slot%12!=0，采集要用外部请求）的槽也查，一天 20 轮约 300 条真查。
      if (slot % 4 === 2 || (slot % 4 === 0 && slot % 12 !== 0)) await runD1Job(env, "cron_play", true, (e) => runPlayChecks(e, 30));
      // 直播表预热+探活轮转（2026-12-29 首线慢）：奇数槽是空档，每小时刷一次，
      // 每轮探最旧 12 条线，死线不排首线。origin 从现表代理地址取（主/备用各用各的）。
      if (slot % 2 === 1) {
        try {
          await runD1Job(env, "cron_live", false, async (e) => {
            const row = await e.DB.prepare("SELECT value FROM settings WHERE key='live_cache_v9'").first();
            const txt = row && row.value ? (JSON.parse(row.value).txt || '') : '';
            const m = txt.match(/,(https:\/\/[^/,\s]+)\/live\/play\.m3u8/);
            if (m) await refreshLiveCache(e, m[1]);
          });
        } catch {}
      }
    } catch (e) {
      console.error("zxys-collect scheduled sync failed", e && e.message ? e.message : e);
    }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(run);
  else await run;
}
