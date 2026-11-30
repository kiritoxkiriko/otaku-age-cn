// 并发调用 DeepSeek 4.1 flash，把日文作品名/类型/分类翻成简体中文
// 用法：node translate.cjs  （结果写到 ../data/zh.json，可重复运行，只翻没翻过的）
const fs = require("fs");
const path = require("path");

const BASE = "http://127.0.0.1:3425/v1";
const MODEL = "lingzhi/deepseek-v4.1-flash";
const CONCURRENCY = 8;
const BATCH = 20;
const SRC = path.resolve(__dirname, "../public/data");
const OUT = path.resolve(__dirname, "../public/data/zh.json");

const works = JSON.parse(fs.readFileSync(path.join(SRC, "works.json"), "utf8"));
const types = JSON.parse(fs.readFileSync(path.join(SRC, "types.json"), "utf8"));
const names = JSON.parse(fs.readFileSync(path.join(SRC, "names.json"), "utf8"));

// 原站 40 条「显示名」：带（初代）等后缀，单独翻，优先于普通译名
const zh = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { works: {}, cats: {}, types: {} };

// ---- 收集待翻条目 ----
const items = []; // { key, ja, kind }
for (const [y, cats] of Object.entries(works)) {
  for (const [cat, titles] of Object.entries(cats)) {
    for (const t of titles) {
      const ja = names[t] ?? t; // 显示名优先
      if (!zh.works[t]) items.push({ key: t, ja, kind: "work", cat });
    }
  }
}
const catSet = [...new Set(Object.values(works).flatMap((c) => Object.keys(c)))];
for (const c of catSet) if (!zh.cats[c]) items.push({ key: c, ja: c, kind: "cat" });
for (const t of types) {
  if (!zh.types[t.id]) items.push({ key: t.id, ja: t.name, desc: t.desc, kind: "type" });
}

console.log(`待翻: ${items.length} 条（works=${Object.keys(zh.works).length} cats=${Object.keys(zh.cats).length} types=${Object.keys(zh.types).length}）`);

// ---- prompt ----
const SYSTEM = [
  "你是资深 ACG 译者，把日本御宅文化相关的作品名、类型名翻成中国大陆通行的简体中文译名。",
  "规则：",
  "1. 用大陆最通行的官方或民间译名（例如 風の谷のナウシカ→风之谷，ドラゴンクエスト→勇者斗恶龙，ときめきメモリアル→心跳回忆）。",
  "2. 没有通行译名的，按意思翻成自然的简体中文；日文假名人名按音译，汉字保留。",
  "3. 括号里的「（初代）」「（1期）」「（アニメ）」「（テレビアニメ第3シリーズ）」这类区分后缀也要翻（→（初代）（第1期）（动画）（第3作））。",
  "4. 英文名、英文缩写（如 Minecraft、Undertale、SMAP）原样保留。",
  "5. 输出严格 JSON，不要解释、不要 markdown 代码块。",
].join("\n");

function buildPrompt(batch) {
  const lines = batch.map((it, i) => {
    if (it.kind === "type") return `${i + 1}. [类型名] ${it.ja}\n   [类型描述] ${it.desc}`;
    return `${i + 1}. ${it.ja}`;
  });
  const schema = batch.some((x) => x.kind === "type")
    ? '输出格式：{"items":[{"zh":"译名","desc":"描述译文"}, ...]}，普通条目 desc 可省略'
    : '输出格式：{"items":[{"zh":"译名"}, ...]}';
  return `把下面 ${batch.length} 条翻成简体中文：\n${lines.join("\n")}\n\n${schema}`;
}

function parseItems(text) {
  let s = text.trim();
  s = s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const j = JSON.parse(s);
  if (!Array.isArray(j.items)) throw new Error("no items array");
  return j.items;
}

async function call(prompt) {
  const r = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.choices[0].message.content;
}

async function runBatch(batch, idx) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const text = await call(buildPrompt(batch));
      const items = parseItems(text);
      if (items.length !== batch.length) throw new Error(`count mismatch ${items.length} != ${batch.length}`);
      for (let i = 0; i < batch.length; i++) {
        const it = batch[i], out = items[i];
        if (!out || !out.zh) throw new Error(`empty zh at ${i}`);
        if (it.kind === "work") zh.works[it.key] = out.zh.trim();
        else if (it.kind === "cat") zh.cats[it.key] = out.zh.trim();
        else zh.types[it.key] = { name: out.zh.trim(), desc: (out.desc ?? "").trim() };
      }
      return;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw new Error("unreachable");
}

(async () => {
  const batches = [];
  for (let i = 0; i < items.length; i += BATCH) batches.push(items.slice(i, i + BATCH));
  let done = 0, failed = [];
  let cursor = 0;
  async function worker() {
    while (cursor < batches.length) {
      const i = cursor++;
      try {
        await runBatch(batches[i], i);
        done++;
        if (done % 5 === 0 || done === batches.length) {
          fs.writeFileSync(OUT, JSON.stringify(zh, null, 1));
          process.stdout.write(`\r${done}/${batches.length} 批`);
        }
      } catch (e) {
        failed.push({ i, msg: e.message });
        console.error(`\nbatch ${i} failed: ${e.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  fs.writeFileSync(OUT, JSON.stringify(zh, null, 1));
  console.log(`\n完成：works=${Object.keys(zh.works).length}/${638} cats=${Object.keys(zh.cats).length} types=${Object.keys(zh.types).length} 失败批次=${failed.length}`);
  if (failed.length) process.exit(1);
})();
