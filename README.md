<div align="center">

# tft基米助手 · TFT Kimi

**Teamfight Tactics comps, augments and items — on your phone, offline-first.**

[![Release](https://img.shields.io/github/v/release/9agj/tft-kimi-assistant?style=flat-square&color=4c8bf5)](https://github.com/9agj/tft-kimi-assistant/releases)
[![License](https://img.shields.io/github/license/9agj/tft-kimi-assistant?style=flat-square)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Android%2026%2B-3DDC84?style=flat-square&logo=android&logoColor=white)](#download)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?style=flat-square&logo=nodedotjs&logoColor=white)](#build-from-source)
[![Issues](https://img.shields.io/github/issues/9agj/tft-kimi-assistant?style=flat-square)](https://github.com/9agj/tft-kimi-assistant/issues)

[English](README.md) · [简体中文](README.zh-CN.md)

<img src="docs/screenshots/01-home.png" width="230" alt="Home">&nbsp;&nbsp;
<img src="docs/screenshots/tab-英雄.png" width="230" alt="Units">&nbsp;&nbsp;
<img src="docs/screenshots/current-augments.png" width="230" alt="Augments">

</div>

---

A native Android shell around a React interface: browse the current set's comps, units, items and augments, or float a compact overlay on top of the game while you play. Data refreshes every 4 hours on our own server and syncs into the app — **no reinstall needed for a data update**.

> Unofficial fan project. Not affiliated with Riot Games, Tencent, or MetaTFT. Game data and artwork belong to their respective owners — see [NOTICE](NOTICE).

## Features

| | |
|---|---|
| **Comp tier list** | v1.2.12 baseline: 75 comps (60 MetaTFT + 15 dataTFT-exclusive); counts vary by snapshot, with source-specific tiers shared by the main list and overlay |
| **Comp detail** | Positioning, item builds, transitions, variants, unit & trait stats |
| **Units** | Purchasable and special units with cost, ability and recommended items |
| **Items** | Including radiant-item frames |
| **Augments** | Silver / Gold / Prismatic rarity, plus an S/A strength reference list |
| **In-game overlay** | Android foreground service showing comps and trait counters above the game |
| **Offline first** | A snapshot ships inside the APK; the app syncs the newest one when online |

## Download

Grab the latest APK from **[Releases](https://github.com/9agj/tft-kimi-assistant/releases)**. Release notes live in [CHANGELOG.md](CHANGELOG.md) — every version and its changelog are published here on GitHub.

- Package: `com.kimi.tft`
- Published baseline: **v1.2.12** (versionCode 15), minSdk 26 / targetSdk 34
- Current source candidate: **v1.3.0** (versionCode 16). Final-2 has a verified same-key build, embedded-byte checks and all 47 scoped real-browser checks passing. The two source-label correction screenshots passed bounded visual review; broader visual/accessibility gaps remain. Unreleased and awaiting Android installation/runtime verification. Screenshots on this page show the historical baseline.
- The candidate adds separate OP.GG editorial and statistical comps and redesigns the complete “Kimi Tactical Handbook” UI, four catalogs, six detail tabs and standalone overlay. See the [design contract (Chinese)](<docs/OPGG与战术手册设计.md>).
- Exact build/APK identity, targeted tests, device coverage and rollout status are tracked in [Build and delivery (Chinese)](<docs/v1.3.0构建与交付.md>). Production still uses the previous data pipeline: a later cloud snapshot can replace the candidate's bundled OP.GG snapshot. Cloud rollout is a separate step.
- Upgrades retain the existing signing key; the candidate's actual signature and on-device upgrade behavior are verified separately.

## Architecture

```
data source ──► scrape.mjs (every 4 h) ──► data/snapshots/<id>/ ──► data/current (symlink)
                                                                          │
                                                            http.mjs :8798 (loopback only)
                                                                          │
                                                              Nginx  /tft-kimi/  reverse proxy
                                                                          │
      Android app ──► DataSync (manifest + data.zip, per-file SHA-256) ──► local snapshot
                   └─► LocalServer :ephemeral ──► WebView (main UI / overlay)
```

Three independent pieces:

| Part | Location | Stack |
|---|---|---|
| Android shell | `android/` | Java, no Gradle — `aapt2` + `javac` + `d8` + `apksigner` |
| UI | `frontend/apps/react/` | React + TypeScript + Vite, built into `android/assets/www` |
| Cloud data service | `server/` | Node.js native `http`, read-only, binds `127.0.0.1` only |

## Build from source

### Android APK

This candidate was built on the confirmed AWS host using JDK, Python3, zip and Android SDK build-tools 35.0.0 / platform android-34. Pair the source archive with its offline-assets archive: packaging the supplied assets skips prepare; rebuilding Web first requires restoring the source asset input. Follow the executable sequence, signing setup and isolated outputs in [Build and delivery §§3.3–3.5 (Chinese)](<docs/v1.3.0构建与交付.md#3-构建边界与真实入口>). The two lines below apply only to an existing project with all source assets, Web output and snapshot inputs already present:

```bash
# First set KIMI_ROOT, DATA_ROOT, DIST_ROOT, ASSETS_ROOT,
# WORK_ROOT, OUT_ROOT and the confirmed HTTPS KIMI_CLOUD_URL.
node "$KIMI_ROOT/tools/prepare_assets.mjs"
bash "$KIMI_ROOT/android/build.sh"
```

Keep signing credentials in the protected `signing/signing.env` file or the file selected by `KIMI_SIGNING_ENV`; the variable is `KIMI_STORE_PASS`. Reuse the existing keystore in place. Public source/delivery bundles exclude signing secrets. `KIMI_CLOUD_URL` is required by the current build script.

The keystore is **PKCS#12** (`-storetype PKCS12`), so the key password follows the store password and cannot be changed separately.

### Frontend

A freshly unpacked source tree first needs lockfile-aligned dependencies in `frontend/` and `pnpm run build:packages` to produce workspace-package dist files, followed by strict TypeScript and Vite. Follow [Build and delivery §3.4 (Chinese)](<docs/v1.3.0构建与交付.md#34-从源码重新构建web并组装新apk>); the default `build:react` writes the normal dist and is not a read-only check.

This AWS run reused installed dependencies and rebuilt only the four affected packages: types/utils/bridge/api-client. Fresh dependency installation and the complete packages build remain recipient-side steps, rather than an observed fresh-environment result.

### Tools

`tools/` keeps its own lockfile:

```bash
npm --prefix tools ci
```

## Deploy the data service

This is a generic template, not a record of this candidate being deployed. `/opt/tft-kimi` is the historical default: explicitly verify the actual service WorkingDirectory and `KIMI_ROOT` before an authorized rollout. See [Build and delivery (Chinese)](<docs/v1.3.0构建与交付.md#1-先区分四种状态>) for the current separation.

```bash
install -d /opt/tft-kimi
# sync server/, frontend/apps/react/dist/, data/ … into that directory
cp server/tft-kimi-data.service server/tft-kimi-scrape.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now tft-kimi-data.service tft-kimi-scrape.timer
```

The service listens on `127.0.0.1:8798` only; Nginx fronts it (note the trailing slash on `proxy_pass` — it strips the `/tft-kimi/` prefix):

```nginx
location ^~ /tft-kimi/ {
    proxy_pass http://127.0.0.1:8798/;
}
```

| Variable | Default | Purpose |
|---|---|---|
| `KIMI_ROOT` | `/opt/tft-kimi` | Data and service root |
| `PORT` | `8798` | Listen port, loopback only |
| `KIMI_ALERT_CONF` | `config/alert.json` | Health-check alert config |

## How the data works

- A scrape runs every 4 hours; a failed run keeps the last published snapshot
- Each snapshot gets a per-file SHA-256 manifest, then `data/current` is switched atomically
- The client verifies archive and per-file hashes, core files and the set marker before switching; versions may only move forward
- **The augment S/A list is currently a Set 18 reference list**: the upstream `augments_tiers` endpoint returns `TFTSet19` at the outer level while `tier_list_set` is still `TFTSet18`, so the UI labels it "reference" and never mixes it with Set 19 data
- Rarity (silver/gold/prismatic), comp rating (S/A/B/C/D) and augment strength (S/A/B/C/D) are three unrelated scales

When the source data is missing a field, the UI shows an explicit placeholder instead of inventing a value.

## Project layout

```
android/     native project: manifest, res, src, assets (api / www / cdn / art), build.sh
server/      http.mjs (read-only static server), scrape.mjs, augment-ranking.mjs, systemd units
frontend/    monorepo: apps/react (this UI), apps/website, packages/*
tools/       prepare_assets.mjs, export_delivery.mjs, republish-snapshot.mjs, alert-check.mjs
tests/       acceptance.mjs, visual.mjs, augment-sorting.test.mjs
docs/        build notes, release notes, feature walkthrough, screenshots
```

`out/`, `backup/`, `archive/` and `releases/` are local build/archive directories and are not tracked.

## Known limitations

- Overlay survival in the background depends on each ROM's battery policy — needs device testing
- No background scheduled sync; the app checks when opened (throttled to 15 minutes)
- No in-app APK download: a new version is announced and opens the release page

## Feedback

Bugs, wrong data, or feature ideas — all welcome in [Issues](https://github.com/9agj/tft-kimi-assistant/issues):

- [Report a bug](https://github.com/9agj/tft-kimi-assistant/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/9agj/tft-kimi-assistant/issues/new?template=feature_request.yml)

The same three entries live inside the app under **Settings → 问题反馈与建议**, next to **版本与更新**, which checks GitHub Releases and offers the download page when a newer build exists:

<img src="docs/screenshots/settings.png" width="230" alt="Settings panel">

## License

Code released under the [MIT License](LICENSE). Third-party data and artwork are attributed in [NOTICE](NOTICE).
