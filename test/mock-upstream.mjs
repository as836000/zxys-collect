// 本地测试用的假上游（虚构数据，不代表任何真实站点）
// 启动：npm run mock   （端口 8788）
// 路径：
//   /api.php/provide/vod/        标准 MacCMS provide 形状
//   /xinlangapi.php/provide/vod/ 变体形状（同参数兼容性测试）
//   /inc/api_mac10.php/          变体形状
//   /generic-list.json           通用 JSON 数组
//   /api/json                    非标准接口形状（应被标 unsupported，不走 MacCMS 解析）
import http from "node:http";

const PORT = 8788;

function makeItem(id, extra = {}) {
  return {
    vod_id: id,
    vod_name: "测试片目" + id,
    vod_sub: "虚构副标题" + id,
    type_id: id % 2 === 0 ? 2 : 1,
    type_name: id % 2 === 0 ? "电视剧" : "电影",
    vod_pic: "https://example.com/poster" + id + ".jpg",
    vod_remarks: "HD",
    vod_year: "2026",
    vod_area: "测试地区",
    vod_lang: "国语",
    vod_actor: "测试演员甲/乙",
    vod_director: "测试导演",
    vod_content: "这是一条本地测试用的虚构简介，不对应任何真实影片。",
    vod_play_from: "测试线路",
    vod_play_url: "第1集$http://127.0.0.1:8788/video" + id + "-1.m3u8#第2集$http://127.0.0.1:8788/video" + id + "-2.m3u8",
    vod_down_from: "",
    vod_down_url: "",
    vod_time: "2026-12-01 10:00:00",
    ...extra,
  };
}

// 分页：每页 2 条，第 2 页含一条 101 的更新（测去重 upsert）
const PAGES = {
  1: [makeItem(101), makeItem(102)],
  2: [makeItem(103), makeItem(101, { vod_remarks: "更新HD", vod_time: "2026-12-17 09:00:00" })],
  3: [makeItem(104), makeItem(105, { vod_play_url: "第1集$http://127.0.0.1:8788/dead105.m3u8" }),
    // 同名死源条目：第一线分享页、第二线 m3u8 已 404（仿量子藏海传，检测须查 m3u8 线）
    makeItem(106, { vod_name: "测试片目101", vod_play_from: "分享线$$$m3u8线", vod_play_url: "第1集$http://127.0.0.1:8788/share106$$$第1集$http://127.0.0.1:8788/dead106.m3u8" })],
};
const PAGECOUNT = 3;
const ALL = [makeItem(101), makeItem(102), makeItem(103), makeItem(104), makeItem(105, { vod_play_url: "第1集$http://127.0.0.1:8788/dead105.m3u8" }),
  makeItem(106, { vod_name: "测试片目101", vod_play_from: "分享线$$$m3u8线", vod_play_url: "第1集$http://127.0.0.1:8788/share106$$$第1集$http://127.0.0.1:8788/dead106.m3u8" })];
// 只在上游、同步分页采不到的条目（测搜索透传/详情兜底/成人过滤）
const EXTRA = [
  makeItem(201, { vod_name: "上游独有剧", vod_sub: "同步采不到" }),
  makeItem(203, { vod_name: "详情兜底剧", vod_sub: "本地没有" }),
  makeItem(204, { vod_name: "上游独有剧成人版", type_id: 9, type_name: "成人" }),
  makeItem(205, { vod_name: "网页独有剧", vod_sub: "网页先采到" }),
  // 只有量子死线的片（仿《狂飙》只有量子条目）：输出层应屏蔽并标注暂无可用线路
  makeItem(206, { vod_name: "量子独有剧", vod_play_from: "liangzi$$$lzm3u8", vod_play_url: "第1集$http://127.0.0.1:8788/share206$$$第1集$http://127.0.0.1:8788/dead206.m3u8" }),
  // 正剧在上游搜索第 2 页（仿如意搜《狂飙》）
  makeItem(207, { vod_name: "分页正剧" }),
  // 服务端测速（2027-01-02）：同名两条，慢线首分片约 210kbps，快线走 master→子列表→首分片瞬间下完；快的应排前面
  makeItem(211, { vod_name: "测速剧", vod_remarks: "慢片", vod_play_from: "慢线", vod_play_url: "第1集$http://127.0.0.1:8788/spd/slow211.m3u8" }),
  makeItem(212, { vod_name: "测速剧", vod_remarks: "快片", vod_play_from: "快线", vod_play_url: "第1集$http://127.0.0.1:8788/spd/fast212.m3u8" }),
];

