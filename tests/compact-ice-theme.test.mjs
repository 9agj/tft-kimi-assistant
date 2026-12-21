import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 仅验证 R5 CSS/现 HTML 与头像源码子域；规则/公式不是 computedStyle、DOM 或截图。
const require = createRequire(new URL('../frontend/apps/react/package.json', import.meta.url));
const postcss = require('postcss');
const root = new URL('../', import.meta.url);
const paths = {
  tokens: 'frontend/apps/react/src/tokens.css',
  kimi: 'frontend/apps/react/src/kimi.css',
  details: 'frontend/apps/react/src/pages/CompDetailsPage/details.css',
  catalog: 'frontend/apps/react/src/catalog.css',
  overlay: 'frontend/apps/react/src/overlay.css',
};
const text = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, readFileSync(new URL(path, root), 'utf8')]));
const css = Object.fromEntries(Object.entries(text).map(([key, value]) => [key, postcss.parse(value, { from: paths[key] })]));
const norm = value => value.trim().replace(/\s+/g, ' ');
const sha = value => createHash('sha256').update(value).digest('hex');
const mediaOf = node => node.parent.type === 'atrule' ? node.parent.params : '';
function rule(file, selector, media = '') {
  const matches = [];
  css[file].walkRules(node => {
    if (node.selectors.includes(selector) && mediaOf(node) === media) matches.push(node);
  });
  assert.ok(matches.length > 0, `${file}: ${selector} @ ${media || 'base'} 必须存在`);
  // 同一个精确selector可能在组合规则和局部规则各声明一次，按源码顺序合并。
  return Object.fromEntries(matches.flatMap(node => node.nodes.filter(child => child.type === 'decl').map(child => [child.prop, norm(child.value)])));
}
function expectRule(file, selector, expected, media = '') {
  const actual = rule(file, selector, media);
  for (const [key, value] of Object.entries(expected)) assert.equal(actual[key], norm(value), `${file}: ${selector} ${key} @ ${media || 'base'}`);
}
const e = (file, selector, props, media = '') => [file, selector, props, media];
const dimensions = [
  ['01 标题内边距与品牌间距', [e('kimi', '.kimi-header', { padding: 'max(8px, env(safe-area-inset-top)) 12px 6px', gap: '8px' }), e('kimi', '.kimi-brand', { gap: '8px' }), e('kimi', '.kimi-header', { 'padding-left': '20px', 'padding-right': '20px' }, '(min-width: 840px)')]],
  ['02 标题头像与字阶', [e('kimi', '.kimi-avatar', { width: '32px', height: '32px', 'border-radius': '10px' }), e('kimi', '.kimi-brand h1', { 'font-size': '18px', 'line-height': '24px', 'font-weight': '700' }), e('kimi', '.kimi-brand h1', { 'font-size': '18px' }, '(max-width: 399px)')]],
  ['03 全局状态留白与换行', [e('kimi', '.kimi-status-strip', { gap: '4px 8px', padding: '0 12px 6px', 'font-size': '12px', 'line-height': '18px', 'flex-wrap': 'wrap' }), e('kimi', '.kimi-updated', { 'margin-left': 'auto', 'overflow-wrap': 'anywhere' })]],
  ['04 主内容桌面内边距', [e('kimi', '.kimi-main', { padding: '0 12px' }), e('kimi', '.kimi-main', { 'padding-left': '20px', 'padding-right': '20px', 'padding-bottom': '8px' }, '(min-width: 840px)')]],
  ['05 底导航与图标', [e('kimi', '.kimi-nav', { padding: '4px 8px max(4px, env(safe-area-inset-bottom))', 'min-height': '56px' }), e('kimi', '.kimi-nav button', { gap: '2px', 'min-height': '44px', 'min-width': '44px', padding: '4px', 'font-size': '12px', 'line-height': '18px' }), e('kimi', '.kimi-nav button > svg', { width: '18px', height: '18px' })]],
  ['06 桌面侧栏', [e('kimi', '.kimi-app', { 'grid-template-columns': '72px minmax(0, 1fr)' }, '(min-width: 840px)'), e('kimi', '.kimi-nav', { gap: '8px', padding: 'max(12px, env(safe-area-inset-top)) 8px 12px' }, '(min-width: 840px)'), e('kimi', '.kimi-nav button', { flex: '0 0 52px' }, '(min-width: 840px)')]],
  ['07 页面标题三宽覆盖', [e('kimi', '.km-page-heading', { padding: '8px 4px' }), e('kimi', '.km-page-heading h2', { 'font-size': '18px', 'line-height': '24px' }), e('kimi', '.km-page-heading h2', { 'font-size': '18px' }, '(max-width: 399px)'), e('kimi', '.km-page-heading', { 'padding-top': '8px', 'padding-bottom': '8px' }, '(min-width: 840px)')]],
  ['08 搜索区留白', [e('kimi', '.km-comps-controls', { padding: '8px 4px' }), e('kimi', '.km-search-row', { gap: '6px', 'margin-bottom': '6px' })]],
  ['09 搜索与收藏触点', [e('kimi', '.km-search', { 'padding-left': '10px', 'min-height': '44px' }), e('kimi', '.km-search input', { 'font-size': '13px', 'line-height': '20px', 'min-height': '44px' }), e('kimi', '.km-favorites', { gap: '4px', padding: '8px', 'min-height': '44px', 'min-width': '44px' }), e('kimi', '.km-search-clear', { width: '44px', height: '44px' })]],
  ['10 筛选间距不改滚动上限', [e('kimi', '.km-comps-controls .km-filter-group', { gap: '6px', 'grid-template-columns': '52px minmax(0, 1fr)' }), e('kimi', '.km-filter-toolbar', { gap: '6px' }), e('kimi', '.km-filter-panel', { 'margin-top': '6px', padding: '8px', 'max-height': 'min(40dvh, 240px)', 'overflow-y': 'auto' })]],
  ['11 阵容卡片内边距', [e('kimi', '.km-comp-row', { padding: '0 4px 8px' }), e('kimi', ".km-comp-row[data-last='true']", { 'padding-bottom': '16px' }), e('kimi', '.kimi-comp-card', { padding: '12px', border: '1px solid var(--km-border)', 'border-radius': 'var(--km-radius-card)' }), e('kimi', '.kimi-comp-card', { padding: '12px' }, '(max-width: 399px)')]],
  ['12 阵容标题与动作', [e('kimi', '.km-comp-heading', { gap: '8px', 'margin-bottom': '4px' }), e('kimi', '.km-comp-open h3', { 'font-size': '16px', 'line-height': '23px', 'overflow-wrap': 'anywhere' }), e('kimi', '.km-comp-open', { 'min-height': '44px' }), e('kimi', '.km-comp-heading', { 'flex-wrap': 'wrap', gap: '8px' }, '(max-width: 399px)')]],
  ['13 非交互评级徽标', [e('kimi', '.comp-tier', { 'min-width': '32px', 'min-height': '32px', 'font-size': '14px', 'line-height': '20px', padding: '4px', 'border-radius': '7px' }), e('kimi', ".comp-tier[data-tier='Unrated']", { 'font-size': '12px' })]],
  ['14 完整队伍与头像三宽覆盖', [e('kimi', '.km-comp-roster', { 'grid-template-columns': 'repeat(auto-fill, minmax(52px, 1fr))', gap: '6px', margin: '8px 0' }), e('kimi', '.km-roster-portrait', { width: '50px', height: '64px', 'border-width': '1px', 'border-radius': '7px' }), e('kimi', '.km-comp-roster', { 'grid-template-columns': 'repeat(auto-fill, minmax(56px, 1fr))' }, '(min-width: 600px)'), e('kimi', '.km-champion-name', { 'font-size': '12px', 'line-height': '18px', 'overflow-wrap': 'anywhere' }), e('kimi', '.km-comp-roster', { 'grid-template-columns': 'repeat(auto-fill, minmax(56px, 1fr))' }, '(min-width: 840px)')]],
  ['15 普通非棋盘装备图标', [e('kimi', '.km-carried-item', { width: '14px', height: '14px' })]],
  ['16 羁绊与真实统计布局', [e('kimi', '.km-comp-traits', { 'margin-bottom': '8px' }), e('kimi', '.km-comp-stats', { gap: '8px 6px', padding: '6px 0', 'border-block': '1px solid var(--km-border)', 'grid-template-columns': 'repeat(4, minmax(0, 1fr))' }), e('kimi', '.km-comp-stats .km-metric-value', { 'font-size': '15px', 'line-height': '22px' }), e('kimi', '.km-comp-stats .km-metric-label', { 'font-size': '12px', 'line-height': '18px' })]],
  ['17 低样本列表', [e('kimi', '.km-low-pickrate-list', { gap: '8px', 'margin-top': '6px' }), e('kimi', '.km-low-pickrate > button', { 'min-height': '44px' })]],
  ['18 详情标题区', [e('details', '.km-details-header', { padding: 'max(8px, env(safe-area-inset-top)) 12px 8px' }), e('details', '.km-details-title-row', { gap: '8px' }), e('details', '.km-details-title.km-details-title', { margin: '0', 'font-size': '18px', 'line-height': '26px' }), e('details', '.km-details-header', { 'padding-inline': '20px' }, '(min-width: 520px)')]],
  ['19 详情身份与复制悬浮双动作', [e('details', '.km-details-identity', { gap: '6px', 'margin-top': '6px' }), e('details', '.km-details-actions', { gap: '8px', 'margin-top': '8px' })]],
  ['20 来源明细不截长值', [e('details', '.km-details-source-meta', { padding: '10px', 'max-height': 'min(30dvh, 240px)', 'line-height': '19px' }), e('details', '.km-details-source-meta dl > div', { 'grid-template-columns': '84px minmax(0, 1fr)', gap: '10px' }), e('details', '.km-details-source-meta dd', { 'overflow-wrap': 'anywhere' })]],
  ['21 六详情tab留白不缩触点', [e('kimi', '.km-tab-list', { padding: '2px' }), e('kimi', '.km-tab-trigger', { 'min-width': '60px', 'min-height': '44px', 'font-size': '13px', 'line-height': '20px', padding: '6px 10px' }), e('details', '.km-details-tabs .km-tab-list', { padding: '2px 8px', 'grid-template-columns': 'repeat(6, minmax(44px, 1fr))' }), e('details', '.km-details-tabs .km-tab-trigger', { 'min-width': '44px', 'min-height': '44px', padding: '6px 4px' })]],
  ['22 详情滚动容器与安全区', [e('details', '.km-details-scroll', { padding: '12px 12px max(24px, calc(env(safe-area-inset-bottom) + 16px))', 'scroll-padding-block': '12px 24px' }), e('details', '.km-details-scroll', { 'padding-inline': '20px' }, '(min-width: 520px)')]],
  ['23 详情章节节奏', [e('details', '.km-details-stack', { gap: '16px' }), e('details', '.km-overview', { gap: '16px' }), e('details', '.km-guide-tab', { gap: '16px' }), e('details', '.km-details-section + .km-details-section', { 'margin-top': '16px' }), e('details', '.km-details-stack > .km-details-section + .km-details-section', { 'margin-top': '0' })]],
  ['24 详情二三级标题', [e('details', '.km-details h2', { 'font-size': '17px', 'line-height': '24px' }), e('details', '.km-details h3', { 'font-size': '15px', 'line-height': '22px' }), e('details', '.km-section-heading', { 'margin-bottom': '8px' })]],
  ['25 详情战绩', [e('details', '.km-details-metrics', { padding: '12px 0', gap: '8px', 'grid-template-columns': 'repeat(4, minmax(0, 1fr))' }), e('details', '.km-details-metrics .km-metric-value', { 'font-size': 'clamp(17px, 4.6vw, 20px)', 'line-height': '1.3' })]],
  ['26 攻略正文保14/23', [e('details', '.km-guide-heading h2', { 'font-size': '20px', 'line-height': '28px' }), e('details', '.km-guide-chapter', { padding: '16px 0' }), e('details', '.km-guide-chapter p', { 'font-size': '14px', 'line-height': '23px' }), e('details', '.km-guide-prose', { 'font-size': '14px', 'line-height': '23px' })]],
  ['27 详情实体卡片', [e('details', '.km-hero-build', { padding: '12px' }), e('details', '.km-hero-stat', { padding: '12px' }), e('details', '.km-detail-item-card', { padding: '12px' }), e('details', '.km-option', { padding: '12px' })]],
  ['28 过渡与路线分区', [e('details', '.km-transition-level', { padding: '12px 0' }), e('details', '.km-buildup-route', { padding: '12px 0' })]],
  ['29 图鉴页面标题', [e('catalog', '.catalog-page', { padding: '12px' }), e('catalog', '.catalog-page', { padding: '16px' }, '(min-width: 600px)'), e('catalog', '.catalog-page-header', { 'margin-bottom': '12px' }), e('catalog', '.catalog-page > .km-lookup', { margin: '12px 0', 'padding-left': '8px', 'border-left': '2px solid var(--km-accent)' }), e('catalog', '.catalog-page-header h1', { 'font-size': '20px', 'line-height': '28px' })]],
  ['30 图鉴工具栏触点', [e('catalog', '.catalog-toolbar', { gap: '8px', 'margin-bottom': '16px' }), ...['.catalog-filter-options button', '.catalog-reset', '.catalog-special-toggle'].map(selector => e('catalog', selector, { 'min-width': '44px', 'min-height': '44px', padding: '6px 10px', 'font-size': '12px', 'line-height': '18px' })), e('catalog', '.catalog-filter-options button', { padding: '6px 10px' }, '(max-width: 359px)')]],
  ['31 图鉴网格与全名', [e('catalog', '.catalog-grid', { 'grid-template-columns': 'repeat(auto-fill, minmax(96px, 1fr))', gap: '8px', 'padding-bottom': '12px' }), e('catalog', '.catalog-card', { gap: '6px', padding: '10px 8px', 'border-radius': 'var(--km-radius-card)', 'min-width': '44px', 'min-height': '44px' }), e('catalog', '.catalog-card-name', { 'font-size': '14px', 'line-height': '20px', 'white-space': 'normal', 'overflow-wrap': 'anywhere' })]],
  ['32 图鉴实体图标', [e('catalog', '.catalog-page .catalog-card-icon', { width: '40px', height: '40px', flex: '0 0 40px' }), e('catalog', '.catalog-reading-sheet .catalog-card-icon', { width: '40px', height: '40px', flex: '0 0 40px' }), e('catalog', '.catalog-augment-card .catalog-card-icon', { width: '40px', height: '40px' })]],
  ['33 图鉴阅读层', [e('catalog', '.catalog-reading-header', { padding: '12px' }), e('catalog', '.catalog-reading-body', { padding: '12px 12px calc(16px + env(safe-area-inset-bottom))' }), e('catalog', '.catalog-reading-title[data-slot="drawer-title"]', { 'font-size': '20px', 'line-height': '28px' }), e('catalog', '.catalog-reading-header', { 'padding-left': '16px', 'padding-right': '16px' }, '(min-width: 600px)'), e('catalog', '.catalog-reading-body', { 'padding-left': '16px', 'padding-right': '16px' }, '(min-width: 600px)')]],
  ['34 图鉴阅读内容', [e('catalog', '.catalog-detail-identity', { gap: '12px', 'margin-bottom': '16px' }), e('catalog', '.catalog-reading-sheet .catalog-detail-icon', { width: '56px', height: '56px', flex: '0 0 56px' }), e('catalog', '.catalog-detail-section', { 'margin-top': '16px' }), e('catalog', '.catalog-description', { 'font-size': '14px', 'line-height': '23px' })]],
  ['35 强化变体完整密度', [e('catalog', '.catalog-augment-groups', { gap: '16px' }), e('catalog', '.catalog-augment-grid', { 'grid-template-columns': 'repeat(auto-fill, minmax(136px, 1fr))', gap: '8px' }), e('catalog', '.catalog-augment-grid', { 'grid-template-columns': 'repeat(2, minmax(0, 1fr))' }, '(max-width: 359px)'), e('catalog', '.catalog-augment-card', { gap: '8px', 'padding-top': '36px' }), e('catalog', '.catalog-augment-card > .catalog-grade', { left: '8px', top: '8px' })]],
  ['36 羁绊明细完整密度', [e('catalog', '.catalog-trait-card > summary', { 'min-height': '64px', padding: '10px', gap: '10px' }), e('catalog', '.catalog-trait-content', { padding: '0 12px 12px' }), e('catalog', '.catalog-trait-card > summary .catalog-trait-name', { 'font-size': '14px', 'line-height': '20px' })]],
  ['37 设置对话框', [e('kimi', '.kimi-settings', { padding: '16px 16px max(16px, env(safe-area-inset-bottom))', 'border-radius': '18px 18px 0 0', width: 'min(560px, 100%)', 'max-height': '90dvh' }), e('kimi', '.kimi-sheet-heading', { 'margin-bottom': '12px' }), e('kimi', '.kimi-sheet-heading h2', { 'font-size': '20px', 'line-height': '28px' }), e('kimi', '.kimi-settings', { 'border-radius': '18px' }, '(min-width: 600px)')]],
  ['38 设置文字不钳行', [e('kimi', '.km-settings-section', { margin: '0 0 16px' }), e('kimi', '.km-settings-section h3', { 'font-size': '15px', 'line-height': '22px' }), e('kimi', '.km-settings-section p', { 'font-size': '13px', 'line-height': '21px', margin: '6px 0 10px' })]],
  ['39 设置数据与反馈', [e('kimi', '.kimi-data-card', { padding: '12px', gap: '8px 10px', margin: '10px 0', 'grid-template-columns': '76px minmax(0, 1fr)', 'font-size': '12px', 'line-height': '19px' }), e('kimi', '.km-lookup-counts', { 'grid-template-columns': 'repeat(4, minmax(0, 1fr))', padding: '10px', gap: '5px', 'font-size': '12px', 'line-height': '18px' }), e('kimi', '.kimi-help-card', { 'padding-top': '12px', gap: '10px' }), e('kimi', '.kimi-update-card', { padding: '12px' }), e('kimi', '.kimi-feedback-links a', { 'font-size': '13px', 'line-height': '20px', 'min-height': '44px' })]],
  ['40 小窗标题与完整来源行', [e('overlay', '.overlay-header', { padding: '6px 6px 4px' }), e('overlay', '#comp-picker', { gap: '6px', padding: '2px 4px', 'min-height': '44px' }), e('overlay', '#comp-name', { 'font-size': '13px', 'line-height': '18px' }), e('overlay', '#source-stamp', { display: 'flex', 'flex-wrap': 'wrap', gap: '0 6px', padding: '2px 4px 0', 'font-size': '11px', 'line-height': '16px', 'overflow-wrap': 'anywhere' })]],
  ['41 小窗菜单', [e('overlay', '#comp-menu', { left: '6px', right: '6px', 'max-height': 'min(380px, calc(100dvh - 96px))' }), e('overlay', '.menu-heading', { padding: '6px 6px 4px' }), e('overlay', '.comp-option', { 'min-height': '52px', padding: '5px 4px' })]],
  ['42 小窗窄宽筛选不缩触点', [e('overlay', '#tier-filters', { 'grid-template-columns': 'repeat(auto-fit, minmax(44px, 1fr))' }), e('overlay', '#source-filters', { 'flex-wrap': 'wrap' }), e('overlay', '#tier-filters button', { 'min-width': '44px', 'min-height': '44px' }), e('overlay', '#source-filters button', { 'min-width': '44px', 'min-height': '44px' }), e('overlay', '#source-filters button', { flex: '1 1 44px' })]],
  ['43 小窗战绩窄宽仍2乘2', [e('overlay', '#metrics', { padding: '4px 6px' }), e('overlay', '.metric', { padding: '3px 2px' }), e('overlay', '.metric dd', { 'font-size': '14px', 'line-height': '18px' }), e('overlay', '.metric dt', { 'font-size': '11px', 'line-height': '16px' }), e('overlay', '#metrics', { gap: '2px 8px', 'grid-template-columns': 'repeat(2, minmax(0, 1fr))' }, '(max-width: 290px)')]],
  ['44 小窗tab与重试来源触点', [e('overlay', '#tabs', { padding: '0 6px' }), e('overlay', '#tabs button', { 'min-width': '44px', 'min-height': '44px', 'font-size': '12px' }), e('overlay', '.retry-button', { 'min-width': '44px', 'min-height': '44px' }), e('overlay', '.provenance summary', { 'min-height': '44px' })]],
  ['45 小窗内容与错误长文', [e('overlay', '#content', { padding: '6px' }), e('overlay', '#content', { padding: '6px' }, '(min-width: 400px)'), e('overlay', '.section-heading', { margin: '10px 0 6px' }), e('overlay', '.state-panel', { padding: '10px', 'font-size': '12px', 'line-height': '18px', 'overflow-wrap': 'anywhere' })]],
  ['46 小窗有效字阶', [e('overlay', '.star', { position: 'absolute', display: 'flex', bottom: 'var(--gear-row)' }), e('overlay', '.trait .asset-initials', { 'font-size': '11px' }), e('overlay', '.unit-items .asset-initials', { display: 'none' })]],
];

