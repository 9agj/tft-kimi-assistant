<div align="center">

# tft基米助手 · TFT Kimi

**云顶之弈阵容 / 强化 / 装备查询，离线优先。**

[![Release](https://img.shields.io/github/v/release/9agj/tft-kimi-assistant?style=flat-square&color=4c8bf5)](https://github.com/9agj/tft-kimi-assistant/releases)
[![License](https://img.shields.io/github/license/9agj/tft-kimi-assistant?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Android%2026%2B-3DDC84?style=flat-square&logo=android&logoColor=white)](#下载)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#从源码构建)
[![Issues](https://img.shields.io/github/issues/9agj/tft-kimi-assistant?style=flat-square)](https://github.com/9agj/tft-kimi-assistant/issues)

[English](README.md) · [简体中文](README.zh-CN.md)

<img src="docs/screenshots/01-home.png" width="230" alt="首页">&nbsp;&nbsp;
<img src="docs/screenshots/tab-英雄.png" width="230" alt="弈子">&nbsp;&nbsp;
<img src="docs/screenshots/current-augments.png" width="230" alt="强化">

</div>

---

Android 原生外壳 + React 界面：查当前赛季的阵容、弈子、装备与强化，也能在游戏上层浮一个小窗边打边看。数据由自建服务每 4 小时抓一轮并同步进 App——**换数据不用重新装包**。

> 非官方工具，与 Riot Games、腾讯、MetaTFT 均无隶属关系。游戏数据与图片版权归各自所有者，详见 [NOTICE](NOTICE)。

## 功能

| | |
|---|---|
| **阵容榜** | 已发布 v1.2.12 基线为 75 套（60 MetaTFT + 15 dataTFT 独有）；数量随快照变化，来源评级与主榜/小窗算法保持一致 |
| **阵容详情** | 站位、出装、过渡、变阵、弈子与羁绊统计 |
| **弈子** | 可购买单位与特殊单位，含费用、技能、推荐出装 |
| **装备** | 含光明装备专用边框 |
| **强化** | 银 / 金 / 棱彩稀有度分类，另附 S/A 强度参考榜 |
| **游戏内悬浮窗** | Android 前台服务，在游戏上层显示阵容与羁绊计数 |
| **离线可用** | 数据随 APK 内置一份，联网后自动同步云端最新快照 |

## 下载

安装包统一发布在 **[Releases](https://github.com/9agj/tft-kimi-assistant/releases)**，版本说明见 [CHANGELOG.md](CHANGELOG.md)——本项目所有版本更新与更新日志都在 GitHub 维护。

- 包名：`com.kimi.tft`
- 已发布基线：**v1.2.12**（versionCode 15），minSdk 26 / targetSdk 34
- 本轮源码候选：**v1.3.0**（versionCode 16），final-2已完成同签名构建、包内字节核验和既定47项真实浏览器验收；来源修复两图有界视觉通过，完整视觉/可访问性仍保留缺口。尚未发布、尚未真机安装；本页截图为历史基线。
- 本轮新增 OP.GG 编辑推荐与统计阵容，并完整重构「哈基米·战术手册」主界面、四类图鉴、六详情页签和独立悬浮网页；可观察行为见[设计契约](<docs/OPGG与战术手册设计.md>)。
- 实际构建、APK 身份、定向测试、真机覆盖及推广状态见[构建与交付](<docs/v1.3.0构建与交付.md>)。生产仍为旧数据 pipeline，未来更高版本的云端快照可能替换候选包内 OP.GG 快照，云端推广单独闭环。
- 升级沿用既有签名密钥；候选实际签名与覆盖安装结果分别验收。

## 架构

```
数据源 ──► scrape.mjs（每 4 小时）──► data/snapshots/<id>/ ──► data/current（符号链接）
                                                                     │
                                                       http.mjs :8798（仅回环）
                                                                     │
                                                         Nginx  /tft-kimi/  反代
                                                                     │
     Android App ──► DataSync（manifest + data.zip，逐文件 SHA-256）──► 本地快照
                  └─► LocalServer :随机端口 ──► WebView（主界面 / 悬浮窗）
```

三条独立的线：

| 部分 | 位置 | 技术栈 |
|---|---|---|
| Android 外壳 | `android/` | Java，无 Gradle——`aapt2` + `javac` + `d8` + `apksigner` 直编 |
| 界面 | `frontend/apps/react/` | React + TypeScript + Vite，产物塞进 `android/assets/www` |
| 云端数据服务 | `server/` | Node.js 原生 `http`，只读，仅监听 `127.0.0.1` |

## 从源码构建

### Android APK

本轮实际构建在已确认的 AWS 环境完成，需 JDK、Python3、zip 与 Android SDK（build-tools 35.0.0、platform android-34）。源码包与离线资产包须配套使用：直接复用离线assets打APK可跳过prepare；重新构建Web则先补齐源素材。完整可执行顺序、签名接入和隔离输出见[构建与交付§3.3–3.5](<docs/v1.3.0构建与交付.md#3-构建边界与真实入口>)。下列两行仅适用于素材、Web与快照都已备齐的原工程：

```bash
# 先按构建文档显式设置 KIMI_ROOT、DATA_ROOT、DIST_ROOT、ASSETS_ROOT、
# WORK_ROOT、OUT_ROOT 和已确认的 HTTPS KIMI_CLOUD_URL。
node "$KIMI_ROOT/tools/prepare_assets.mjs"
bash "$KIMI_ROOT/android/build.sh"
```

签名口令留在受保护的 `signing/signing.env` 或 `KIMI_SIGNING_ENV` 指向文件，变量名为 `KIMI_STORE_PASS`。已有签名库原地复用，公开源码与交付包不携带私钥和口令。`KIMI_CLOUD_URL` 是当前构建脚本必填项。

签名库使用 **PKCS#12**（`-storetype PKCS12`），key 口令随 store 口令，不能单独改。

### 前端

新解包源码须先在`frontend/`按锁文件准备依赖，并执行`pnpm run build:packages`生成workspace包的dist，再运行严格TypeScript与Vite。完整顺序见[构建与交付§3.4](<docs/v1.3.0构建与交付.md#34-从源码重新构建web并组装新apk>)；不要把默认`build:react`覆盖在用dist的副作用当作检查。

本轮AWS复用了已有依赖，只重建受影响的types/utils/bridge/api-client四包；全新环境依赖安装与全部packages构建是接收者步骤，未声称已实跑。

### 工具依赖

`tools/` 有独立 lockfile：

```bash
npm --prefix tools ci
```

## 部署数据服务

以下是通用模板，不代表本轮已部署。`/opt/tft-kimi` 是历史默认值；操作前显式核对实际服务 WorkingDirectory 与 `KIMI_ROOT`，并确认本次推广范围。当前候选与生产状态见[构建与交付](<docs/v1.3.0构建与交付.md#1-先区分四种状态>)。

```bash
install -d /opt/tft-kimi
# 把 server/、frontend/apps/react/dist/、data/ 等同步到该目录
cp server/tft-kimi-data.service server/tft-kimi-scrape.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tft-kimi-data.service tft-kimi-scrape.timer
```

服务只监听 `127.0.0.1:8798`，对外由 Nginx 反代（注意 `proxy_pass` 尾斜杠会剥掉 `/tft-kimi/` 前缀）：

```nginx
location ^~ /tft-kimi/ {
    proxy_pass http://127.0.0.1:8798/;
}
```

| 变量 | 默认 | 说明 |
|---|---|---|
| `KIMI_ROOT` | `/opt/tft-kimi` | 数据与服务根目录 |
| `PORT` | `8798` | 监听端口，仅回环 |
| `KIMI_ALERT_CONF` | `config/alert.json` | 巡检告警配置 |

## 数据说明

- 每 4 小时抓取一轮，失败保留上一份已发布快照
- 新快照先生成逐文件 SHA-256 清单，再原子切换 `data/current` 符号链接
- 客户端下载后校验包与每份 JSON 的哈希、核心文件完整性、赛季标记，通过才切换；版本号只允许前进
- **强化 S/A 强度榜当前是 S18 参考榜**：数据源 `augments_tiers` 接口外层返回 `TFTSet19`，实际 `tier_list_set` 仍为 `TFTSet18`，界面据此标注「参考榜」，不与 S19 数据混用
- 稀有度（银/金/棱彩）、阵容评级（S/A/B/C/D）、强化强度榜（S/A/B/C/D）是三套互不相关的口径

源数据本身有缺项时不补造，界面显示为缺省提示。

## 目录结构

```
android/     原生工程：Manifest、res、src、assets（api / www / cdn / art）、build.sh
server/      http.mjs（只读静态服务）、scrape.mjs、augment-ranking.mjs、systemd unit
frontend/    monorepo：apps/react（本项目界面）、apps/website、packages/*
tools/       prepare_assets.mjs、export_delivery.mjs、republish-snapshot.mjs、alert-check.mjs
tests/       acceptance.mjs、visual.mjs、augment-sorting.test.mjs
docs/        构建说明、版本说明、功能解析、截图
```

`out/`、`backup/`、`archive/`、`releases/` 为本地构建与归档目录，不入库。

## 已知限制

- 悬浮窗的长期后台存活受各家 ROM 省电策略影响，需实测
- 未做后台定时同步（只在打开应用时检查，节流 15 分钟）
- 无应用内下载安装包：发现新版本只提示并打开下载页

## 反馈

遇到 bug、数据错误，或想提新功能，都可以在 [Issues](https://github.com/9agj/tft-kimi-assistant/issues) 提交：

- [提交 Bug](https://github.com/9agj/tft-kimi-assistant/issues/new?template=bug_report.yml)
- [功能建议](https://github.com/9agj/tft-kimi-assistant/issues/new?template=feature_request.yml)

App 内同样有三个入口，在 **设置 → 问题反馈与建议**；旁边的 **版本与更新** 会查 GitHub Releases，有新版时给出下载页：

<img src="docs/screenshots/settings.png" width="230" alt="设置面板">

## 许可证

本项目代码以 [MIT](LICENSE) 协议发布；第三方数据与素材的归属见 [NOTICE](NOTICE)。