function sendJson(res, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:8788");
  console.log("MOCK_REQ " + u.pathname + u.search);
  const path = u.pathname.toLowerCase();
  if (path.startsWith("/video")) {
    if (req.method === "HEAD") { res.writeHead(206, { "Content-Type": "application/vnd.apple.mpegurl" }); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    if (path.includes("101-2")) return res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n2000k/hls/index.m3u8\n");
    if (path.includes("101-1")) {
      const main = Array.from({length: 20}, (_, i) => "#EXTINF:4.0,\nseg" + i + ".ts").join("\n");
      const ad = "#EXT-X-DISCONTINUITY\n#EXTINF:5.0,\nhttp://127.0.0.1:8788/ads/ad1.ts\n#EXTINF:5.0,\nhttp://127.0.0.1:8788/ads/ad2.ts\n#EXT-X-DISCONTINUITY\n";
      return res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n" + main.split("\n").slice(0, 20).join("\n") + "\n" + ad + main.split("\n").slice(20).join("\n") + "\n#EXT-X-ENDLIST\n");
    }
    return res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXT-X-ENDLIST\n");
  }
  // 测速用：列表与分片（快分片 256KB 一次发完；慢分片 64KB 每 350ms 发 8KB，约 2.5 秒 ≈ 210kbps）
  if (path === "/spd/slow211.m3u8") {
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    return res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\n/spdseg/slow0.ts\n#EXTINF:4.0,\n/spdseg/slow1.ts\n#EXT-X-ENDLIST\n");
  }
  if (path === "/spd/fast212.m3u8") {
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    return res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\nfast212/index.m3u8\n");
  }
  if (path === "/spd/fast212/index.m3u8") {
    res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    return res.end("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXT-X-ENDLIST\n");
  }
  if (path.startsWith("/spd/fast212/seg")) {
    const buf = Buffer.alloc(256 * 1024, 0x47);
    res.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": String(buf.length) });
    return res.end(buf);
  }
  if (path.startsWith("/spdseg/slow")) {
    res.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": String(64 * 1024) });
    let sent = 0;
    const tick = () => {
      if (res.destroyed) return;
      res.write(Buffer.alloc(8 * 1024, 0x47)); sent++;
      if (sent >= 8) return res.end();
      setTimeout(tick, 350);
    };
    return tick();
  }
  if (path.startsWith("/dead")) { res.writeHead(404); return res.end("gone"); }
  const isProvide =
    path.includes("/api.php/provide/vod") ||
    path.includes("xinlangapi.php/provide/vod") ||
    path.includes("api_mac10.php");

  if (isProvide) {
    const ac = (u.searchParams.get("ac") || "videolist").toLowerCase();
    if (ac === "list") {
      return sendJson(res, {
        code: 1, page: 1, pagecount: 1, limit: 20, total: ALL.length,
        class: [
          { type_id: 1, type_name: "电影", type_pid: 0 },
          { type_id: 2, type_name: "电视剧", type_pid: 0 },
        ],
        list: PAGES[1],
      });
    }
    if (ac === "detail") {
      const ids = (u.searchParams.get("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);
      const list = [...ALL, ...EXTRA].filter((it) => ids.includes(String(it.vod_id)));
      return sendJson(res, { code: 1, list });
    }
    const wd = (u.searchParams.get("wd") || "").trim();
    if (wd === "分页正剧") {
      const pg = parseInt(u.searchParams.get("pg") || "1", 10) || 1;
      const list = pg === 1 ? [makeItem(208, { vod_name: "分页正剧外传" })] : EXTRA.filter((it) => it.vod_id === 207);
      return sendJson(res, { code: 1, msg: "", page: pg, pagecount: 2, limit: 20, total: 2, list });
    }
    if (wd) {
      const list = [...ALL, ...EXTRA].filter((it) => it.vod_name.includes(wd));
      return sendJson(res, { code: 1, msg: "", page: 1, pagecount: 1, limit: 20, total: list.length, list });
    }
    const pg = parseInt(u.searchParams.get("pg") || "1", 10) || 1;
    return sendJson(res, {
      code: 1, msg: "", page: pg, pagecount: PAGECOUNT, limit: 2, total: 5,
      list: PAGES[pg] || [],
    });
  }

  if (path.includes("generic-list")) {
    const pg = parseInt(u.searchParams.get("pg") || u.searchParams.get("page") || "1", 10) || 1;
    const all = ALL.map((it) => ({ id: it.vod_id, name: it.vod_name, type_name: it.type_name, year: it.vod_year, pic: it.vod_pic, play_url: it.vod_play_url, play_from: it.vod_play_from }));
    return sendJson(res, { list: all.slice((pg - 1) * 2, pg * 2), pagecount: 3 });
  }

  if (path.includes("/api/json")) {
    return sendJson(res, { code: 0, msg: "nonstandard shape", data: [{ foo: "bar" }] });
  }

  // MacCMS 类网页源（小宝式）：详情 sid/nid 集数 + 播放页 player_aaaa
  if (/^\/index\.php\/vod\/detail\/id\/9001\.html$/.test(path)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><html><head><title>小宝测试剧 - 假小宝</title><meta property="og:title" content="小宝测试剧"><meta property="og:description" content="小宝式网页剧简介"><meta property="og:image" content="https://example.com/xb-800x1200.jpg"></head><body>
      <a href="/index.php/vod/play/id/9001/sid/1/nid/1.html">立即播放</a>
      <a href="/index.php/vod/play/id/9001/sid/1/nid/1.html">第01集</a>
      <a href="/index.php/vod/play/id/9001/sid/1/nid/2.html">第02集</a>
      <a href="/index.php/vod/play/id/9001/sid/1/nid/3.html">第03集</a>
      <a href="/index.php/vod/play/id/9001/sid/2/nid/1.html">HD中字</a>
    </body></html>`);
  }
  const playM = path.match(/^\/index\.php\/vod\/play\/id\/9001\/sid\/(\d+)\/nid\/(\d+)\.html$/);
  if (playM) {
    const sid = playM[1], nid = Number(playM[2]);
    const pa = { flag: "play", encrypt: 0, url: `http://127.0.0.1:8788/xb${sid}-${nid}.m3u8`, url_next: nid < 3 ? `http://127.0.0.1:8788/xb${sid}-${nid + 1}.m3u8` : "", from: "rym3u8", id: "9001", sid: Number(sid), nid };
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><html><head><title>播放</title></head><body><script>var player_aaaa=${JSON.stringify(pa)}</script></body></html>`);
  }

  if (path.startsWith("/web/") || /^\/(?:tv|movie|person)\/\d+/.test(path)) {
    const html = (title, desc, img = "/poster.jpg", rating = "") => `<!doctype html><html><head><title>${title}</title><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${img}"><script type="application/ld+json">{"@type":"Movie","name":"${title}","datePublished":"2026-01-01","director":{"name":"测试导演"},"actor":[{"name":"测试演员"}]${rating ? `,"aggregateRating":{"ratingValue":"${rating}"}` : ""}}</script></head><body>${title}</body></html>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (/^\/tv\/\d+\/season\//.test(path)) return res.end(html("TMDB季页不应采", "季子页不应被搜索采集识别。"));
    if (path.startsWith("/person/")) return res.end(html("TMDB人物不应采", "人物页不应被搜索采集识别。"));
    if (/^\/tv\/225008(?:-|$)/.test(path)) return res.end(html("TMDB测试剧", "TMDB式电视剧详情简介。", "https://example.com/tmdb-tv-800x1200.jpg", "8.1"));
    if (/^\/movie\/12345(?:-|$)/.test(path)) return res.end(html("TMDB测试电影", "TMDB式电影详情简介。", "https://example.com/tmdb-movie-800x1200.jpg", "8.2"));
    if (path.includes("adult")) return res.end(html("成人测试页", "应被硬排除"));
    if (path.includes("/match.html")) return res.end(html("测试片目101", "网页补全的简介，比上游长很多很多，用来验证合并补全简介和大海报。", "https://example.com/big-poster-1200x1800.jpg", "8.8"));
    if (path.includes("/unmatched.html")) return res.end(html("网页独有剧", "带独有关键词的网页简介，本地还没采到这部剧。", "https://example.com/web-only-800x1200.jpg", "7.9"));
    if (path.includes("/nosource.html")) return res.end(html("找不到的剧XYZ", "上游也没有这部剧，详情应返回暂无播放源不崩。"));
    if (path.includes("search")) return res.end(`<!doctype html><html><head><title>搜索</title></head><body><a href="/web/detail2.html">详情二</a><a href="/tv/225008?language=zh-CN">海报</a><a href="/tv/225008?language=zh-CN">TMDB测试剧</a><a href="/movie/12345-test-movie?language=zh-CN">TMDB测试电影</a><a href="/person/999?language=zh-CN">人物</a><a href="/tv/225008/season/1?language=zh-CN">第1季</a></body></html>`);
    return res.end(html("网页测试片", "虚构网页简介"));
  }

  if (path.includes("redir-private")) {
    res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
    return res.end();
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "mock 404" }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("mock upstream listening on http://127.0.0.1:" + PORT);
});
