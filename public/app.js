(() => {
  "use strict";

  // ---------- 設定 ----------
  const MIN_Q = 45;          // 最低これだけは聞く
  const MAX_Q = 90;          // 最長でもここで当てる
  const STOP_CONF = 0.93;    // 確信度がこれを超えたら当てる
  const EXPLORE_N = 8;       // 最初の◯問は全年代から均等に出す
  const EXPLORE_RATE = 0.2;  // 以降も、この割合は全年代から出す（思い込みを防ぐ）
  const WINDOW = 2;          // 確信度＝推定した年 ±2年 に収まる確率
  const SIGMA = 4;           // 全盛期から何年離れると知らなくなっていくか
  const PEAK_AGE = 15;       // オタク全盛期＝中学〜高校のまんなか（13歳からハマり始める想定）
  const PEAK_FROM = 1975, PEAK_TO = 2025; // 全盛期の候補
  // タイプ探り：同じタイプの作品に「ハマってた・見てた」と答えたら、続けて同じタイプを出す
  const TYPE_EXPLORE_RATE = 0.35; // まだ出ていないタイプの作品を、わざと出す割合
  const CHAIN_START_1 = 0.8; // そのタイプで1つ目のヒット後に続けて出す確率
  const CHAIN_START_2 = 0.9; // 2つ目以降のヒット後
  const CHAIN_MAX = 4;       // 1回の連続で最大何問
  const PROBE_HITS = 2;      // このヒット数から「もしかして、○○も好きですか？」と聞く
  // タイプ判定：ヒット2つ以上・点数5以上・聞いた中の半分以上がヒット
  const TYPE_MIN_HITS = 2, TYPE_MIN_SCORE = 5, TYPE_MIN_RATE = 0.5, TYPE_SHOW = 3;
  const TYPE_BIG = 10, TYPE_MIN_HITS_BIG = 3; // 10作品以上のタイプは当たり3つ以上
  const LABELS = { 3: "沉迷过", 2: "看过·玩过", 1: "只听过名字", 0: "不知道" };
  const THIS_YEAR = new Date().getFullYear();

  const $ = (id) => document.getElementById(id);
  const screens = { start: $("start"), quiz: $("quiz"), guess: $("guess"), result: $("result") };

  // 中文译名（zh.json 的 works）。没有的条目把文章名末尾的「 (〜)」去掉
  let names = {};
  const displayName = (title) => names[title] ?? title.replace(/\s*\((?:[^()]*)\)$/, "");
  // 结果页的作品链接：和原站一样，链到日文维基百科
  const wikiUrl = (title) =>
    "https://ja.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/");
  // 年齢の手がかりとしての強さ（weights.json。ジブリのように世代を問わず見られている作品は弱い。ないものは1）
  let weights = {};
  // 「見てた」では数えず「ハマってた」だけで判定するタイプ（みんな見ているので）
  const HAMARI_ONLY = new Set(["ghibli"]);
  const isHit = (type, a) => (HAMARI_ONLY.has(type.id) ? a === 3 : a >= 2);
  const rand = (a) => a[Math.floor(Math.random() * a.length)];
  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const toHalf = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[\s　]/g, "").replace(/岁$/, "");

  let allWorks = [];
  let workByTitle = new Map();
  let types = [];          // [{id, name, desc, titles}]
  let typesOf = new Map(); // title -> [type]
  let minYear = 0, maxYear = 0;
  let stats = {};          // みんなの回答 { title: [a0, a1, a2, a3] }
  let questions = [];
  let answers = [];
  let exploreList = [];
  let chain = null;        // { type, len } 同じタイプを続けて出している最中
  let cooldown = new Map();// 外れたタイプは、しばらく（COOLDOWN問）続けて出さない
  const COOLDOWN = 6;
  const cooling = (id) => (cooldown.get(id) ?? -1) > answers.length;
  let idx = 0;
  let submitted = false;
  let guess = null;        // { peak, otakuAge, n }

  // ---------- 年代の推定 ----------
  // 全盛期が Y の人が、Y から d 年離れた作品にその答えをする確率
  //   実際の回答データに合わせた割合（[知らない, 名前だけ, 見てた, ハマってた]）。
  //   全盛期の作品でも「知らない」は2〜5割ある。人によって知っている量が違うので、濃い／ふつう／ライトの3通りを考える
  const LEVELS = [
    { far: [0.78, 0.18, 0.035, 0.005], near: [0.22, 0.42, 0.22, 0.14] }, // 濃い
    { far: [0.85, 0.12, 0.025, 0.005], near: [0.40, 0.36, 0.16, 0.08] }, // ふつう
    { far: [0.90, 0.08, 0.015, 0.005], near: [0.55, 0.30, 0.11, 0.04] }, // ライト
  ];
  function likelihood(lv, a, d) {
    const k = Math.exp(-(d * d) / (2 * SIGMA * SIGMA));
    return lv.far[a] * (1 - k) + lv.near[a] * k;
  }
  // 遊びに来る人は若い人が多いので、最初の見込みは2015年ごろを少しだけ重くする（答えが増えれば答えのほうが勝つ）
  const prior = (y) => -(((y - 2015) / 15) ** 2) / 2;
  const logSumExp = (xs) => { const m = Math.max(...xs); return m + Math.log(xs.reduce((s, v) => s + Math.exp(v - m), 0)); };

  // 各候補年が全盛期である確率
  function posterior() {
    const ys = [];
    for (let y = PEAK_FROM; y <= PEAK_TO; y++) ys.push(y);
    const logp = ys.map((y) => {
      const perLevel = LEVELS.map((lv) => {
        let s = 0;
        for (let i = 0; i < answers.length; i++) {
          s += (weights[questions[i].title] ?? 1) * Math.log(likelihood(lv, answers[i], Math.abs(questions[i].year - y)));
        }
        return s;
      });
      return prior(y) + logSumExp(perLevel);
    });
    const m = Math.max(...logp);
    const p = logp.map((v) => Math.exp(v - m));
    const total = p.reduce((a, b) => a + b, 0);
    return ys.map((y, i) => ({ y, p: p[i] / total }));
  }

  function estimate() {
    const post = posterior();
    let best = null;
    for (const { y } of post) {
      const inWin = post.filter((x) => Math.abs(x.y - y) <= WINDOW);
      const conf = inWin.reduce((s, x) => s + x.p, 0);
      if (!best || conf > best.conf) {
        const mean = inWin.reduce((s, x) => s + x.y * x.p, 0) / conf;
        best = { peak: Math.round(mean), conf };
      }
    }
    return { ...best, post };
  }

  const engaged = () => answers.some((a) => a >= 1);

  // ---------- タイプ ----------
  // そのタイプの作品への回答の集計
  function typeScore(type) {
    let hits = 0, score = 0, asked = 0;
    for (let i = 0; i < answers.length; i++) {
      if (!type.set.has(questions[i].title)) continue;
      asked++;
      if (isHit(type, answers[i])) { hits++; score += answers[i] === 3 ? 3 : 2; }
    }
    return { hits, score, asked };
  }

  function detectTypes() {
    const found = types
      .map((t) => ({ t, ...typeScore(t) }))
      // 作品数の多いタイプは、当たり3つ以上でないと出さない（偶然2つ当たっただけで称号がつかないように）
      .filter((x) => x.hits >= (x.t.titles.length >= TYPE_BIG ? TYPE_MIN_HITS_BIG : TYPE_MIN_HITS) &&
        x.score >= TYPE_MIN_SCORE && x.hits / x.asked >= TYPE_MIN_RATE)
      .sort((a, b) => b.score - a.score || b.hits - a.hits)
      .slice(0, TYPE_SHOW)
      .map((x) => x.t);
    if (!found.length && answers.filter((a) => a >= 2).length >= 6) {
      return [{ name: "什么都吃的杂食宅", desc: "不挑类型，好看的一律喜欢。" }];
    }
    return found;
  }

  const unaskedIn = (type) => {
    const asked = new Set(questions.map((q) => q.title));
    return type.titles.filter((t) => !asked.has(t));
  };

  // 答えたあと、同じタイプを続けて出すかを決める
  function updateChain(q, a) {
    if (q.chainType) {
      if (!chain) return;
      // 「知らない」か、「名前だけ知ってる」が2回続いたら打ち切り。1回の「名前だけ知ってる」は続ける
      const miss = a === 0 || (a === 1 && chain.weak >= 1) || (HAMARI_ONLY.has(chain.type.id) && a < 3);
      if (!miss && chain.len < CHAIN_MAX) {
        chain.weak = a === 1 ? chain.weak + 1 : 0;
        return;
      }
      if (miss) cooldown.set(q.chainType, answers.length + COOLDOWN); // 外れ → しばらく出さない
      chain = null;
      return;
    }
    if (a < 2 || chain) return;
    const cands = (typesOf.get(q.title) || [])
      .filter((t) => isHit(t, a) && !cooling(t.id) && unaskedIn(t).length)
      .map((t) => ({ t, ...typeScore(t) }))
      .sort((x, y) => y.score - x.score);
    if (!cands.length) return;
    const best = cands[0];
    if (Math.random() < (best.hits >= 2 ? CHAIN_START_2 : CHAIN_START_1)) chain = { type: best.t, len: 0, weak: 0 };
  }

  // ---------- 出題 ----------
  // 作品名の一覧から、全盛期に近いもの（近い順に3つのうちどれか）を選ぶ
  function nearPeak(titles, peak) {
    const ws = titles.map((t) => workByTitle.get(t));
    if (peak === null) return rand(ws);
    ws.sort((a, b) => Math.abs(a.year - peak) - Math.abs(b.year - peak));
    return rand(ws.slice(0, 3));
  }

  function makeExploreList() {
    const span = (maxYear - minYear + 1) / EXPLORE_N;
    const qs = [];
    for (let i = 0; i < EXPLORE_N; i++) {
      const lo = minYear + Math.floor(i * span), hi = Math.max(lo, minYear + Math.floor((i + 1) * span) - 1);
      const pool = allWorks.filter((w) => w.year >= lo && w.year <= hi);
      if (pool.length) qs.push(rand(pool));
    }
    return shuffle(qs);
  }

  function nextQuestion() {
    const asked = new Set(questions.map((q) => q.title));

    // 1. 同じタイプを続けて出している最中（全盛期に近い作品から）
    if (chain) {
      const left = unaskedIn(chain.type);
      if (left.length) {
        chain.len++;
        const w = nearPeak(left, engaged() ? estimate().peak : null);
        return { ...w, chainType: chain.type.id, probe: typeScore(chain.type).hits >= PROBE_HITS };
      }
      chain = null;
    }

    // 2. 最初は全年代から均等に
    const ex = exploreList.find((w) => !asked.has(w.title));
    if (ex) return { ...ex };

    const unasked = allWorks.filter((w) => !asked.has(w.title));
    if (!unasked.length) return null;
    const peakGuess = engaged() ? estimate().peak : null;

    // 3. まだ出ていないタイプを探る（全盛期に近い作品を選ぶ）
    if (Math.random() < TYPE_EXPLORE_RATE) {
      const fresh = types.filter((t) => !cooling(t.id) && typeScore(t).asked === 0 && unaskedIn(t).length);
      if (fresh.length) return { ...nearPeak(unaskedIn(rand(fresh)), peakGuess) };
    }

    // 4. 全盛期の見当に沿って年を選び、その年に近い作品
    let target;
    if (!engaged() || Math.random() < EXPLORE_RATE) {
      target = rand([...new Set(unasked.map((w) => w.year))]);
    } else {
      const post = estimate().post;
      let r = Math.random();
      target = post[post.length - 1].y;
      for (const x of post) { r -= x.p; if (r <= 0) { target = x.y; break; } }
    }
    const dist = Math.min(...unasked.map((w) => Math.abs(w.year - target)));
    return { ...rand(unasked.filter((w) => Math.abs(w.year - target) === dist)) };
  }

  // ---------- 画面 ----------
  function show(name) {
    for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
    $("foot-wiki").hidden = name !== "result"; // 作品リンクの注記は結果画面だけ
    $("share-wrap").hidden = name !== "result"; // 共有は結果画面だけ、控えめに
    window.scrollTo(0, 0);
  }

  function start() {
    flush(); // 前の診断で送っていない分があれば送る
    exploreList = makeExploreList();
    questions = [];
    answers = [];
    chain = null;
    cooldown = new Map();
    idx = 0;
    submitted = false;
    agesSent = false;
    guess = null;
    questions.push(nextQuestion());
    $("everyone").hidden = true;
    show("quiz");
    renderQuestion();
  }

  function renderConf() {
    const conf = answers.length && engaged() ? estimate().conf : 0;
    const pct = Math.round(conf * 100);
    $("conf-bar").style.width = `${pct}%`;
    $("conf-pct").textContent = `${pct}%`;
    document.querySelector(".conf").classList.toggle("high", conf >= 0.6);
  }

  function renderQuestion() {
    const q = questions[idx];
    $("q-no").textContent = idx + 1;
    $("q-meta").textContent = `${q.year}年前后·${q.cat}`;
    $("q-title").textContent = displayName(q.title);
    $("q-probe").hidden = $("q-probe-suf").hidden = !q.probe;
    $("q-title").classList.toggle("with-probe", Boolean(q.probe));
    $("prev").disabled = idx === 0;
    for (const b of document.querySelectorAll(".answers button")) {
      b.classList.toggle("picked", answers[idx] === Number(b.dataset.a));
    }
    if (idx > 0) renderEveryone(questions[idx - 1], answers[idx - 1]);
    else $("everyone").hidden = true;
    renderConf();
  }

  function answer(a) {
    // 戻ってから答え直したら、それ以降は出し直す
    answers[idx] = a;
    answers.length = idx + 1;
    questions.length = idx + 1;
    updateChain(questions[idx], a);
    const n = answers.length;

    // 当てるかどうか（同じタイプを探っている最中は待つ）
    if (n >= MIN_Q && (!chain || n >= MAX_Q)) {
      if (!engaged()) return showNoOtaku();
      const est = estimate();
      if (est.conf >= STOP_CONF || n >= MAX_Q) return showGuess(est);
    }

    const q = nextQuestion();
    if (!q) return engaged() ? showGuess(estimate()) : showNoOtaku();
    questions.push(q);
    idx++;
    renderQuestion();
  }

  function goBack() {
    if (idx === 0) return;
    idx--;
    chain = null; // 戻ったら同じタイプの連続はいったん終わり
    renderQuestion();
  }

  // ---------- みんなの回答 ----------
  function renderEveryone(q, mine) {
    const c = [...(stats[q.title] || [0, 0, 0, 0])];
    c[mine] += 1; // 自分の回答も含めて表示
    const n = c.reduce((s, v) => s + v, 0);
    $("ev-name").textContent = displayName(q.title);
    $("ev-n").textContent = `（${n.toLocaleString()}人）`;
    $("ev-bars").replaceChildren(
      ...[3, 2, 1, 0].map((a) => {
        const pct = Math.round((c[a] / n) * 100);
        const li = document.createElement("li");
        li.className = `a${a}${a === mine ? " mine" : ""}`;
        li.innerHTML = `<span class="lab"></span><span class="bar"><i style="width:${pct}%"></i></span><span class="pct">${pct}%</span>`;
        li.querySelector(".lab").textContent = LABELS[a];
        return li;
      })
    );
    $("everyone").hidden = false;
  }

  async function loadStats() {
    try {
      const res = await fetch("/api/stats");
      if (res.ok) stats = await res.json();
    } catch { /* 取れなくても診断はできる */ }
  }

  function submitAnswers() {
    if (submitted) return;
    submitted = true;
    const list = questions.slice(0, answers.length).map((q, i) => ({ t: q.title, a: answers[i] }));
    for (const { t, a } of list) (stats[t] ??= [0, 0, 0, 0])[a] += 1;
    pending = { answers: list }; // 年齢がわかるまで待って、まとめて1回で送る
  }

  // 診断1回ぶん（回答＋年齢）をまとめて送る。年齢を入れずに離れたときは、回答だけ送る
  let pending = null;
  function flush() {
    if (!pending) return;
    const body = JSON.stringify(pending);
    pending = null;
    fetch("/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => { /* 送れなくても結果は出す */ });
  }
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });

  // ---------- 当てる ----------
  function showGuess(est) {
    submitAnswers();
    guess = { peak: est.peak, otakuAge: THIS_YEAR - (est.peak - PEAK_AGE), n: answers.length };
    $("g-head").textContent = `答了${guess.n}题，有结果了`;
    $("g-age").textContent = guess.otakuAge;
    $("g-buttons").hidden = false;
    $("g-real").hidden = true;
    $("g-ask").textContent = "和你的实际年龄一样吗？";
    $("real-age").value = "";
    $("real-note").textContent = "";
    $("g-ok").disabled = true;
    show("guess");
    const el = $("g-age"); // 数字を出すアニメーションをやり直す
    el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
  }

  function parseAge(raw) {
    const s = toHalf(raw);
    if (!/^\d{1,3}$/.test(s)) return null;
    const n = Number(s);
    return n >= 1 && n <= 120 ? n : null;
  }

  function onRealInput() {
    const raw = $("real-age").value;
    const n = parseAge(raw);
    const bad = Boolean(raw.trim()) && n === null;
    $("real-age").setAttribute("aria-invalid", bad ? "true" : "false");
    $("real-note").textContent = bad ? "请输入 1～120 的数字" : "";
    $("real-note").classList.toggle("err", bad);
    $("g-ok").disabled = n === null;
  }

  // ---------- オタク人口ピラミッド ----------
  // 5歳ごとの区切り（上が年上）。〜14歳 と 70歳〜 はまとめる
  const PY_BINS = [[70, 120, "70～"]];
  for (let a = 65; a >= 15; a -= 5) PY_BINS.push([a, a + 4, `${a}～${a + 4}`]);
  PY_BINS.push([1, 14, "～14"]);
  const binOf = (age) => PY_BINS.findIndex(([lo, hi]) => age >= lo && age <= hi);
  let agesSent = false;

  async function renderPyramid(otakuAge, realAge) {
    let data = { otaku: {}, real: {} };
    try {
      const res = await fetch("/api/ages");
      if (res.ok) data = await res.json();
    } catch { /* 取れなくても自分の分だけで出す */ }
    // 取得してから自分の分を送る（取得結果に自分が二重に入らないように）
    if (!agesSent) {
      agesSent = true;
      pending = { ...(pending || {}), otaku: otakuAge, real: realAge };
      flush();
    }
    const count = (map, mine) => {
      const bins = PY_BINS.map(() => 0);
      let total = 0;
      for (const [age, n] of Object.entries(map || {})) { const b = binOf(Number(age)); if (b >= 0) { bins[b] += n; total += n; } }
      bins[binOf(mine)] += 1;
      return { bins, total: total + 1 };
    };
    const ot = count(data.otaku, otakuAge);
    const re = count(data.real, realAge);
    const max = Math.max(...ot.bins, ...re.bins, 1);

    // 自分より年上・年下のオタクの割合（オタク年齢で比べる）
    let older = 0, younger = 0;
    for (const [age, n] of Object.entries(data.otaku || {})) {
      if (Number(age) > otakuAge) older += n;
      else if (Number(age) < otakuAge) younger += n;
    }
    const pct = (v) => Math.round((v / ot.total) * 100);
    $("py-pos").innerHTML = ot.total <= 1
      ? "你还是第一个来测的人。"
      : `比你宅龄大的有 <b>${pct(older)}%</b>，比你小的有 <b>${pct(younger)}%</b>`;

    const meO = binOf(otakuAge), meR = binOf(realAge);
    $("py-rows").replaceChildren(
      ...PY_BINS.map(([, , label], i) => {
        const row = document.createElement("div");
        row.className = "py-row";
        row.innerHTML =
          `<span class="l${i === meR ? " me" : ""}"><i style="width:${(re.bins[i] / max) * 100}%"></i></span>` +
          `<span class="lab${i === meO || i === meR ? " me" : ""}">${label}</span>` +
          `<span class="r${i === meO ? " me" : ""}"><i style="width:${(ot.bins[i] / max) * 100}%"></i></span>`;
        if (!re.bins[i]) row.querySelector(".l i").style.minWidth = "0";
        if (!ot.bins[i]) row.querySelector(".r i").style.minWidth = "0";
        return row;
      })
    );
    $("py-n").textContent = `至今共 ${ot.total.toLocaleString()} 人测过（红色是你）`;
    $("pyramid").hidden = false;
  }

  // ---------- 結果 ----------
  function comment(diff) {
    if (diff >= 10) return "资深老宅";
    if (diff >= 5) return "老宅的气派";
    if (diff >= 2) return "有点前辈气质";
    if (diff >= -1) return "和年纪相称的宅";
    if (diff >= -4) return "心态很年轻";
    if (diff >= -9) return "活在最新作里";
    return "时代最前沿";
  }

  function renderTypes(found) {
    $("r-types").hidden = found.length === 0;
    $("r-types-list").replaceChildren(
      ...found.map((t) => {
        const li = document.createElement("li");
        const b = document.createElement("b");
        b.textContent = t.name;
        const s = document.createElement("span");
        s.textContent = t.desc;
        li.append(b, s);
        return li;
      })
    );
  }

  function showResult(realAge) {
    const { otakuAge, peak, n } = guess;
    const diff = otakuAge - realAge;
    $("r-age").textContent = otakuAge;
    $("r-diff").innerHTML = diff === 0
      ? `实际年龄 ${realAge}岁 → <b>一模一样</b>`
      : `实际年龄 ${realAge}岁 → <b>${diff > 0 ? `大了${diff}岁` : `小了${-diff}岁`}</b>`;
    $("r-comment").textContent = diff === 0 ? "精准命中！和年纪相称的宅" : comment(diff);
    $("r-peak").innerHTML = `宅力巅峰期在 <b>${peak}年前后</b>，按这一年你 ${PEAK_AGE}岁来算。<br>` +
      (diff === 0 ? `答了${n}题就被精准看穿了。` : `答了${n}题得出结果。`);
    const found = detectTypes();
    renderTypes(found);

    const qa = questions.slice(0, answers.length).map((q, i) => ({ ...q, a: answers[i] }));
    renderList("r-hamatta", qa.filter((x) => x.a === 3));
    renderList("r-mita", qa.filter((x) => x.a === 2));
    $("pyramid").hidden = true;
    renderPyramid(otakuAge, realAge);

    const text = `我的宅龄是${otakuAge}岁` +
      (diff === 0 ? "（和实际年龄一模一样）" : `（实际年龄${diff > 0 ? `+${diff}` : diff}岁）`) +
      (found.length ? `\n类型：${found.map((t) => t.name).join("·")}` : "") +
      (diff === 0 ? `\n答了${n}题就被精准看穿了` : `\n答了${n}题测出来的`) +
      " #御宅年龄诊断";
    $("share").href = "https://x.com/intent/post?" + new URLSearchParams({ text, url: location.origin + location.pathname });
    show("result");
  }

  function showNoOtaku() {
    submitAnswers();
    flush(); // 年齢は出ないので、回答だけすぐ送る
    $("r-age").textContent = "?";
    $("r-diff").textContent = "";
    $("r-comment").textContent = "宅的大门还没打开";
    $("r-peak").textContent = "一部认识的作品都没有。";
    renderTypes([]);
    $("pyramid").hidden = true;
    renderList("r-hamatta", []);
    renderList("r-mita", []);
    const text = "测了一下御宅年龄，结果宅的大门还没打开 #御宅年龄诊断";
    $("share").href = "https://x.com/intent/post?" + new URLSearchParams({ text, url: location.origin + location.pathname });
    show("result");
  }

  function renderList(id, items) {
    $(`${id}-box`).hidden = items.length === 0;
    $(id).replaceChildren(
      ...items.sort((a, b) => a.year - b.year).map((x) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = wikiUrl(x.title);
        a.textContent = displayName(x.title);
        a.target = "_blank";
        a.rel = "noopener";
        const s = document.createElement("span");
        s.textContent = `${x.year}年`;
        li.append(a, s);
        return li;
      })
    );
  }

  // ---------- 起動 ----------
  async function init() {
    $("go").addEventListener("click", start);
    for (const b of document.querySelectorAll(".answers button")) b.addEventListener("click", () => answer(Number(b.dataset.a)));
    $("prev").addEventListener("click", goBack);
    $("g-same").addEventListener("click", () => showResult(guess.otakuAge));
    $("g-diff").addEventListener("click", () => {
      $("g-buttons").hidden = true;
      $("g-ask").textContent = "请填写你的实际年龄";
      $("g-real").hidden = false;
      $("real-age").focus();
    });
    $("real-age").addEventListener("input", onRealInput);
    $("real-age").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && !$("g-ok").disabled) { e.preventDefault(); $("g-ok").click(); }
    });
    $("g-ok").addEventListener("click", () => {
      const n = parseAge($("real-age").value);
      if (n !== null) showResult(n);
    });
    $("again").addEventListener("click", () => show("start"));

    loadStats();
    try {
      const [raw, ts, nm, wt, zh] = await Promise.all([
        fetch("data/works.json").then((r) => r.json()),
        fetch("data/types.json").then((r) => r.json()),
        fetch("data/names.json").then((r) => r.json()).catch(() => ({})),
        fetch("data/weights.json").then((r) => r.json()).catch(() => ({})),
        fetch("data/zh.json").then((r) => r.json()).catch(() => ({})),
      ]);
      names = zh.works ?? nm; // 中文译名；zh.json 加载失败时退回日文显示名
      weights = wt;
      const catZh = zh.cats ?? {};   // 分类的中文名
      const typeZh = zh.types ?? {}; // 类型（称号）的中文名和描述
      allWorks = Object.entries(raw).flatMap(([y, cats]) =>
        Object.entries(cats).flatMap(([cat, titles]) => titles.map((title) => ({ year: Number(y), cat: catZh[cat] ?? cat, title })))
      );
      workByTitle = new Map(allWorks.map((w) => [w.title, w]));
      types = ts.map((t) => ({
        ...t,
        name: typeZh[t.id]?.name ?? t.name,
        desc: typeZh[t.id]?.desc ?? t.desc,
        titles: t.titles.filter((x) => workByTitle.has(x)),
        set: new Set(t.titles),
      }));
      for (const t of types) for (const title of t.titles) {
        if (!typesOf.has(title)) typesOf.set(title, []);
        typesOf.get(title).push(t);
      }
      minYear = Math.min(...allWorks.map((w) => w.year));
      maxYear = Math.max(...allWorks.map((w) => w.year));
      $("go").disabled = false;
    } catch {
      $("go").textContent = "加载失败，请刷新重试";
    }
  }

  init();
})();
