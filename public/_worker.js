// Cloudflare Pages Advanced Mode：一个 Worker 同时处理 /api/* 和静态资源
// 统计数据放在 KV（命名空间 OTAKU_KV），两个 key 各存一份 JSON：
//   stats -> { 作品标题: [不知道, 只听过名字, 看过玩过, 沉迷过] }
//   ages  -> { otaku: { 宅龄: 人数 }, real: { 实际年龄: 人数 } }

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const MAX_TITLE = 200;
const MAX_ANSWERS = 200;
const AGE_MIN = 1, AGE_MAX = 120;

const json = (body, init = {}) => new Response(JSON.stringify(body), { headers: JSON_HEADERS, ...init });
const validAge = (v) => Number.isInteger(v) && v >= AGE_MIN && v <= AGE_MAX;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api(request, url, env);
    return env.ASSETS.fetch(request);
  },
};

async function api(request, url, env) {
  const route = url.pathname.slice(5); // 去掉 "/api/"

  if (request.method === "GET" && route === "stats") {
    return json(await env.OTAKU_KV.get("stats", "json") ?? {});
  }
  if (request.method === "GET" && route === "ages") {
    return json(await env.OTAKU_KV.get("ages", "json") ?? { otaku: {}, real: {} });
  }
  if (request.method === "POST" && route === "submit") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "bad json" }, { status: 400 });
    }
    // answers 是 [{ t: 作品标题, a: 0～3 }]，otaku / real 是 1～120 的整数，不符合的条目直接丢掉
    const answers = Array.isArray(body?.answers)
      ? body.answers
          .filter((x) => x && typeof x.t === "string" && x.t.length <= MAX_TITLE && Number.isInteger(x.a) && x.a >= 0 && x.a <= 3)
          .slice(0, MAX_ANSWERS)
      : [];
    const ages = {};
    for (const k of ["otaku", "real"]) if (validAge(body?.[k])) ages[k] = body[k];
    if (!answers.length && !Object.keys(ages).length) return json({ error: "empty" }, { status: 400 });

    const kv = env.OTAKU_KV;
    const stats = (await kv.get("stats", "json")) ?? {};
    const dist = (await kv.get("ages", "json")) ?? { otaku: {}, real: {} };
    for (const { t, a } of answers) (stats[t] ??= [0, 0, 0, 0])[a] += 1;
    for (const [k, v] of Object.entries(ages)) {
      const key = String(v);
      dist[k][key] = (dist[k][key] ?? 0) + 1;
    }
    if (answers.length) await kv.put("stats", JSON.stringify(stats));
    if (Object.keys(ages).length) await kv.put("ages", JSON.stringify(dist));
    return json({ ok: true });
  }
  return json({ error: "not found" }, { status: 404 });
}