for (const [name, expectations] of dimensions) test(`R5尺寸 ${name}`, () => expectations.forEach(args => expectRule(...args)));
test('46项冻结尺寸覆盖不缺项', () => assert.equal(dimensions.length, 46));

const targets = {
  '--km-bg': '#0F1724', '--km-surface': '#182435', '--km-surface-raised': '#223149', '--km-surface-selected': '#263F58',
  '--km-text': '#EDF4FC', '--km-text-secondary': '#B8C8DA', '--km-text-muted': '#96ABC2', '--km-border': '#40546D', '--km-border-control': '#7891AD',
  '--km-accent': '#91D5FF', '--km-on-accent': '#102436', '--km-brand': '#C8D9EE', '--km-focus': '#C2EAFF',
  '--km-success': '#A8DFB6', '--km-warning': '#F0CD8D', '--km-error': '#F2ABA4', '--km-info': '#B7D8EE',
  '--km-scrim': 'rgba(3,8,16,0.72)', '--km-portrait-scrim': 'rgba(15,23,36,0.79)', '--km-star-scrim': 'rgba(15,23,36,0.87)',
  '--km-disabled-opacity': '0.55', '--km-radius-control': '8px', '--km-radius-card': '12px', '--km-shadow': '0 8px 24px rgba(0,0,0,0.30)',
};
test('24个冻结token唯一且dark-only', () => {
  expectRule('tokens', ':root', { 'color-scheme': 'dark', ...targets });
  const names = new Set(); css.tokens.walkDecls(/^--km-/, decl => { assert.ok(!names.has(decl.prop), `重复 ${decl.prop}`); names.add(decl.prop); });
  assert.equal(Object.keys(targets).length, 24);
});
test('主小窗沿同一tokens源且import先于普通规则', () => {
  for (const file of ['kimi', 'overlay']) {
    const first = css[file].nodes.find(node => node.type !== 'comment');
    assert.equal(first.type, 'atrule'); assert.equal(first.name, 'import'); assert.equal(first.params, "'./tokens.css'");
    let ordinary = false;
    for (const node of css[file].nodes) { if (node.type === 'rule') ordinary = true; if (node.type === 'atrule' && node.name === 'import') assert.equal(ordinary, false); }
  }
  expectRule('kimi', 'html.kimi-theme', { '--background': 'var(--km-bg)', '--foreground': 'var(--km-text)', '--primary': 'var(--km-accent)', '--primary-foreground': 'var(--km-on-accent)' });
  expectRule('overlay', ':root', { color: 'var(--km-text, #EDF4FC)', background: 'var(--km-bg, #0F1724)', 'font-size': '13px' });
});
test('小窗所有既有主题fallback等值且没有旧操作主题残留', () => {
  css.overlay.walkDecls(decl => {
    const pattern = /var\((--km-[\w-]+),\s*([^()]*)\)/g;
    for (const match of decl.value.matchAll(pattern)) if (targets[match[1]]) assert.equal(norm(match[2]), norm(targets[match[1]]), `${decl.prop}: ${decl.value}`);
  });
  for (const file of Object.keys(text)) assert.doesNotMatch(text[file], /#(?:101816(?:c9|de|e8)?|18231f|22302a|2b4438|8de0bc|52695b)\b/i);
  expectRule('kimi', '.km-champion-stars', { background: 'var(--km-star-scrim)' });
  expectRule('details', '.km-board-stars', { background: 'var(--km-star-scrim)' });
  expectRule('overlay', '.star', { background: 'var(--km-star-scrim)', color: '#FFE58D' });
});
test('评级费用材质成功错误事实色保持、OPGG只改虚线不盖已知等级', () => {
  const grade = { s: ['#F5B5AA', '#49302F'], a: ['#EFD08D', '#443B26'], b: ['#B0DDBB', '#294335'], c: ['#BAD7F2', '#293B49'], d: ['#C8D0C9', '#303B35'] };
  const rarity = { silver: ['#D6E3EE', '#2A3540'], gold: ['#F2D590', '#443C27'], prismatic: ['#E1D5F7', '#3B3249'] };
  for (const [key, values] of Object.entries(grade)) {
    expectRule('tokens', ':root', { [`--km-grade-${key}`]: values[0], [`--km-grade-${key}-bg`]: values[1] });
    expectRule('overlay', `.comp-tier[data-tier="${key.toUpperCase()}"]`, { color: `var(--km-grade-${key}, ${values[0]})`, background: `var(--km-grade-${key}-bg, ${values[1]})` });
    expectRule('kimi', `.comp-tier[data-tier='${key.toUpperCase()}']`, { color: `var(--km-grade-${key})`, background: `var(--km-grade-${key}-bg)` });
  }
  for (const [key, values] of Object.entries(rarity)) expectRule('tokens', ':root', { [`--km-rarity-${key}`]: values[0], [`--km-rarity-${key}-bg`]: values[1] });
  for (const [cost, color] of Object.entries({ 1: '#a7b1aa', 2: '#75cd96', 3: '#8eb8e8', 4: '#bdafe5', 5: '#f4c76b', 6: '#efaa83', 7: '#efaa83' })) expectRule('overlay', `[data-cost="${cost}"]`, { '--cost-color': color });
  assert.equal(rule('overlay', '.comp-tier[data-rating-source="opgg"]').color, undefined);
  expectRule('overlay', '.comp-tier[data-rating-source="opgg"]', { 'border-style': 'dashed' });
  expectRule('overlay', '.comp-tier[data-tier="source"]', { color: 'var(--km-info, #B7D8EE)' });
  expectRule('overlay', '#comp-menu button[aria-pressed="true"]', { color: 'var(--km-on-accent, #102436)' });
  expectRule('overlay', '.retry-button', { color: 'var(--km-on-accent, #102436)' });
  expectRule('kimi', ".kimi-item-icon[data-item-frame='Radiant']", { 'border-color': '#efc66e', 'box-shadow': '0 0 0 .5px #efc66e' });
});
test('字体栈与费用语义保持，neutral滚动条仍独立', () => {
  expectRule('tokens', ':root', { '--km-font': "-apple-system, BlinkMacSystemFont, 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif" });
  const costSource = readFileSync(new URL('frontend/apps/react/src/utils/styles.ts', root), 'utf8');
  for (const [cost, color] of [[1, 'gray'], [2, 'green'], [3, 'blue'], [4, 'purple'], [5, 'yellow']]) {
    assert.ok(costSource.includes(`case ${cost}: return { border: 'border-${color}-500', bg: 'bg-${color}-500' }`));
  }
  assert.ok(costSource.includes("default: return { border: 'border-orange-500', bg: 'bg-orange-500' }"));
  const neutral = readFileSync(new URL('frontend/apps/react/src/index.css', root), 'utf8');
  assert.match(neutral, /rgba\(255, 255, 255, 0\.25\)/); assert.match(neutral, /prefers-reduced-motion: reduce/);
  // 实施前后完整保护源码SHA另外写入证据，不把后继数据owner的合法改动永久锁死在此测试。
});
test('主窗和小窗保留 4×7 几何，只裁脸图和空格', () => {
  expectRule('details', '.km-formation', { '--board-gap': '4px', '--board-hex': 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)', padding: '4px' });
  expectRule('details', '.km-board-grid', { width: 'min(100%, 371px)', gap: 'var(--board-gap)' });
  expectRule('details', '.km-board-row', { 'grid-template-columns': 'repeat(15, minmax(0, 1fr))', gap: 'var(--board-gap)' });
  expectRule('details', '.km-board-cell', { 'grid-column': 'span 2', 'aspect-ratio': '1 / 1.14' });
  for (const row of [1, 3]) expectRule('details', `.km-board-row[data-board-row='${row}'] > .km-board-cell:first-child`, { 'grid-column': '2 / span 2' });
  expectRule('details', ".km-board-unit[data-dimmed='true']", { opacity: '.45' });
  expectRule('details', ".km-hero-item-stat[data-base-match='false']", { opacity: '.5' });
  expectRule('details', '.km-board-items', { position: 'absolute', gap: '1px' });
  expectRule('details', '.km-board-item.km-board-item', { 'aspect-ratio': '1' });
  expectRule('overlay', '.board', { display: 'flex', gap: '3px', 'padding-block': '3px' });
  expectRule('overlay', '.board-row', { 'grid-template-columns': 'repeat(15, minmax(0, 1fr))', width: 'min(100%, 312px)', gap: '3px', 'margin-inline': 'auto' });
  for (const row of [1, 3]) expectRule('overlay', `.board-row[data-board-row='${row}'] > .cell:first-child`, { 'grid-column': '2 / span 2' });
  expectRule('overlay', '.cell', { 'aspect-ratio': '1 / 1.14', 'grid-column': 'span 2' });
  assert.equal(rule('overlay', '.cell')['clip-path'], undefined);
  for (const selector of ['.cell-face', '.cell.empty']) expectRule('overlay', selector, { 'clip-path': 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)' });
  expectRule('overlay', '.legend', { 'line-height': '16px', margin: '0' });
  expectRule('details', '.km-board-avatar', { 'clip-path': 'var(--board-hex)' });
});
test('静态长状态没有新增钳行或伪全页缩放', () => {
  const readable = [['kimi', '.km-filter-summary'], ['kimi', '.km-source-stamp'], ['kimi', '.km-patch-label'], ['kimi', '.kimi-sync-message'], ['kimi', '.kimi-data-card dd'], ['details', '.km-details-source-meta dd'], ['catalog', '.catalog-card-name'], ['overlay', '#source-stamp'], ['overlay', '.option-source'], ['overlay', '.section-source'], ['overlay', '.state-panel'], ['overlay', '.provenance dd']];
  for (const [file, selector] of readable) {
    const props = rule(file, selector);
    for (const forbidden of ['line-clamp', '-webkit-line-clamp', 'max-lines']) assert.equal(props[forbidden], undefined, `${selector} ${forbidden}`);
    assert.notEqual(props['text-overflow'], 'ellipsis'); assert.notEqual(props['white-space'], 'nowrap'); assert.notEqual(props.overflow, 'hidden');
  }
  expectRule('kimi', '.km-patch-label', { display: 'inline-block', 'max-width': '100%', padding: '2px 6px', 'font-size': '12px', 'line-height': '18px', 'border-radius': '4px', color: 'var(--km-text-secondary)', background: 'var(--km-surface-raised)', border: '1px solid var(--km-border)', 'overflow-wrap': 'anywhere' });
  expectRule('kimi', '.kimi-sync-message', { 'font-size': '13px', 'line-height': '21px', 'overflow-wrap': 'anywhere' });
  for (const ast of Object.values(css)) ast.walkDecls(decl => { assert.notEqual(decl.prop, 'zoom'); if (decl.prop === 'transform') assert.doesNotMatch(decl.value, /scale\s*\(/); });
});
test('焦点与reduced-motion保持，disabled同token且正文不降透明度', () => {
  expectRule('kimi', ':where(button, a, input, summary, select):focus-visible', { outline: '2px solid var(--km-focus)', 'outline-offset': '3px' });
  expectRule('overlay', 'button:focus-visible', { outline: '2px solid var(--km-focus, #C2EAFF)', 'outline-offset': '-2px' });
  for (const file of ['kimi', 'overlay']) expectRule(file, 'button:disabled', { opacity: 'var(--km-disabled-opacity)' });
  expectRule('details', '.km-details :where(button:disabled)', { opacity: 'var(--km-disabled-opacity)' });
  expectRule('kimi', '.km-filter-chevron', { transition: 'none' }, '(prefers-reduced-motion: reduce)');
  expectRule('overlay', '.picker-arrow', { transition: 'none' }, '(prefers-reduced-motion: reduce)');
  expectRule('catalog', '.catalog-page *', { animation: 'none', transition: 'none' }, '(prefers-reduced-motion: reduce)');
  expectRule('details', '.km-details *', { 'scroll-behavior': 'auto', 'animation-duration': '.01ms', 'transition-duration': '.01ms' }, '(prefers-reduced-motion: reduce)');
  for (const selector of ['.km-source-stamp', '.kimi-status-strip', '.kimi-sync-message']) assert.equal(rule('kimi', selector).opacity, undefined);
});
test('六宽几何与 R5 星装尺寸公式，不替代实际 DOM 取证', () => {
  const budgets = [
    [320, 286, 46, 4, 46, 216.08], [390, 356, 46, 4, 46, 258.64], [412, 378, 46, 4, 46, 267.76], [840, 429, 46, 4, 46, 267.76],
    [250, 238, 39, 3, 38, 179.848], [352, 340, 39, 3, 38, 224.84],
  ];
  for (const [viewport, W, cap, g, edge, expected] of budgets) {
    const w = Math.min(cap, (W - 6.5 * g) / 7.5); const h = 1.14 * w; const B = 7.5 * w + 6.5 * g; const H = 4 * h + 3 * g;
    assert.ok(B <= W + 1e-9, `${viewport} 不溢出公式`); assert.ok(Math.abs(H + edge - expected) < .001, `${viewport} 高度公式`);
    assert.ok(H + edge <= (cap === 46 ? 270 : 230));
    const star = Math.min((w - 1.5) / 4, cap === 46 ? Math.max(7, Math.min(9, viewport * .02)) : Math.max(6, Math.min(8, viewport * .023)));
    const gear = Math.min((w - 2) / 3, cap === 46 ? Math.max(10, Math.min(13, viewport * .03)) : Math.max(8.5, Math.min(11, viewport * .034)));
    assert.ok(4 * star + 1.5 <= w + 1e-9 && 3 * gear + 2 <= w + 1e-9 && star + gear + 2 < h);
    const t = (B - 14 * g) / 15; assert.ok(Math.abs(2 * t + g - w) < 1e-9); assert.ok(Math.abs(t + g - (w + g) / 2) < 1e-9);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 7; c++) { const left = c * (w + g) + (r % 2) * (w + g) / 2; assert.ok(left + w <= B + 1e-9); assert.ok(r * (h + g) + h <= H + 1e-9); }
  }
  assert.equal(8 + 44 + 6, 58); assert.equal(16 + 44 + 10, 70); assert.equal(8 * 2 + 24, 40); assert.equal(12 * 2 + 30, 54);
  // 小窗250：menu内容不足六个44px按钮同排，auto-fit/wrap必须允许换行。
  const menuInner = 250 - 6 * 2 - 2 - 6 * 2; assert.ok(6 * 44 + 5 * 3 > menuInner); assert.ok(4 * 44 + 3 * 3 <= menuInner);
});
test('HTML 保留 R5 主题色与入口基线，额外校验唯一的工具标签', () => {
  const main = readFileSync(new URL('frontend/apps/react/index.html', root), 'utf8');
  const overlay = readFileSync(new URL('frontend/apps/react/overlay.html', root), 'utf8');
  assert.doesNotMatch(main, /name=["']theme-color["']/); assert.equal(sha(main), 'e363c55fecf77837811d376fa513af863416a4ff65ae504334e037885aeb5d2a');
  assert.match(overlay, /<meta name="theme-color" content="#0F1724" \/>/);
  // f8c27a6 的工具入口是 R5 之后唯一允许的新增行。精确验证后复算原始 R5 指纹。
  const tools = '        <button id="tab-tools" type="button" data-tab="tools" role="tab" aria-controls="content" aria-selected="false" tabindex="-1">工具</button>\n';
  assert.equal(overlay.split(tools).length, 2);
  assert.ok(overlay.includes(tools + '      </nav>'));
  const r5 = overlay.replace(tools, '');
  assert.equal(sha(r5.replace('content="#0F1724"', 'content="#101816"')), 'ca6364d06d89dec33933553d9eac63337616d62669bb6bbff7a450a53fbe9f58');
  assert.match(overlay, /<script type="module" src="\/src\/overlay\.ts"><\/script>/);
});

test('R5：头像与主副棋盘星装同框，绝对定位、两行相接、按需占高', () => {
  for (const [file, frame, stars, items] of [
    ['kimi', '.km-champion-portrait', '.km-champion-stars', '.km-champion-items'],
    ['details', '.km-board-unit', '.km-board-stars', '.km-board-items'],
    ['overlay', '.cell', '.star', '.unit-items'],
  ]) {
    expectRule(file, frame, { '--gear-row': '0px', '--star-row': '0px' });
    expectRule(file, stars, { display: 'flex', position: 'absolute', 'justify-content': 'center', bottom: 'var(--gear-row)', height: 'var(--star-row)', color: '#FFE58D' });
    expectRule(file, `${stars} svg`, { width: 'var(--star-size)', height: 'var(--star-size)' });
    expectRule(file, items, { display: 'flex', position: 'absolute', 'justify-content': 'center', bottom: '0', height: 'var(--gear-row)', gap: '1px' });
  }
  expectRule('details', '.km-board-unit', { '--star-size': 'min(clamp(7px, 2vw, 9px), (100cqw - 1.5px) / 4)', '--gear-size': 'min(clamp(10px, 3vw, 13px), (100cqw - 2px) / 3)' });
  expectRule('overlay', '.cell', { '--star-size': 'min(clamp(6px, 2.3vw, 8px), (100cqw - 1.5px) / 4)', '--gear-size': 'min(clamp(8.5px, 3.4vw, 11px), (100cqw - 2px) / 3)' });
  expectRule('overlay', '.instance-avatar', { width: '50px', height: '64px' });
});
test('R5：实心 SVG 保留星级读屏名，无数字角标；装备按源序至多三件', () => {
  const src = rel => readFileSync(new URL(`frontend/apps/react/src/${rel}`, root), 'utf8');
  const common = src('components/game/Champion.tsx'), small = src('overlay.ts');
  assert.match(common, /aria-label=\{`\$\{starTier\}星`\}/);
  assert.match(common, /<svg[^>]*fill="currentColor"[^>]*aria-hidden="true"[^>]*focusable="false"><path d=\{STAR_PATH\}/);
  assert.match(small, /setAttribute\('aria-label', `\$\{stars\}星`\)/);
  assert.match(small, /path.setAttribute\('d', STAR_PATH\)/);
  for (const body of [common, small]) assert.match(body, /\.slice\(0, 3\)/);
  for (const body of [common, small, ...['OverviewTab/FormationCell', 'OverviewTab/FormationBoard', 'HeroesBuildTab/index'].map(name => src(`pages/CompDetailsPage/components/${name}.tsx`))]) {
    assert.doesNotMatch(body.replaceAll(/aria-label[^\n]*?星/g, ''), /[★☆]|\}(?:\s*星|\s*✦)/);
  }
});


test('T49：实际 Chromium 渲染 Augment 组件，仅一次编码字面加号并在404保名降级', { skip: !process.env.PLAYWRIGHT_MODULE || !process.env.CHROMIUM_PATH, timeout: 60000 }, async () => {
  const esbuild = require('esbuild')
  const sourceDirectory = fileURLToPath(new URL('../frontend/apps/react/src/', import.meta.url))
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import { Augment } from './components/game/Augment.tsx'; let root; window.mountT49 = (names) => { root ??= createRoot(document.querySelector('#mount')); root.render(React.createElement('section', null, names.map(name => React.createElement(Augment, { key: name, id: 'TFT19_Augment+Probe', record: { name }, showTooltip: false })))) }`
  const stubSources = {
    utils: `export const cn = (...values) => values.filter(value => typeof value === 'string').join(' ')`,
    '@/store/globalStore': `export const useGlobalStore = selector => selector({ lookupsIndex: { augmentsById: {} } })`,
    '@/utils/augmentAppearance': `export const augmentRarity = () => 'Rare'; export const augmentMaterial = () => ({ fill: 'transparent', glow: 'transparent' })`,
    '@/utils/styles': `export const getAugmentSizeClasses = () => ({ container: 'probe-size' })`,
    '../common/WithTooltip': `export const WithTooltip = ({ children }) => children`,
  }
  const bundled = await esbuild.build({ stdin: { contents: entry, resolveDir: sourceDirectory, sourcefile: 't49-probe.tsx', loader: 'tsx' }, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', write: false, plugins: [{ name: 't49-component-stubs', setup(build) {
    build.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubSources, args.path) ? ({ path: args.path, namespace: 't49-stub' }) : undefined)
    build.onLoad({ filter: /.*/, namespace: 't49-stub' }, args => ({ contents: stubSources[args.path], loader: 'tsx' }))
    build.onResolve({ filter: /.*/ }, args => args.path === '@/utils/presentation' ? ({ path: `${sourceDirectory}utils/presentation.ts` }) : undefined)
  } }] })
  const card = readFileSync(new URL('../frontend/apps/react/src/pages/AugmentsPage/components/AugmentCard.tsx', import.meta.url), 'utf8')
  assert.equal((card.match(/<Augment id={id} record={augment}/g) || []).length, 2, '列表卡与详情实际共用 Augment')
  const augment = readFileSync(new URL('../frontend/apps/react/src/components/game/Augment.tsx', import.meta.url), 'utf8')
  assert.match(augment, /augmentIconUrl\(id, localIcon, document\.baseURI\)/)
  assert.match(augment, /onError=\{\(\) => setFailedSrc\(src\)\}/)
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const context = await browser.newContext({ viewport: { width: 352, height: 640 } }), page = await context.newPage(), requests = [], allRequests = [], pageErrors = [], consoleErrors = []
  page.on('request', request => allRequests.push(request.url()))
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  try {
    await page.route('**/cdn/file/metatft/augments/**', async route => { requests.push(route.request().url()); await route.fulfill({ status: 404, body: 'deliberately missing icon' }) })
    await page.route('http://127.0.0.1:38001/', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<main id="mount"></main>' }))
    await page.goto('http://127.0.0.1:38001/')
    await page.addScriptTag({ content: bundled.outputFiles[0].text })
    await page.evaluate(() => window.mountT49(['强化图鉴卡片']))
    const waitForFallback = async name => { try { await page.waitForFunction(expected => document.querySelector('#mount .augment-fallback')?.getAttribute('aria-label') === `${expected} · 图标缺失`, name, { timeout: 5000 }) } catch (error) { const observed = await page.evaluate(() => ({ base: document.baseURI, type: typeof window.mountT49, body: document.body.innerHTML, html: document.querySelector('#mount')?.innerHTML })); throw new Error(`${error.message}; routeRequests=${JSON.stringify(requests)}; browserRequests=${JSON.stringify(allRequests)}; pageErrors=${JSON.stringify(pageErrors)}; consoleErrors=${JSON.stringify(consoleErrors)}; dom=${JSON.stringify(observed)}`) } }
    await waitForFallback('强化图鉴卡片')
    assert.equal(requests.length, 1)
    await page.evaluate(() => window.mountT49(['强化详情']))
    await waitForFallback('强化详情')
    assert.equal(requests.length, 2)
    for (const request of requests) { assert.match(request, /tft19_augment%2Bprobe\.png$/); assert.doesNotMatch(request, /%252B|\+|%20/) }
  } finally { await context.close(); await browser.close() }
})



test('T49：AWS Chromium 主/副窗实绘同名副本、星装行、未知星及棋盘空格', { skip: !process.env.PLAYWRIGHT_MODULE || !process.env.CHROMIUM_PATH || !process.env.TEST_WEB_ROOT || !process.env.T41_EVIDENCE_ROOT, timeout: 60000 }, async () => {
  const esbuild = require('esbuild')
  const reactPath = require.resolve('react')
  const sourceDirectory = fileURLToPath(new URL('../frontend/apps/react/src/', import.meta.url))
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import { Champion } from './components/game/Champion.tsx'; import { FormationCell } from './pages/CompDetailsPage/components/OverviewTab/FormationCell.tsx'; const overlayRowsFixture = React.createElement(React.Fragment,null,React.createElement('span',{className:'star',role:'img','aria-label':'3星'},[0,1,2].map(index=>React.createElement('svg',{key:index,viewBox:'0 0 24 24',fill:'currentColor'},React.createElement('path',{d:'M12 0.7 15.4 8l8 1-5.9 5.7 1.5 8-7-3.9-7 3.9 1.5-8L.6 9l8-1Z'})))),React.createElement('span',{className:'unit-items'},['ItemC','ItemD','ItemA'].map((id,index)=>React.createElement('span',{key:id+index,className:'kimi-item-icon','data-item-id':id})))); window.mountT49 = () => createRoot(document.querySelector('#mount')).render(React.createElement(React.Fragment, null, React.createElement('section', { id: 'main-fixtures' }, [1,2,3,4].map(stars => React.createElement(Champion, { key: stars, id: 'TFT19-Star'+stars, starTier: stars, unitOrdinal: stars-1, items: stars===2 ? ['ItemB','ItemA'] : [], showName: true })), React.createElement(Champion, { key: 'copy-a', id: 'TFT19-DupA', starTier: 1, unitOrdinal: 4, items: ['ItemA'], showName: true }), React.createElement(Champion, { key: 'copy-b', id: 'TFT19-DupB', starTier: 3, unitOrdinal: 5, items: ['ItemC','ItemD'], showName: true }), React.createElement(Champion, { key: 'unknown', id: 'TFT19-Unknown', unitOrdinal: 6, items: ['Item1','Item2','Item3','Item4'], showName: true }), React.createElement('div', { id:'board-fixture' }, React.createElement(FormationCell, { champion:'TFT19-DupA', stars:4, ordinal:4, items:['ItemC','ItemD','ItemA','ItemB'] }), React.createElement(FormationCell, {}))), React.createElement('div', { id: 'overlay-board' }, React.createElement('div', { className:'cell', 'data-stars':3, 'data-equipped':'true' }, React.createElement('span',{className:'cell-face'}, 'portrait'), overlayRowsFixture))) )`
  const stubSources = {
    utils: `export const cn = (...values) => values.flat(Infinity).filter(value => typeof value === 'string').join(' ')`,
    '@/store/globalStore': `export const useGlobalStore = selector => selector(window.t49Store)`,
    '@/utils/styles': `export const getChampionCostColor = () => ({ border: 'border-white', bg: 'bg-blue' })`,
    '../common/AssetImage': `import React from 'react'; export default ({alt,className}) => React.createElement('span',{className,'aria-label':alt},'portrait')`,
    '@/components/common/AssetImage': `import React from 'react'; export default ({alt,className}) => React.createElement('span',{className,'aria-label':alt},'portrait')`,
    '../common/WithTooltip': `export const WithTooltip = ({ children }) => children`,
    './Item': `import React from 'react'; export const Item = ({id,className}) => React.createElement('span',{className,'data-item-id':id,role:'img','aria-label':id})`,
    '@/components/game/Item': `import React from 'react'; export const Item = ({id,className}) => React.createElement('span',{className,'data-item-id':id,role:'img','aria-label':id})`,
  }
  const bundled = await esbuild.build({ stdin:{contents:entry,resolveDir:sourceDirectory,sourcefile:'t49-render-probe.tsx',loader:'tsx'}, bundle:true,platform:'browser',format:'iife',jsx:'automatic',write:false,plugins:[{name:'t49-real-ui-components',setup(build){
    build.onResolve({filter:/^react$/},()=>({path:reactPath}))
    build.onResolve({filter:/.*/},args=>Object.hasOwn(stubSources,args.path)?({path:args.path,namespace:'t49-stub'}):undefined)
    build.onLoad({filter:/.*/,namespace:'t49-stub'},args=>({contents:stubSources[args.path],loader:'tsx'}))
    build.onResolve({filter:/.*/},args=>args.path==='@/utils/presentation'?({path:`${sourceDirectory}utils/presentation.ts`}):args.path==='@/components/game/Champion'?({path:`${sourceDirectory}components/game/Champion.tsx`}):undefined)
    build.onResolve({filter:/.*/},args=>args.path==='../../detailModel'?({path:`${sourceDirectory}pages/CompDetailsPage/detailModel.ts`}):undefined)
  }}]})
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href)
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']})
  const cssFiles=[];const collect=dir=>{for(const name of readdirSync(dir,{withFileTypes:true})){const path=join(dir,name.name);if(name.isDirectory())collect(path);else if(name.name.endsWith('.css'))cssFiles.push(readFileSync(path,'utf8'))}};collect(process.env.TEST_WEB_ROOT);assert.ok(cssFiles.length>0)
  const css=cssFiles.join('\n'), fixtureNames=['TFT19-Star1','TFT19-Star2','TFT19-Star3','TFT19-Star4','TFT19-DupA','TFT19-DupB','TFT19-Unknown']
  const store={lookupsIndex:{unitsById:Object.fromEntries(fixtureNames.map((id,index)=>[id,{name:index===4||index===5?'同名英雄':id,cost:1}]))}}
  const context=await browser.newContext({viewport:{width:320,height:640}}),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message))
  try{
    await page.setContent('<base href="http://127.0.0.1:38001/"><main id="mount"></main>');await page.addStyleTag({content:css});await page.evaluate(value=>{window.t49Store=value},store);await page.addScriptTag({content:bundled.outputFiles[0].text});await page.evaluate(()=>window.mountT49())
    try { await page.waitForFunction(()=>document.querySelectorAll('#main-fixtures .km-champion-portrait').length===7, null, {timeout:8000}) } catch(error) { const observed=await page.evaluate(()=>({mount:document.querySelector('#mount')?.innerHTML, body:document.body.innerHTML})); await browser.close(); throw new Error(`${error.message}; pageErrors=${JSON.stringify(errors)}; dom=${JSON.stringify(observed)}`) }
    for(let stars=1;stars<=4;stars++){const frame=page.locator(`#main-fixtures [data-unit-ordinal="${stars-1}"] .km-champion-portrait`);assert.equal(await frame.locator('.km-champion-stars svg').count(),stars);assert.equal(await frame.locator('.km-champion-stars').getAttribute('aria-label'),`${stars}星`);assert.equal(await frame.locator('.km-champion-stars').innerText(),'')}
    const duplicates=page.locator('#main-fixtures [data-unit-id^="TFT19-Dup"] .km-champion-portrait');assert.equal(await duplicates.count(),2)
    assert.equal(await duplicates.nth(0).locator('.km-champion-stars svg').count(),1);assert.equal(await duplicates.nth(1).locator('.km-champion-stars svg').count(),3)
    assert.deepEqual(await duplicates.nth(0).locator('[data-item-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.itemId)),['ItemA']);assert.deepEqual(await duplicates.nth(1).locator('[data-item-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.itemId)),['ItemC','ItemD'])
    const unknown=page.locator('#main-fixtures [data-unit-ordinal="6"] .km-champion-portrait');assert.equal(await unknown.locator('.km-champion-stars').count(),0);assert.deepEqual(await unknown.locator('[data-item-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.itemId)),['Item1','Item2','Item3'])
    assert.equal(await page.locator('#board-fixture .km-board-unit').count(),1);assert.equal(await page.locator('#board-fixture .km-board-unit .km-board-stars svg').count(),4);assert.deepEqual(await page.locator('#board-fixture .km-board-unit .km-board-items [data-item-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.itemId)),['ItemC','ItemD','ItemA'])
    const board=page.locator('#board-fixture .km-board-unit');assert.equal(await board.getAttribute('data-unit-ordinal'),'4');assert.equal(await page.locator('#board-fixture .km-board-empty .km-board-stars').count(),0)
    const metrics=await page.locator('#main-fixtures [data-unit-ordinal="4"] .km-champion-stars').evaluate(el=>({position:getComputedStyle(el).position,bottom:getComputedStyle(el).bottom,height:getComputedStyle(el).height,frame:el.parentElement.getBoundingClientRect().toJSON(),row:el.getBoundingClientRect().toJSON()}));assert.equal(metrics.position,'absolute');assert.ok(metrics.row.bottom<=metrics.frame.bottom+0.1)
    assert.deepEqual(errors,[]);await page.screenshot({path:join(process.env.T41_EVIDENCE_ROOT,'R5-portrait-main-320.png'),fullPage:true})
  }finally{await context.close()}
  const small=await browser.newContext({viewport:{width:250,height:500}}),popup=await small.newPage();try{
    await popup.setContent('<main id="mount"><div id="overlay-board"><div class="cell" data-stars="3" data-equipped="true"><span class="cell-face">portrait</span><span class="star" role="img" aria-label="3星"><svg></svg><svg></svg><svg></svg></span><span class="unit-items"><span class="kimi-item-icon" data-item-id="ItemC"></span><span class="kimi-item-icon" data-item-id="ItemD"></span><span class="kimi-item-icon" data-item-id="ItemA"></span></span></div><div class="cell empty" aria-hidden="true"></div></div></main>');await popup.addStyleTag({content:css})
    const cell=popup.locator('.cell').first(),bounds=await cell.boundingBox();assert.ok(bounds&&bounds.width>0);assert.equal(await cell.locator('.star svg').count(),3);assert.equal(await cell.locator('.unit-items [data-item-id]').count(),3);assert.equal(await cell.evaluate(el=>getComputedStyle(el).clipPath),'none');assert.notEqual(await cell.locator('.cell-face').evaluate(el=>getComputedStyle(el).clipPath),'none');assert.notEqual(await popup.locator('.cell.empty').evaluate(el=>getComputedStyle(el).clipPath),'none')
    await popup.screenshot({path:join(process.env.T41_EVIDENCE_ROOT,'R5-overlay-portrait-250.png'),fullPage:true})
  }finally{await small.close();await browser.close()}
})

test('R5：详情动作、导航焦点和桌面并排工具区', () => {
  expectRule('kimi', '.kimi-nav button:focus-visible', { 'outline-offset': '-2px' });
  expectRule('kimi', '.km-comps-controls', { display: 'grid', 'grid-template-columns': 'minmax(0, 1.2fr) minmax(0, 1fr)', gap: '6px' }, '(min-width: 840px)');
  expectRule('details', '.km-details-overlay.km-details-overlay', { background: 'var(--km-accent)', color: 'var(--km-on-accent)' });
  expectRule('details', '.km-details.km-details', { width: '480px' }, '(min-width: 840px)');
  assert.equal(rule('overlay', '#comp-name')['text-overflow'], undefined);
  assert.equal(rule('kimi', '.kimi-updated').width, undefined);
  assert.doesNotMatch(text.kimi, /\.kimi-updated\s*\{[^}]*\bwidth:\s*100%/);
});
