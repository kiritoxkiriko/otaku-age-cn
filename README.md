# 宅龄诊断 中文版

翻译自 [オタク年齢診断](https://otaku-age.pages.dev/)（作者 [sugi_tea_sugi](https://x.com/sugi_tea_sugi)），线上地址：<https://otaku-age-cn.pages.dev>。

页面、算法和原站完全一样，只做了翻译：638 部作品名、29 个类型称号、分类和界面文案都换成了简体中文，作品链接仍指向日文维基百科。

## 目录

| 路径 | 作用 |
| --- | --- |
| `public/` | 部署到 Cloudflare Pages 的全部内容 |
| `public/index.html` `style.css` `app.js` | 原站的页面代码，`app.js` 多加载了一个 `data/zh.json` 取中文名 |
| `public/data/works.json` `types.json` `names.json` `weights.json` | 原站的题库数据（日文），算法直接用 |
| `public/data/zh.json` | 中文译名：作品、分类、类型称号和描述 |
| `public/_worker.js` | `/api/stats`、`/api/ages`、`/api/submit` 三个接口，读写 KV |
| `scripts/translate.cjs` | 生成 `zh.json` 的翻译脚本，调 DeepSeek 4.1 flash 并发翻译 |

## 本地运行

```bash
npm install
npm run dev
```

打开 http://127.0.0.1:8788 。统计数据存在本地 `.wrangler/state`，删掉这个目录就清零。

## 部署

```bash
npm run deploy
```

统计数据（「大家的选择」和人口金字塔）存在 Cloudflare KV 的 `stats` 和 `ages` 两个 key 里，命名空间绑定在 `wrangler.toml`。

## 改译名

直接改 `public/data/zh.json` 里对应的条目即可，不用重新跑脚本。要重新翻译某些条目，把它们从 `zh.json` 里删掉再执行 `node scripts/translate.cjs`。
