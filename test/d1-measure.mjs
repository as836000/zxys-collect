// D1 行数实测（本地 miniflare，meta.rows_read/rows_written 与线上同口径）：造一份接近线上规模的假库，
// 量单条入库/更新/回填的写行数。用法：先 wrangler d1 migrations apply zxys-collect --local（空库），再 node test/d1-measure.mjs [条目数]
// 结果写进 docs/D1-budget.md 的假设栏；数据全是随机假片名，不碰线上。
import { getPlatformProxy } from "wrangler";
const N = parseInt(process.argv[2] || "10000", 10);
const { env, dispose } = await getPlatformProxy({ configPath: new URL("../wrangler.toml", import.meta.url).pathname });
const db = env.DB;
const m = (r) => ({ read: r.meta.rows_read, written: r.meta.rows_written });
const out = {};
await db.prepare("INSERT OR IGNORE INTO sources (id, name, api_url, kind, enabled) VALUES (1,'假源','http://127.0.0.1:8788/api.php/provide/vod/','maccms',1)").run();
const cats = ["电影", "电视剧", "动漫", "综艺", "短剧"];
function title(i) { let t = ""; const len = 4 + (i % 6); for (let k = 0; k < len; k++) t += String.fromCharCode(0x4e00 + ((i * 7919 + k * 104729) % 3000)); return t; }
// 1) 单条新片入库（含 items 各索引 + item_grams 触发器）
const ins = (i) => db.prepare("INSERT INTO items (source_id, source_vod_id, title, sub_title, type_name, category, year, pic, remarks, play_from, play_url, content) VALUES (1,?,?,?,?,?,?,?,?,?,?,?)")
  .bind(String(i), title(i), i % 3 ? "" : "第" + (i % 9 + 1) + "季", cats[i % 5], cats[i % 5], String(2000 + (i % 27)), "https://img.example/p" + i + ".jpg", "更新至" + (i % 40) + "集", "测试线路", "第1集$https://v.example/" + i + ".m3u8", "简介".repeat(20));
out.insert_one_item = m(await ins(0).run());
// 批量造库（batch 每 200 条）
for (let i = 1; i < N; i += 200) {
  const stmts = []; for (let k = i; k < Math.min(N, i + 200); k++) stmts.push(ins(k)); await db.batch(stmts);
}
out.items = (await db.prepare("SELECT COUNT(*) c FROM items").first()).c;
out.item_grams = (await db.prepare("SELECT COUNT(*) c FROM item_grams").first()).c;
// 2) 更新：字段没变（UPSERT WHERE 挡掉）/ 改备注 / 改片名
const UPSERT = "INSERT INTO items (source_id, source_vod_id, title, remarks) VALUES (1,?,?,?) ON CONFLICT(source_id, source_vod_id) DO UPDATE SET title=excluded.title, remarks=excluded.remarks, updated_at=datetime('now') WHERE items.title IS NOT excluded.title OR items.remarks IS NOT excluded.remarks";
const t5 = title(5), r5 = (await db.prepare("SELECT remarks FROM items WHERE source_vod_id='5'").first()).remarks;
out.upsert_unchanged = m(await db.prepare(UPSERT).bind("5", t5, r5).run());
out.upsert_remarks_changed = m(await db.prepare(UPSERT).bind("5", t5, "更新至99集").run());
out.upsert_title_changed = m(await db.prepare(UPSERT).bind("5", t5 + "新", "更新至99集").run());
out.grams_after_rename_ok = (await db.prepare("SELECT COUNT(*) c FROM item_grams WHERE item_id=(SELECT id FROM items WHERE source_vod_id='5')").first()).c;
out.delete_one_item = m(await db.prepare("DELETE FROM items WHERE source_vod_id='6'").run());
out.grams_left_for_deleted = (await db.prepare("SELECT COUNT(*) c FROM item_grams WHERE item_id=7").first()).c;
// 3) 典型读：首页一页、分类页、按二字组搜、instr 全表搜、COUNT、计数刷新 GROUP BY、播放检测选行
out.home_page = m(await db.prepare("SELECT id,title FROM items WHERE play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0)=0 ORDER BY updated_at DESC, id DESC LIMIT 40").all());
out.category_page = m(await db.prepare("SELECT id,title FROM items WHERE category=? AND play_url <> '' AND COALESCE(check_status,'') <> 'dead' AND COALESCE(check_fails,0)=0 ORDER BY updated_at DESC, id DESC LIMIT 20").bind("电视剧").all());
const kw = title(1234).slice(1, 4);
out.search_grams = m(await db.prepare("SELECT id,title FROM items WHERE id IN (SELECT item_id FROM item_grams WHERE gram=?) AND instr(lower(title), lower(?))>0 LIMIT 30").bind(kw.slice(0, 2), kw).all());
out.search_instr_fullscan = m(await db.prepare("SELECT id,title FROM items WHERE instr(lower(COALESCE(title,'')), lower(?))>0 OR instr(lower(COALESCE(actor,'')), lower(?))>0 LIMIT 30").bind(kw, kw).all());
out.count_all = m(await db.prepare("SELECT COUNT(*) c FROM items").all());
out.refresh_counts_groupby = m(await db.prepare("SELECT category, year, COUNT(*) c FROM items WHERE play_url <> '' GROUP BY category, year").all());
out.play_check_select = m(await db.prepare("SELECT id,play_url FROM items WHERE play_url<>'' ORDER BY checked_at ASC LIMIT 60").all());
out.play_check_update_one = m(await db.prepare("UPDATE items SET check_status='', check_fails=0, checked_at=datetime('now'), check_ms=123 WHERE id=?").bind(77).run());
// 4) 二字组回填 150 条（先删掉这 150 条的 gram 模拟存量未回填）
await db.prepare("DELETE FROM item_grams WHERE item_id BETWEEN 1001 AND 1150").run();
out.backfill_150 = m(await db.prepare(
  "INSERT OR IGNORE INTO item_grams(gram,item_id) WITH RECURSIVE src(id,t) AS (SELECT id, lower(coalesce(title,'')||' '||coalesce(sub_title,'')) FROM items WHERE id>? AND id<=?), " +
  "s(id,t,i) AS (SELECT id,t,1 FROM src UNION ALL SELECT id,t,i+1 FROM s WHERE i<length(t)-1) SELECT substr(t,i,2),id FROM s WHERE substr(t,i,1)<>' ' AND substr(t,i+1,1)<>' '").bind(1000, 1150).run());
console.log(JSON.stringify(out, null, 1));
await dispose();
