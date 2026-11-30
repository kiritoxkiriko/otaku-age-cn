# 宅龄诊断 中文版

翻译自 [オタク年齢診断](https://otaku-age.pages.dev/)（作者 [sugi_tea_sugi](https://x.com/sugi_tea_sugi)），部署在 Cloudflare Pages。

页面、算法和原站完全一样，只做了翻译：638 部作品名、29 个类型称号、分类和界面文案都换成了简体中文，作品链接仍指向日文维基百科。

## 本地运行

```bash
npm install
npm run dev
```

打开 http://127.0.0.1:8788 。统计数据存在本地 `.wrangler/state`，删掉这个目录就清零。

## 部署

1. 在 Cloudflare 建一个 KV 命名空间，把 id 填进 `wrangler.toml` 的 `OTAKU_KV`。
2. 执行 `npx wrangler pages deploy .` ，第一次会让你建项目，项目名用 `otaku-age-cn`。

统计数据（「大家的选择」和人口金字塔）存在 KV 的 `stats` 和 `ages` 两个 key 里。

## 文件说明

| 路径 | 作用 |
| --- | --- |
| `index.html` `style.css` `app.js` | 原站的页面代码，`app.js` 多加载了一个 `data/zh.json` 取中文名 |
| `data/works.json` `types.json` `names.json` `weights.json` | 原站的题库数据（日文），算法直接用 |
| `data/zh.json` | 中文译名：作品、分类、类型称号和描述 |
| `_worker.js` | `/api/stats`、`/api/ages`、`/api/submit` 三个接口，读写 KV |
| `scripts/translate.cjs` | 生成 `zh.json` 的翻译脚本，调 DeepSeek 4.1 flash 并发翻译 |

## 改译名

直接改 `data/zh.json` 里对应的条目即可，不用重新跑脚本。要重跑翻译，把 `zh.json` 里对应条目删掉再执行 `node scripts/translate.cjs`。
