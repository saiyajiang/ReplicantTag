// ==UserScript==
// @name         ReplicantTag · 用户标记器（昵称/UID · 视频/评论留痕）
// @name:zh-CN   ReplicantTag · 用户标记器（昵称/UID · 视频/评论留痕）
// @namespace    https://github.com/saiyajiang/ReplicantTag
// @version      1.7.3
// @description  给视频或评论对应的用户打标记：自动记录昵称与UID；标记视频时同时记录标题、BV号与视频时间，标记评论时记录评论内容。标记可下拉复用，一个用户可有多个标记；标记直接显示在评论区行右侧、视频卡片UP名右侧、播放页昵称右侧，支持隐身模式一键隐藏全部痕迹，支持导出/导入备份。采用浮层渲染，不向页面插入任何节点。支持B站视频页、用户空间页、视频卡片与评论区，后续将扩展至更多站点。本脚本由 AI 编写。
// @description:en  Tag users behind videos or comments: auto-record nickname & UID; for videos it also keeps the title, BV id and publish date, for comments it keeps the comment text. Tags are reusable from a dropdown and a user can carry several at once. Rendered in a standalone overlay layer (no DOM injected into the page): beside the comment level badge, under video card titles, and at the left edge of the UP panel. Stealth mode hides everything, JSON export/import included. Bilibili only for now. This script is written by AI.
// @author       saiyajiang
// @license      MIT
// @homepageURL  https://github.com/saiyajiang/ReplicantTag
// @supportURL   https://github.com/saiyajiang/ReplicantTag/issues
// @downloadURL  https://raw.githubusercontent.com/saiyajiang/ReplicantTag/main/ReplicantTag.user.js
// @updateURL    https://raw.githubusercontent.com/saiyajiang/ReplicantTag/main/ReplicantTag.user.js
// @match        *://*.bilibili.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @run-at       document-idle
// @icon         https://raw.githubusercontent.com/saiyajiang/ReplicantTag/main/icon.svg
// @tag          bilibili
// @tag          productivity
// @tag          标记
// ==/UserScript==

/*
 * 本脚本由 AI 编写。
 *
 * 关于「给人打标签」这件事：
 * 给人贴标签本身就是一种不好的行为——它把立体的人压成扁平的符号，容易演变成偏见、
 * 歧视与网暴，也可能因为一次误判就长期影响你对某个人的判断。请谨慎使用，尽量只描述
 * 可观察到的事实与行为，不要对真实的人做价值评判、人身攻击或敏感信息归档。
 *
 * 但另一方面，网络上确实存在大量无法被定义的人：营销号、搬运号、机器人、水军、
 * 反复出现的抬杠账号……它们的行为高度扁平化、模式化，几乎不呈现人格的复杂性，
 * 更像一个个重复的 NPC。面对这类账号，逐个重新辨认的成本极高，有时候不得不对
 * 这些「NPC」做标记管理，才能保护自己的注意力与信息环境。
 *
 * 本脚本仅是一个本地的记录工具，数据保存在你自己的浏览器里，不会上传任何数据。
 * 如何使用它，取决于你。
 *
 * 当前支持站点：哔哩哔哩（bilibili.com）。后续计划扩展至更多站点，架构已按多站点预留。
 *
 * 实现说明（1.1.0）：所有页面内标记均渲染在独立的浮层（overlay）中，脚本绝不向
 * 页面自身的 DOM / Shadow DOM 插入、移动或删除任何节点。B站评论区由前端框架渲染，
 * 向其内部插入外部节点会破坏框架的 DOM 协调，导致整块评论区被卸载。
 */

/* global GM_setValue, GM_getValue, GM_addStyle, GM_registerMenuCommand, GM_unregisterMenuCommand */

(function () {
  'use strict';

  /* ====================== 常量 ====================== */

  const STORE_KEY = 'ReplicantTag_store_v1';
  const MAX_ITEMS_PER_USER = 50;   // 每个用户最多保留的留痕条数
  const MAX_TAG_LIB = 500;         // 历史标记（下拉候选）上限
  const MAX_CHIPS = 3;             // 页面上最多直接展示的标记个数，其余折叠为 +N
  const SHADOW_DEPTH = 4;          // 递归下潜 Shadow DOM 的层数（B站新组件是 Web Component）
  const MAX_BOXES = 150;           // 浮层里同时渲染的标记框上限，超出按视口距离淘汰
  const MAX_TARGETS = 500;         // 追踪的锚点总数上限，防止长列表无限膨胀
  const SCAN_INTERVAL = 8000;      // 兜底全量扫描间隔（主要靠 MutationObserver 驱动）
  const SHADOW_CACHE_TTL = 4000;   // shadow root 列表缓存有效期，避免每次扫描全量遍历 DOM
  const VIEW_MARGIN = 200;         // 视口外这么多像素内的锚点仍参与定位，之外的直接跳过计算

  // 候选元素：昵称不一定是 <a>，B站各版本用过 span / div / 自定义组件；
  // 也不一定有 href，UID 可能挂在自身或近祖先的 data-* 上。
  // 收集后统一用 uidFromChain 过滤，能取到 UID 的才成为锚点。
  const LINK_SEL = [
    'a[href*="space.bilibili.com"]',
    'a[data-user-id]', 'a[data-mid]', 'a[data-uid]',
    '[data-user-id]', '[data-mid]', '[data-uid]', '[data-user-mid]',
    '[class*="user-name"]', '[class*="nickname"]', '[class*="author-name"]',
    '.sub-reply-user-name', '.reply-user-name', '.up-name', '.name',
  ].join(',');
  // 昵称兜底查找用的选择器（在锚点附近找文字）
  const NICK_SEL = [
    '[class*="user-name"]', '[class*="nickname"]', '[class*="author-name"]',
    '[class*="user-nick"]', '.sub-reply-user-name', '.reply-user-name', '.up-name', '.name',
  ];
  // 顶部导航的「动态」「关注」等 hover 下拉框：里面是 UP 主/视频列表，
  // 带 space 链接但不该被标记（浮层会盖在下拉菜单上，且那些不是当前内容的用户）。
  const HEADER_ROOT_SEL = [
    '#bili-header-container', '.bili-header', '.bili-header__bar', '.bili-header__channel',
    '.mini-header', '[id*="bili-header"]', '[class*="bili-header"]',
  ];
  // 评论区容器（用于「评论区优先」判定，避免被下拉框规则误伤）
  const COMMENT_AREA_SEL = [
    'bili-comment', 'bili-comment-thread-renderer', 'bili-comment-reply-renderer',
    'bili-comment-sub-reply', '#comment', '#commentapp', '.comment-list', '.reply-wrap',
    '[class*="comment-area"]', '[class*="sub-reply"]', '[class*="reply-list"]',
  ];
  const DROPDOWN_PANEL_SEL = [
    '.right-entry__panel', '.bili-header__dropdown', '.header-dropdown',
    '[class*="dropdown"]', '[class*="popover"]', '[class*="popper"]',
    '[class*="panel-popup"]', '[class*="hover-panel"]', '[class*="float-panel"]',
    '[class*="channel-panel"]', '[class*="header-panel"]', '[class*="nav-popup"]',
    '.v-popover', '.bili-popover', '[data-popper-placement]', '[role="menu"]',
  ];
  // 类名/属性已明确指向动态、关注下拉的，不管是否挂在 header 树内都排除
  const EXPLICIT_DROPDOWN_SEL = [
    '[class*="dynamic-panel"]', '[class*="dynamic-dropdown"]', '[class*="dynamic-list"]',
    '[class*="dynamic-popup"]', '[class*="dynamic-float"]', '[class*="dynamic-popover"]',
    '[class*="follow-panel"]', '[class*="follow-list"]', '[class*="follow-dropdown"]',
    '[class*="follow-popup"]', '[class*="attention-panel"]', '[class*="attention-list"]',
    '[class*="attention-dropdown"]', '[class*="feed-panel"]',
    '[data-popper-placement][class*="follow"]', '[data-popper-placement][class*="dynamic"]',
    '[data-popper-placement][class*="attention"]',
  ];

  // 只有播放器接近铺满视口（或页面带网页全屏类名）才按全屏处理，
  // 否则普通播放页的播放器会误伤评论区标记。
  const WEBFS_RATIO = 0.8;
  const WEBFS_CLS = /(widescreen|webfullscreen|web-fullscreen|fullscreen|player-full|mode-wide)/i;
  const CARD_SEL = ['bili-video-card', '.bili-video-card', '.video-card', '.small-item'];
  const UP_SEL = [
    '.up-panel-container', '.up-info-container', '.up-detail-container', '.up-info--container',
    '.video-owner', '[class*="up-info"]', '.up-box', 'bili-video-owner', 'bili-watch-side-owner',
    '.bili-video-owner', '.member-info', '.upper-row',
  ];
  const COMMENT_SEL = [
    'bili-comment', 'bili-comment-thread-renderer', 'bili-comment-reply-renderer',
    'bili-comment-sub-reply', 'bili-comment-reply', '.sub-reply-item', '.sub-reply',
    '[class*="sub-reply"]', '[class*="reply-item"]', '[class*="reply-list"]',
    '#comment', '.reply-wrap', '.reply-item', '[class*="comment"]', '[class*="reply"]',
  ];
  // 楼中楼兜底：判断某链接是否位于评论区大容器内
  const COMMENT_ROOT_SEL = ['bili-comment', '#comment', '#commentapp', '.comment-list', '[class*="comment-area"]'];
  const LEVEL_SEL = ['bili-comment-user-level', '.level', '.user-level', '[class*="level"]'];
  const AVATAR_SEL = ['.bili-avatar', '[class*="avatar"]', 'img'];
  const TITLE_SEL = ['h1.video-title', '.video-title', '.tit', '.title'];
  const CARD_TITLE_SEL = ['.bili-video-card__info--tit', '[class*="info--tit"]', '.bili-video-card__info--title', '.title', '.tit'];
  // 卡片下方「UP 名」所在的那一行
  const CARD_OWNER_SEL = ['.bili-video-card__info--owner', '[class*="info--owner"]', '.bili-video-card__info--author', '[class*="author"]', '.up-name'];
  const PUBDATE_SEL = ['[class*="pubdate"]', '[class*="pub-date"]', '.video-data .date', '.bili-video-info__date'];
  // 用户空间页（space.bilibili.com）的昵称元素
  const SPACE_NICK_SEL = ['#h-name', '.nickname', '.h-name', '.name', '[class*="nickname"]', 'h1'];
  // 播放器容器：全屏 / 网页全屏时它会铺满视口，标记必须避开这块区域
  const PLAYER_SEL = [
    '.bpx-player-container', '#bilibili-player', '#bofqi', '#playerWrap',
    '.player-container', '.bpx-player-primary-area', 'bpx-player',
    '[class*="player-wrap"]', '[class*="player-container"]', 'video',
  ];
  // 点开的图片查看器 / 视频浮层 / 模态弹层。这类层是模态的，标记浮层不该盖在上面。
  // 注意刻意不含普通播放页的 .bpx-player-container 等：那属于页面内容，不是"打开"的层。
  const MEDIA_VIEWER_SEL = [
    '[class*="image-viewer"]', '[class*="img-viewer"]', '[class*="photo-viewer"]',
    '[class*="picture-viewer"]', '[id*="image-viewer"]', '[id*="img-viewer"]',
    '[class*="lightbox"]', '[class*="image-preview"]', '[class*="img-preview"]',
    '[class*="preview-image"]', '[class*="picture-preview"]', '[class*="photo-preview"]',
    '[class*="video-preview"]', '[class*="player-modal"]', '[class*="video-modal"]',
    '[class*="modal-player"]', '[class*="video-popup"]', '[class*="popup-player"]',
    '[class*="bili-modal"]', '[class*="bili-dialog"]', '[class*="viewer-container"]',
    '[role="dialog"]', '[aria-modal="true"]',
  ];
  const VIEWER_CACHE_TTL = 400;   // 查看器开关是瞬时状态，缓存只用来压住每帧重复查询

  /* ====================== 存储 ====================== */

  let store = readStore();
  let storeRev = store.rev || 0;

  function blankStore() {
    return { users: {}, tagLib: [], settings: { stealth: false, enabled: true, dim: false, hideDropdown: true, offset: { x: 0, y: 0 } }, rev: 0 };
  }

  function readStore() {
    let raw = null;
    try { raw = GM_getValue(STORE_KEY, null); } catch (e) { /* 沙箱异常忽略 */ }
    if (raw == null) { try { raw = localStorage.getItem(STORE_KEY); } catch (e) { /* 隐身窗口兜底 */ } }
    if (!raw) return blankStore();
    try {
      const o = JSON.parse(raw);
      return {
        users: (o && o.users) || {},
        tagLib: (o && o.tagLib) || [],
        settings: Object.assign({ stealth: false, enabled: true, dim: false, hideDropdown: true, offset: { x: 0, y: 0 } }, (o && o.settings) || {}),
        rev: (o && o.rev) || 0,
      };
    } catch (e) {
      return blankStore();
    }
  }

  // 双写：GM 存储为主，localStorage 为镜像（浏览器无痕/隐身窗口下也能正常工作）
  function saveStore() {
    store.rev = (store.rev || 0) + 1;
    storeRev = store.rev;
    let raw = '';
    try { raw = JSON.stringify(store); } catch (e) { return; }
    try { GM_setValue(STORE_KEY, raw); } catch (e) { /* 忽略 */ }
    try { localStorage.setItem(STORE_KEY, raw); } catch (e) { /* 忽略 */ }
    applyStealth();
    refreshAllBoxes();
  }

  function getUser(uid, nickname) {
    if (!store.users[uid]) {
      store.users[uid] = { uid: uid, nickname: nickname || '', tags: [], items: [], createdAt: Date.now(), updatedAt: Date.now() };
    }
    const u = store.users[uid];
    if (nickname && u.nickname !== nickname) u.nickname = nickname;
    return u;
  }

  function addMark(uid, nickname, ctx, tagRaw) {
    const tags = String(tagRaw || '')
      .split(/[,，;；|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!tags.length) return 0;
    const u = getUser(uid, nickname);
    tags.forEach((t) => {
      if (u.tags.indexOf(t) === -1) u.tags.push(t);
      if (store.tagLib.indexOf(t) === -1) store.tagLib.push(t);
    });
    if (store.tagLib.length > MAX_TAG_LIB) store.tagLib = store.tagLib.slice(-MAX_TAG_LIB);
    u.items.unshift({
      id: 'i' + Date.now() + Math.random().toString(36).slice(2, 6),
      type: ctx.type,                 // 'video' | 'comment' | 'manual'
      tags: tags.slice(),
      bv: ctx.bv || '',
      title: ctx.title || '',
      videoTime: ctx.videoTime || '',
      content: ctx.content || '',
      url: ctx.url || location.href,
      at: Date.now(),
    });
    if (u.items.length > MAX_ITEMS_PER_USER) u.items.length = MAX_ITEMS_PER_USER;
    u.updatedAt = Date.now();
    saveStore();
    return tags.length;
  }

  function removeTag(uid, tag) {
    const u = store.users[uid];
    if (!u) return;
    u.tags = u.tags.filter((t) => t !== tag);
    u.updatedAt = Date.now();
    saveStore();
  }

  /* ---------------- 标签库：统计 / 排序 / 改名 / 合并 ---------------- */

  // 实时统计，不额外持久化计数字段，避免与 users 数据不一致。
  // users = 带该标签的用户数；uses = 用户标签 + 留痕标签中出现总次数。
  function tagStats() {
    const map = new Map();
    const ensure = (t) => {
      if (!map.has(t)) map.set(t, { name: t, users: 0, uses: 0 });
      return map.get(t);
    };
    (store.tagLib || []).forEach((t) => { if (t) ensure(t); });
    Object.keys(store.users || {}).forEach((uid) => {
      const u = store.users[uid];
      if (!u) return;
      (u.tags || []).forEach((t) => { if (t) { ensure(t).users++; ensure(t).uses++; } });
      (u.items || []).forEach((it) => {
        (it.tags || []).forEach((t) => { if (t) ensure(t).uses++; });
      });
    });
    const out = Array.from(map.values());
    // 常用的排前面：用户数 → 总使用次数 → 名称，保证顺序稳定
    out.sort((a, b) => b.users - a.users || b.uses - a.uses || a.name.localeCompare(b.name, 'zh-CN'));
    return out;
  }

  // 按常用度排序的标签名列表，供下拉候选与管理界面使用
  function sortedTagLib() {
    const stats = tagStats();
    const rank = new Map(stats.map((s, i) => [s.name, i]));
    return (store.tagLib || []).slice().sort((a, b) => (rank.get(a) == null ? 1e9 : rank.get(a)) - (rank.get(b) == null ? 1e9 : rank.get(b)));
  }

  // 把标签 from 换成 to。to 已存在时即为「合并」，自动去重。
  // 覆盖：每个用户的 tags、每条留痕的 tags、标签库本身。
  function renameTag(from, to) {
    from = String(from || '').trim();
    to = String(to || '').trim().split(/[,，;；|]+/)[0].trim();
    if (!from || !to || from === to) return 0;
    let n = 0;
    const fix = (arr) => {
      if (!arr || !arr.length) return arr;
      const out = [];
      let changed = false;
      for (const t of arr) {
        const v = t === from ? to : t;
        if (v !== t) changed = true;
        if (out.indexOf(v) === -1) out.push(v);
        else changed = true; // 合并导致的去重也算一处改动
      }
      if (changed) n++;
      return out;
    };
    Object.keys(store.users || {}).forEach((uid) => {
      const u = store.users[uid];
      if (!u) return;
      if ((u.tags || []).indexOf(from) !== -1) u.tags = fix(u.tags);
      (u.items || []).forEach((it) => {
        if ((it.tags || []).indexOf(from) !== -1) it.tags = fix(it.tags);
      });
    });
    const lib = [];
    (store.tagLib || []).forEach((t) => {
      const v = t === from ? to : t;
      if (lib.indexOf(v) === -1) lib.push(v);
    });
    store.tagLib = lib;
    saveStore();
    return n;
  }

  // 全局删除标签（不动留痕本身，只去掉标签引用）
  function deleteTagGlobally(tag) {
    tag = String(tag || '').trim();
    if (!tag) return 0;
    let n = 0;
    Object.keys(store.users || {}).forEach((uid) => {
      const u = store.users[uid];
      if (!u) return;
      if ((u.tags || []).indexOf(tag) !== -1) { u.tags = u.tags.filter((t) => t !== tag); n++; }
      (u.items || []).forEach((it) => {
        if ((it.tags || []).indexOf(tag) !== -1) it.tags = it.tags.filter((t) => t !== tag);
      });
    });
    store.tagLib = (store.tagLib || []).filter((t) => t !== tag);
    saveStore();
    return n;
  }

  function removeItem(uid, id) {
    const u = store.users[uid];
    if (!u) return;
    u.items = u.items.filter((it) => it.id !== id);
    u.updatedAt = Date.now();
    saveStore();
  }

  function removeUser(uid) {
    delete store.users[uid];
    saveStore();
  }

  /* ====================== DOM 小工具 ====================== */

  function h(tag, props, kids) {
    const e = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.setAttribute('style', v);
        else if (k.indexOf('on') === 0 && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (v === true) e.setAttribute(k, '');
        else e.setAttribute(k, v);
      }
    }
    (kids || []).forEach((c) => {
      if (c == null) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }

  function matches(el, sels) {
    if (!el || el.nodeType !== 1 || typeof el.matches !== 'function') return false;
    for (let i = 0; i < sels.length; i++) {
      try { if (el.matches(sels[i])) return true; } catch (e) { /* 忽略非法选择器 */ }
    }
    return false;
  }

  // 祖先链（自动跨越 Shadow DOM 边界）
  function ancestors(el) {
    const list = [];
    let cur = el;
    let guard = 0;
    while (cur && guard++ < 60) {
      list.push(cur);
      let p = cur.parentElement;
      if (!p) {
        const rn = cur.getRootNode && cur.getRootNode();
        if (rn && rn.host) p = rn.host;
      }
      cur = p;
    }
    return list;
  }

  // 遍历 document 及所有 ShadowRoot（只读，绝不修改）
  function forEachRoot(cb) {
    for (const r of getShadowRoots()) cb(r);
  }

  // shadow root 的发现需要全量遍历 DOM，代价很高；这里缓存结果，
  // 并通过 MutationObserver 增量补进新出现的 shadow root（楼中楼展开就用这条路径）。
  let shadowCache = null;
  let shadowCacheAt = 0;
  const observedRoots = new WeakSet();
  const pendingAddedNodes = [];
  const MAX_PENDING_NODES = 1200;  // 楼中楼一次展开可能插入几百个节点，不能截断掉带 shadowRoot 的
  const MAX_SHADOW_ROOTS = 800;  // 缓存膨胀到这个量级就强制全量重建，清掉已卸载组件的残留

  function onRootMutation(muts) {
    let dirty = false;
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n && n.nodeType === 1) {
          pendingAddedNodes.push(n);
          dirty = true;
        }
      }
      // 楼中楼收起、评论区翻页会删除节点，同样需要重扫清理失效锚点
      if (m.removedNodes && m.removedNodes.length) dirty = true;
    }
    if (pendingAddedNodes.length > MAX_PENDING_NODES) pendingAddedNodes.length = MAX_PENDING_NODES;
    if (dirty) {
      noteBurst();
      scheduleScan();
      // 查看器打开/关闭是瞬时状态：让缓存失效并立即重排，不必等扫描节流
      invalidateViewerCache();
      requestLayout();
    }
  }

  // MutationObserver 不会跨 shadow boundary，必须给每个 shadowRoot 单独挂
  function observeShadowRoots(roots) {
    for (const r of roots) {
      if (r === document) continue;
      if (observedRoots.has(r)) continue;
      try {
        const mo = new MutationObserver(onRootMutation);
        mo.observe(r, { childList: true, subtree: true });
        observedRoots.add(r);
      } catch (e) { /* 忽略不可观察的 root */ }
    }
  }

  function getShadowRoots() {
    const now = Date.now();
    if (shadowCache && now - shadowCacheAt < SHADOW_CACHE_TTL) return shadowCache;
    const roots = [document];
    let frontier = [document];
    for (let d = 0; d < SHADOW_DEPTH; d++) {
      const next = [];
      for (const root of frontier) {
        let els;
        try { els = root.querySelectorAll('*'); } catch (e) { continue; }
        for (const el of els) {
          if (el.shadowRoot) { roots.push(el.shadowRoot); next.push(el.shadowRoot); }
        }
      }
      if (!next.length) break;
      frontier = next;
    }
    shadowCache = roots;
    shadowCacheAt = now;
    observeShadowRoots(roots);
    return roots;
  }

  // 增量：只遍历本次新增的节点子树，把新出现的 shadowRoot 追加进缓存（不做全量重扫）
  function extendShadowRoots() {
    if (!pendingAddedNodes.length) return 0;
    const nodes = pendingAddedNodes.splice(0, pendingAddedNodes.length);
    // 增量追加过多时强制失效，下次 scan 会全量重建并丢弃已卸载组件的 shadowRoot
    if (shadowCache && shadowCache.length > MAX_SHADOW_ROOTS) shadowCache = null;
    if (!shadowCache) { getShadowRoots(); return nodes.length; } // 缓存尚未建立，走全量即可
    const fresh = [];
    const queue = nodes.slice();
    let guard = 0;
    while (queue.length && guard++ < 4000) {
      const n = queue.shift();
      if (!n || n.nodeType !== 1) continue;
      if (n.shadowRoot && shadowCache.indexOf(n.shadowRoot) === -1) {
        shadowCache.push(n.shadowRoot);
        fresh.push(n.shadowRoot);
        queue.push(n.shadowRoot);
      }
      let kids;
      try { kids = n.children || n.querySelectorAll('*'); } catch (e) { continue; }
      for (const k of kids) queue.push(k);
    }
    if (fresh.length) observeShadowRoots(fresh);
    shadowCacheAt = Date.now(); // 增量刷新后延长缓存有效期
    return fresh.length || nodes.length;
  }

  // UID -> 昵称：跨扫描持久。某处曾取到昵称，同 UID 的其他锚点都能回填，
  // 即使那一处此刻没有昵称链接（如只有头像、或昵称被折叠）。
  const uidNickMap = new Map();

  // 元素 -> 昵称文本。
  // 关键：空结果绝不缓存。B站昵称常是异步渲染的，第一次扫描时文字还没插入，
  // 若缓存了空串，之后昵称出现也永远显示不出来（这正是"部分不显示昵称"的根因）。
  const nickCache = new WeakMap();

  // 整段就是描述性文字时才过滤；昵称里含"头像"等字眼（如"头像老哥"）是合法的
  const NON_NICK = /^(头像|封面|头像图片|图片|点击查看|查看主页|个人空间|进入空间|点击跳转|avatar|cover|logo|image|photo)$/i;

  function shortNick(s) {
    const t = String(s || '').replace(/^@/, '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 30 || NON_NICK.test(t)) return '';
    return t;
  }

  function attrNick(el) {
    if (!el || !el.getAttribute) return '';
    for (const k of ['title', 'aria-label', 'data-name', 'data-nickname', 'data-user-name', 'alt']) {
      const v = el.getAttribute(k);
      const n = shortNick(v);
      if (n) return n;
    }
    return '';
  }

  // 若元素是个大容器（如带 data-user-id 的整条评论），textOf 会抓到整段正文，
  // 这时优先取内部真正的昵称元素，避免把评论内容当昵称。
  function bestNick(el) {
    let t = shortNick(textOf(el)) || attrNick(el);
    if (!t || t.length > 24) {
      let found = null;
      try { found = el.querySelector && el.querySelector(NICK_SEL.join(',')); } catch (e) { /* 忽略 */ }
      const t2 = found && found !== el ? (shortNick(textOf(found)) || attrNick(found)) : '';
      if (t2 && (!t || t2.length < t.length)) t = t2;
    }
    return t;
  }

  // 在锚点附近（自身 → 兄弟 → 父容器 → 上溯几层）找昵称文字
  function nickOf(el) {
    if (!el) return '';
    if (nickCache.has(el)) return nickCache.get(el);

    let v = bestNick(el);

    // 锚点是头像/图标链接时，文字常在兄弟节点或父容器的 name 元素里
    if (!v) {
      const p = el.parentElement;
      if (p) {
        let found = null;
        try { found = p.querySelector(NICK_SEL.join(',')); } catch (e) { /* 忽略 */ }
        if (found && found !== el) v = shortNick(textOf(found)) || attrNick(found);
      }
    }
    if (!v) {
      // 上溯几层，在容器里找昵称元素（限制深度，避免抓到评论正文）
      let cur = el.parentElement;
      for (let i = 0; i < 4 && cur && !v; i++) {
        let found = null;
        try { found = cur.querySelector(NICK_SEL.join(',')); } catch (e) { /* 忽略 */ }
        if (found && found !== el) v = shortNick(textOf(found)) || attrNick(found);
        cur = cur.parentElement;
      }
    }
    if (!v) {
      // 图片 alt 常就是昵称
      try {
        const img = el.querySelector && el.querySelector('img[alt]');
        if (img) v = attrNick(img);
      } catch (e) { /* 忽略 */ }
    }

    if (v) { try { nickCache.set(el, v); } catch (e) { /* 忽略 */ } }
    return v;
  }

  function deepFindFirst(root, sels) {
    if (!root) return null;
    const queue = [root];
    let guard = 0;
    while (queue.length && guard++ < 40) {
      const r = queue.shift();
      let els;
      try { els = r.querySelectorAll('*'); } catch (e) { continue; }
      for (const el of els) {
        if (matches(el, sels)) return el;
        if (el.shadowRoot) queue.push(el.shadowRoot);
      }
    }
    return null;
  }

  // 取文本（包含 Shadow DOM 内的文本）
  // 这些标签里的内容不是正文：B站组件的 shadow DOM 常内嵌 <style>（含 --bili-* 变量），
  // 早期版本会把这些 CSS 当成评论正文抓进来。
  const SKIP_TAGS = { STYLE: 1, SCRIPT: 1, NOSCRIPT: 1, TEMPLATE: 1, LINK: 1, META: 1, HEAD: 1, TITLE: 1, SVG: 1, PATH: 1 };

  // 判断一段文本是否其实是 CSS（B站组件的 shadow DOM 里内联了 :host{--bili-xxx:...}）
  function looksLikeCSS(s) {
    const t = String(s || '');
    if (!t) return false;
    if (/--bili-[a-z0-9-]+\s*:/i.test(t)) return true;
    if (/--[a-z][a-z0-9-]{2,}\s*:/.test(t) && /[;{}]/.test(t)) return true;
    if (/@media|@keyframes|!important/.test(t)) return true;
    // 花括号成对 + 含分号/冒号，基本可判定为样式表
    if (/\{[\s\S]*\}/.test(t) && /[;:]/.test(t)) return true;
    return false;
  }

  // 把 CSS 从文本中剔除；清不干净就返回空串（宁可显示「未识别」也不要显示样式代码）
  function sanitizeContent(s) {
    let t = String(s || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (!looksLikeCSS(t)) return t;
    t = t.replace(/\/\*[\s\S]*?\*\//g, ' ');
    t = t.replace(/[^{}]*\{[^{}]*\}/g, ' ');              // 整条规则块
    t = t.replace(/--[a-zA-Z0-9-]+\s*:[^;}]*[;}]?/g, ' '); // 残留的自定义属性
    t = t.replace(/@[a-z-]+\b[^;{]*[;{]?/gi, ' ');         // @media 等 at-rule
    t = t.replace(/[a-z-]+\s*:\s*[^;{}]*;?/gi, (m) => (/[\u4e00-\u9fa5]/.test(m) ? m : ' '));
    t = t.replace(/\s+/g, ' ').trim();
    if (looksLikeCSS(t)) return '';
    // CSS 与正文混排时，去掉开头残留的样式碎片
    t = t.replace(/^[\s:;{}.,#()\[\]'"a-z-]+\s*(?=[\u4e00-\u9fa5])/i, '');
    return t.trim();
  }

  function cleanText(s) {
    return sanitizeContent(s);
  }

  // 只读 light DOM 文本（克隆后删掉 style/script，避免把内联样式算进来）
  function lightText(el) {
    if (!el) return '';
    try {
      const clone = el.cloneNode(true);
      const bad = clone.querySelectorAll ? clone.querySelectorAll('style,script,template,noscript') : [];
      for (const n of bad) n.remove();
      return sanitizeContent(clone.textContent || '');
    } catch (e) { return ''; }
  }

  // 只读 shadow DOM 里的文本，跳过 style/script
  function shadowText(el) {
    if (!el || !el.shadowRoot) return '';
    let out = '';
    const walk = (n, lv) => {
      if (lv > 8) return;
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { out += c.nodeValue; continue; }
        if (c.nodeType !== 1) continue;
        if (SKIP_TAGS[c.tagName]) continue;
        if (c.shadowRoot) walk(c.shadowRoot, lv + 1);
        walk(c, lv + 1);
      }
    };
    walk(el.shadowRoot, 0);
    return sanitizeContent(out);
  }

  function textOf(el) {
    if (!el) return '';
    let out = '';
    const walk = (n, lv) => {
      if (lv > 8) return;
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { out += c.nodeValue; continue; }
        if (c.nodeType !== 1) continue;
        if (SKIP_TAGS[c.tagName]) continue;
        if (c.hasAttribute && c.hasAttribute('hidden')) continue;
        if (c.getAttribute && c.getAttribute('aria-hidden') === 'true') continue;
        if (c.shadowRoot) walk(c.shadowRoot, lv + 1);
        walk(c, lv + 1);
      }
    };
    if (el.shadowRoot) walk(el.shadowRoot, 0);
    walk(el, 0);
    return cleanText(out);
  }

  function uidFromHref(href) {
    const s = String(href || '');
    const m = s.match(/space\.bilibili\.com\/(\d+)/);
    return m ? m[1] : '';
  }

  const UID_ATTRS = ['data-user-id', 'data-mid', 'data-uid', 'data-user-mid', 'data-uid-str'];

  // 楼中楼昵称未必有 space 链接，可能只有 data-user-id / data-mid
  function uidFromEl(el) {
    if (!el || !el.getAttribute) return '';
    for (const k of UID_ATTRS) {
      const v = el.getAttribute(k);
      if (v && /^\d{2,}$/.test(String(v).trim())) return String(v).trim();
    }
    return uidFromHref(hrefOf(el));
  }

  // UID 有时挂在祖先容器上（昵称元素自身只有 class），上溯几层找
  function uidFromChain(el) {
    if (!el) return '';
    let cur = el;
    for (let i = 0; i < 5 && cur; i++) {
      // 大评论容器上的 data-* 不能套给容器里的每一条回复
      if (cur.nodeType === 1) {
        try { if (matches(cur, COMMENT_ROOT_SEL)) break; } catch (e) { /* 忽略 */ }
      }
      const u = uidFromEl(cur);
      if (u) return u;
      let next = cur.parentElement;
      if (!next) {
        // 跨 shadow boundary 继续往上找
        try {
          const rn = cur.getRootNode && cur.getRootNode();
          if (rn && rn.host) next = rn.host;
        } catch (e) { /* 忽略 */ }
      }
      cur = next;
    }
    return '';
  }

  function hrefOf(a) {
    try { return a.getAttribute('href') || a.href || ''; } catch (e) { return ''; }
  }

  function bvFromHost(host) {
    if (!host) return '';
    const a = deepFindFirst(host.shadowRoot || host, ['a[href*="/video/BV"]', 'a[href*="bilibili.com/video"]']);
    if (a) {
      const m = hrefOf(a).match(/(BV[0-9A-Za-z]{10})/);
      if (m) return m[1];
    }
    if (host.getAttribute) {
      const attr = host.getAttribute('bvid') || host.getAttribute('data-bvid') || host.getAttribute('data-bv');
      if (attr) return String(attr);
    }
    return '';
  }

  function currentBV() {
    const m = location.pathname.match(/(BV[0-9A-Za-z]{10})/);
    return m ? m[1] : '';
  }

  function currentTitle() {
    const t = deepFindFirst(document, TITLE_SEL);
    if (t) {
      const s = textOf(t);
      if (s) return s;
    }
    return (document.title || '').replace(/\s*[-_]\s*哔哩哔哩.*$/, '').trim();
  }

  function currentPubDate() {
    const d = deepFindFirst(document, PUBDATE_SEL);
    return d ? textOf(d).slice(0, 60) : '';
  }

  /* ====================== 场景识别 ====================== */

  function classify(a) {
    const chain = ancestors(a);
    const findInChain = (sels) => {
      for (const el of chain) if (matches(el, sels)) return el;
      return null;
    };
    const card = findInChain(CARD_SEL);
    if (card) return { scene: 'card', host: card };
    const cmt = findInChain(COMMENT_SEL);
    // 评论优先于 UP：评论区里也会出现 UP 标识
    if (cmt && !findInChain(UP_SEL)) return { scene: 'comment', host: cmt };
    const up = findInChain(UP_SEL);
    if (up) return { scene: 'up', host: up };
    if (cmt) return { scene: 'comment', host: cmt };
    return null;
  }

  // 楼中楼兜底：有些子回复的容器类名不含 comment/reply 关键词，
  // 但只要链接确实落在评论区里，就按评论处理，避免"没有标记入口"。
  function classifyLoose(a) {
    const c = classify(a);
    if (c) return c;
    const chain = ancestors(a);
    for (const el of chain) {
      if (el !== a && matches(el, COMMENT_SEL)) return { scene: 'comment', host: el };
    }
    for (const el of chain) {
      if (el !== a && matches(el, COMMENT_ROOT_SEL)) {
        return { scene: 'comment', host: a.parentElement || a };
      }
    }
    // 最终兜底：容器类名再特殊，只要能取到 UID 且有昵称，就给一个通用用户场景，
    // 保证"至少有标记入口"，不让用户因为选择器没覆盖而完全无法标记。
    return { scene: 'user', host: a.parentElement || a };
  }

  // 顶部「动态」「关注」等 hover 下拉框里的用户不是当前内容的用户，
  // 浮层也不该盖在下拉菜单上。ancestors() 已跨 shadow boundary。
  //
  // 关键：**评论区优先**。B站评论项里常有 <header>、popover、dropdown、
  // [role=menu] 等类名（"更多操作"菜单、@提示、表情面板），若只看类名就排除，
  // 会把大量楼中楼评论误判成顶部下拉框 —— 这是"楼中楼经常不显示"的主因。
  function isInDropdown(el) {
    const chain = ancestors(el);
    let inHeader = false, hasPanel = false, explicit = false, inComment = false;
    for (const x of chain) {
      if (!x || x.nodeType !== 1) continue;
      try { if (!inComment && matches(x, COMMENT_AREA_SEL)) inComment = true; } catch (e) { /* 忽略 */ }
      try { if (!explicit && matches(x, EXPLICIT_DROPDOWN_SEL)) explicit = true; } catch (e) { /* 忽略 */ }
      try {
        if (!inHeader && matches(x, HEADER_ROOT_SEL)) inHeader = true;
        if (!hasPanel && matches(x, DROPDOWN_PANEL_SEL)) hasPanel = true;
      } catch (e) { /* 忽略 */ }
    }
    if (inComment) return false;          // 评论区里的用户一律保留标记入口
    if (explicit) return true;            // 明确是动态/关注面板（含 portal 到 body 的）
    return inHeader && hasPanel;          // 顶部导航树 + 浮层面板
  }

  function findLevel(a) {
    const chain = ancestors(a);
    for (let i = 0; i < Math.min(chain.length, 8); i++) {
      const el = chain[i];
      if (matches(el, LEVEL_SEL)) return el;
      const found = deepFindFirst(el, LEVEL_SEL);
      if (found && found !== a) return found;
    }
    return null;
  }

  function findAvatar(host, a) {
    const root = host && (host.shadowRoot || host);
    if (root) {
      const av = deepFindFirst(root, AVATAR_SEL);
      if (av) return av;
    }
    return a;
  }

  // 有效可视矩形：B站常把同一个用户的头像链接与昵称链接并存，需要据此去重
  function rectOf(el) {
    if (!el) return null;
    try {
      const r = el.getBoundingClientRect();
      if (!r) return null;
      if (!r.width && !r.height) return null;
      return r;
    } catch (e) { return null; }
  }

  // 有些昵称元素自身是 display:contents / 宽高为 0（文字在伪元素或子节点里），
  // 直接跳过就会丢失标记入口；上溯几层找到有尺寸的容器作为几何参考。
  function rectOfAnchored(el) {
    const r = rectOf(el);
    if (r) return r;
    let cur = el && el.parentElement;
    for (let i = 0; i < 3 && cur; i++) {
      const rr = rectOf(cur);
      if (rr && rr.width && rr.height) return rr;
      cur = cur.parentElement;
    }
    return null;
  }

  // 头像链接没有昵称文字，不能作为锚点。除了自身 class，还要看近几层祖先：
  // B站把 <a><img></a> 包在 .bili-avatar / .avatar / .face 容器里。
  function isAvatarLink(a) {
    if (!a) return false;
    const cls = String(a.className || '');
    if (/avatar|face|bili-avatar|user-face/i.test(cls)) return true;
    try { if (a.querySelector('img, svg, picture')) return true; } catch (e) { /* 忽略 */ }
    const chain = ancestors(a);
    for (let i = 0; i < Math.min(chain.length, 4); i++) {
      const el = chain[i];
      if (!el || el === a) continue;
      const c = String((el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || '');
      const tag = String(el.tagName || '');
      if (/avatar|face|bili-avatar|user-face/i.test(c) || /avatar|face/i.test(tag)) return true;
    }
    return false;
  }

  function rectNear(a, b, allowLoose) {
    if (!a || !b) return false;
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const cx1 = (a.left + a.right) / 2, cy1 = (a.top + a.bottom) / 2;
    const cx2 = (b.left + b.right) / 2, cy2 = (b.top + b.bottom) / 2;
    // 矩形真正重叠：一定是同一处
    if (ox > 0 && oy > 0) return true;

    // 头像(约 48px 高) 与昵称(约 16px 高) 的典型组合：两者不重叠但垂直相交、
    // 水平相邻。用**几何差异**识别，而不依赖 isAvatarLink 的布尔结果——
    // B站昵称链接里常内嵌 <svg> 等级图标 / 祖先带 face|avatar 类名，
    // 会把昵称也判成"头像"，导致两个候选都不满足"头像↔昵称配对"而各留一个锚点，
    // 主楼标记因此重复显示两遍。
    const sizeMismatch = (a.height > b.height * 2) || (b.height > a.height * 2);
    if (sizeMismatch && oy > 0 && ox > -160) return true;

    // 兜底：同一水平行且几乎等高时，只有显式允许才宽松合并（阈值收紧，
    // 楼中楼相邻两行中心差 ~24px 不会被误并）
    if (allowLoose && Math.abs(cy1 - cy2) <= 12 && ox > -160 && oy > -6) return true;

    // 楼中楼里上下相邻的两条回复绝不能合并（哪怕同一个 UID）
    return false;
  }

  // 同一位置多个候选时选最优锚点：有昵称 > 非头像链接 > 有矩形
  function anchorScore(c) {
    let s = 0;
    if (c.nick) s += 8;
    if (!c.isAvatar) s += 4;
    if (c.rect) s += 2;
    if (c.rect) s += Math.min(c.rect.width, 400) / 2000;
    return s;
  }

  // 同一 uid 下做空间聚类，一处只保留一个锚点
  function dedupeAnchors(cands) {
    const groups = [];
    for (const c of cands) {
      let g = null;
      for (const gg of groups) {
        // 与组内**所有**项比较（而非只比组首项）：主楼常有头像+昵称+等级等多个候选，
        // 组首矩形不一定与后来的那个相邻。
        // 注意：不能只凭 host 相同就合并。楼中楼里若 host 被识别成同一个大评论容器，
        // 会把同一用户在不同楼层的多条回复错误合并掉。
        let hit = false;
        for (const it of gg.items) {
          const loose = !!it.isAvatar !== !!c.isAvatar ||
            ((it.rect && c.rect) && ((it.rect.height > c.rect.height * 2) || (c.rect.height > it.rect.height * 2)));
          if (rectNear(it.rect, c.rect, loose)) { hit = true; break; }
        }
        if (hit) { g = gg; break; }
      }
      if (!g) { g = { host: c.host, rect: c.rect, items: [] }; groups.push(g); }
      g.items.push(c);
    }
    const out = [];
    for (const g of groups) {
      // 只要簇里存在非头像候选，就整体丢弃头像候选（头像链接没有昵称，点了也没用）
      const named = g.items.filter((it) => !it.isAvatar);
      const pool = named.length ? named : g.items;
      let best = null;
      for (const it of pool) {
        if (!best || anchorScore(it) > anchorScore(best)) best = it;
      }
      out.push(best);
    }
    return out;
  }

  function findCardTitle(host) {
    const root = host && (host.shadowRoot || host);
    if (!root) return null;
    return deepFindFirst(root, CARD_TITLE_SEL);
  }

  function findCardOwner(host) {
    const root = host && (host.shadowRoot || host);
    if (!root) return null;
    return deepFindFirst(root, CARD_OWNER_SEL);
  }

  /* ---------------- 用户空间页（space.bilibili.com） ---------------- */

  function isSpacePage() {
    if (/^space\.bilibili\.com$/i.test(location.hostname)) return true;
    if (/space\.bilibili\.com/i.test(location.hostname) && /space\.bilibili\.com\/\d+/i.test(location.href)) return true;
    return false;
  }

  function spaceUid() {
    const m = location.href.match(/space\.bilibili\.com\/(\d+)/);
    if (m) return m[1];
    const m2 = location.pathname.match(/^\/(\d{3,})/);
    return m2 ? m2[1] : '';
  }

  // 空间页顶部「本人」区域里的链接（如头像/昵称自链），不应被同 UID 规则跳过
  function isSpaceOwnerEl(el) {
    const owner = findSpaceOwnerCached();
    if (!owner || !owner.el) return false;
    return el === owner.el || owner.el.contains(el) || el.contains(owner.el);
  }

  let ownerCache = { key: '', val: null };
  function findSpaceOwnerCached() {
    const key = location.href;
    if (ownerCache.key === key && ownerCache.val) return ownerCache.val;
    const v = findSpaceOwner();
    ownerCache = { key: key, val: v };
    return v;
  }

  // 空间页顶部昵称（页面主人本人）。取最靠上的、确实有文字的那个。
  function findSpaceOwner() {
    const found = [];
    forEachRoot((root) => {
      let els;
      try { els = root.querySelectorAll(SPACE_NICK_SEL.join(',')); } catch (e) { return; }
      for (const el of els) {
        const t = textOf(el);
        if (!t || t.length > 40) continue;
        const r = rectOf(el);
        if (!r) continue;
        if (r.top < 0 || r.top > Math.max(600, window.innerHeight * 0.8)) continue;
        found.push({ el: el, nick: t, rect: r });
      }
    });
    if (!found.length) return null;
    found.sort((a, b) => a.rect.top - b.rect.top || b.rect.width - a.rect.width);
    return found[0];
  }

  // 评论正文提取。B站 bili-rich-text 的结构不固定：
  // 有时正文在 light DOM（<span>），有时整个渲染在 shadow DOM 里且混着 <style>。
  // 这里按「light → shadow(跳过样式) → 整节点」顺序尝试，每一步都做 CSS 清洗，
  // 拿到疑似 CSS 的结果就继续退到下一级，宁可显示「未识别」也不显示样式代码。
  const COMMENT_BODY_SEL = ['bili-rich-text', '.reply-content', '.root-reply', '.comment-content', '[class*="reply-content"]', '.reply-content-container', '.content'];

  function commentContent(host) {
    const root = host && (host.shadowRoot || host);
    const body = deepFindFirst(root, COMMENT_BODY_SEL);
    const tries = [];
    if (body) {
      tries.push(lightText(body));
      tries.push(shadowText(body));
      tries.push(sanitizeContent(textOf(body)));
    }
    tries.push(sanitizeContent(textOf(host)));
    for (const t of tries) {
      if (t && !looksLikeCSS(t)) return t.slice(0, 500);
    }
    return '';
  }

  function buildCtx(rec) {
    const host = rec.host;
    if (rec.scene === 'user') {
      // 通用兜底：按页面类型推断留痕内容，尽量仍能记下有用信息
      const cmt = commentContent(host);
      if (cmt) {
        return {
          type: 'comment', content: cmt, bv: currentBV(), title: currentTitle(),
          videoTime: currentPubDate(), url: location.href,
        };
      }
      if (isSpacePage()) {
        return { type: 'space', content: '', bv: '', title: rec.nick || currentTitle(), videoTime: '', url: location.href };
      }
      return {
        type: 'video', bv: bvFromHost(host) || currentBV(),
        title: textOf(findCardTitle(host)) || currentTitle(),
        videoTime: textOf(deepFindFirst(host && (host.shadowRoot || host), PUBDATE_SEL)) || currentPubDate(),
        content: '', url: location.href,
      };
    }
    if (rec.scene === 'space') {
      return {
        type: 'space',
        content: '',
        bv: '',
        title: rec.nick || currentTitle(),
        videoTime: '',
        url: location.href,
      };
    }
    if (rec.scene === 'comment') {
      return {
        type: 'comment',
        content: commentContent(host),
        bv: currentBV(),
        title: currentTitle(),
        videoTime: currentPubDate(),
        url: location.href,
      };
    }
    return {
      type: 'video',
      bv: bvFromHost(host) || currentBV(),
      title: textOf(findCardTitle(host)) || currentTitle(),
      videoTime: textOf(deepFindFirst(host && (host.shadowRoot || host), ['[class*="date"]', '[class*="time"]'])) || currentPubDate(),
      content: '',
      url: location.href,
    };
  }

  /* ====================== 浮层渲染（不向页面插入任何节点） ====================== */

  let overlay = null;
  const targets = new Map(); // anchor -> rec

  function ensureOverlay() {
    if (overlay && overlay.isConnected) return overlay;
    overlay = h('div', { class: 'rt-overlay', id: 'rt-overlay' });
    // 挂到 documentElement：避免 body 上的 transform/filter 影响 fixed 定位
    (document.documentElement || document.body).appendChild(overlay);
    return overlay;
  }

  function makeBox(rec) {
    const box = h('span', { class: 'rt-box', 'data-scene': rec.scene });
    box.__rtRec = rec;
    box.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openPanel(rec);
    });
    return box;
  }

  function renderBox(rec) {
    const box = rec.box;
    if (!box) return;
    const u = store.users[rec.uid];
    const tags = (u && u.tags) || [];
    while (box.firstChild) box.removeChild(box.firstChild);
    if (tags.length) {
      tags.slice(0, MAX_CHIPS).forEach((t) => {
        box.appendChild(h('span', { class: 'rt-chip', title: t }, [t.length > 12 ? t.slice(0, 12) + '…' : t]));
      });
      if (tags.length > MAX_CHIPS) {
        box.appendChild(h('span', { class: 'rt-chip rt-chip--more', title: tags.join('、') }, ['+' + (tags.length - MAX_CHIPS)]));
      }
      box.appendChild(h('span', { class: 'rt-mini', title: '编辑该用户的标记' }, ['✎']));
    } else {
      box.appendChild(h('span', { class: 'rt-mini rt-mini--add', title: '给该用户添加标记（UID ' + rec.uid + '）' }, ['＋标']));
    }
  }

  function refreshAllBoxes() {
    targets.forEach((rec) => {
      if (rec.rev !== storeRev) { renderBox(rec); rec.rev = storeRev; }
    });
  }

  // UP / 空间页里的操作按钮（充电、关注等），标记必须避开它们
  const BTN_SEL = ['button', '.btn', '[class*="btn"]', '[class*="follow"]', '[class*="charge"]', '[class*="attention"]', '[class*="guanzhu"]'];

  function findAvoidEls(host, a) {
    const out = [];
    const roots = [];
    const tryPush = (el) => { if (el) roots.push(el.shadowRoot || el); };
    tryPush(host);
    if (host && host.parentElement) roots.push(host.parentElement);
    if (a && a.parentElement) roots.push(a.parentElement);
    for (const r of roots) {
      let els;
      try { els = r.querySelectorAll(BTN_SEL.join(',')); } catch (e) { continue; }
      for (const el of els) {
        if (out.length >= 8) break;
        if (out.indexOf(el) !== -1) continue;
        out.push(el);
      }
      if (out.length >= 8) break;
    }
    return out;
  }

  // 按钮矩形随滚动变化必须重算，但「哪些是按钮」只需找一次，缓存在 rec 上
  function avoidRectsOf(rec) {
    if (rec.avoidEls === undefined) rec.avoidEls = findAvoidEls(rec.host, rec.a);
    const els = rec.avoidEls;
    const out = [];
    if (!els || !els.length) return out;
    for (const el of els) {
      const rc = rectOf(el);
      if (!rc) continue;
      let dup = false;
      for (const x of out) {
        if (Math.abs(x.left - rc.left) < 3 && Math.abs(x.top - rc.top) < 3) { dup = true; break; }
      }
      if (dup) continue;
      out.push(rc);
    }
    return out;
  }

  function avoidRects(host, a) {
    return avoidRectsOf({ host: host, a: a });
  }

  // 矩形是否相交（标记框 vs 按钮 / 播放器）
  function collides(left, top, bw, bh, avoids) {
    if (!avoids || !avoids.length) return false;
    for (const a of avoids) {
      if (left < a.right && left + bw > a.left && top < a.bottom && top + bh > a.top) return true;
    }
    return false;
  }

  /* ---------------- 全屏 / 网页全屏 ---------------- */

  // 真全屏（Fullscreen API）。此时整个浮层直接隐藏。
  function isFullscreenAPI() {
    try {
      return !!(document.fullscreenElement || document.webkitFullscreenElement ||
        document.mozFullScreenElement || document.msFullscreenElement);
    } catch (e) { return false; }
  }

  // 播放器元素缓存：只找一次，之后每帧只重新读矩形（网页全屏切换时矩形会变）
  let playerEls = null;
  let playerElsAt = 0;

  function getPlayerEls() {
    const now = Date.now();
    if (playerEls && now - playerElsAt < SHADOW_CACHE_TTL) return playerEls;
    const out = [];
    forEachRoot((root) => {
      let els;
      try { els = root.querySelectorAll(PLAYER_SEL.join(',')); } catch (e) { return; }
      for (const el of els) {
        if (out.length >= 6) break;
        if (out.indexOf(el) === -1) out.push(el);
      }
    });
    playerEls = out;
    playerElsAt = now;
    return out;
  }

  function invalidatePlayerEls() { playerEls = null; }

  // 页面根节点带网页全屏类名时，明确处于全屏态
  function hasWebFsClass() {
    try {
      return WEBFS_CLS.test(String(document.documentElement.className || '')) ||
        WEBFS_CLS.test(String(document.body.className || ''));
    } catch (e) { return false; }
  }

  // 只有在明确的全屏态才返回播放器矩形。
  // 上一版用 0.3 阈值，普通播放页的播放器（约占视口 70%）也会被当成全屏区域，
  // 导致播放器附近的评论/UP 标记被误隐藏 —— 这正是"部分不显示标记选项"的一个来源。
  function playerRects(vw, vh) {
    const cls = hasWebFsClass();
    const out = [];
    for (const el of getPlayerEls()) {
      const r = rectOf(el);
      if (!r) continue;
      if (r.right < 0 || r.left > vw || r.bottom < 0 || r.top > vh) continue;
      const nearlyFull = r.width >= vw * WEBFS_RATIO && r.height >= vh * WEBFS_RATIO;
      if (!cls && !nearlyFull) continue; // 普通播放页：不把播放器当禁区
      out.push(r);
    }
    return out;
  }

  /* ---------------- 打开的图片 / 视频查看器 ---------------- */

  let viewerCache = null;

  function invalidateViewerCache() { viewerCache = null; }

  // B站点开评论大图、动态视频浮层、登录/图片模态框时，会插入一个覆盖视口的层。
  // 我们的浮层 z-index 极高，会盖在查看器画面上；此时整体收起浮层，关闭后自动恢复。
  // 判据用「语义明确的查看器/模态选择器 + 可见 + 覆盖视口中心或足够大」，
  // 避免把普通播放页的内嵌播放器误当成"打开的层"。
  function mediaViewerOpen(vw, vh) {
    const now = Date.now();
    if (viewerCache && now - viewerCache.at < VIEWER_CACHE_TTL) return viewerCache.val;
    let opened = false;
    const cx = vw / 2, cy = vh / 2;
    for (const root of getShadowRoots()) {
      // shadow 缓存里可能残留已卸载组件的 root，其中的节点不能让查看器状态"卡住"
      if (root !== document && root.host && !root.host.isConnected) continue;
      let els;
      try { els = root.querySelectorAll(MEDIA_VIEWER_SEL.join(',')); } catch (e) { continue; }
      for (const el of els) {
        if (!el.isConnected) continue;
        const r = rectOf(el);
        if (!r) continue;
        let cs = null;
        try { cs = window.getComputedStyle(el); } catch (e) { /* 忽略 */ }
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) continue;
        const coversCenter = r.left <= cx && r.right >= cx && r.top <= cy && r.bottom >= cy;
        const big = r.width >= vw * 0.4 && r.height >= vh * 0.4;
        if (!coversCenter && !big) continue;
        opened = true;
        break;
      }
      if (opened) break;
    }
    viewerCache = { at: now, val: opened };
    return opened;
  }

  // 定位参考元素
  function refRects(rec) {
    const a = rec.a;
    const aRect = rectOfAnchored(a);
    if (!aRect) return null;

    if (rec.scene === 'user') {
      // 通用兜底：不深搜卡片结构，直接放到行右侧，保证标记可见且开销最小
      let cont = null;
      try { cont = rec.host && rec.host.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      return { main: aRect, container: (cont && cont.width ? cont : null), mode: 'right' };
    }

    if (rec.scene === 'comment') {
      const lv = rec.level || findLevel(a);
      rec.level = lv;
      let r = null;
      if (lv) { try { r = lv.getBoundingClientRect(); } catch (e) { /* 忽略 */ } }
      if (!r || (!r.width && !r.height)) r = aRect;
      // 容器：整条评论，用来把标记放到右侧空白区
      let cont = null;
      try { cont = rec.host && rec.host.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      return { main: r, container: (cont && cont.width ? cont : null), mode: 'right' };
    }

    if (rec.scene === 'space') {
      // 用户空间页：紧贴昵称右侧，且避开充电/关注等按钮
      let cont = null;
      try { cont = rec.host && rec.host.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      if (!cont || !cont.width) cont = null;
      return {
        main: aRect, name: aRect, container: cont,
        limit: cont ? cont.right : (window.innerWidth - 6),
        avoids: avoidRectsOf(rec),
        mode: 'nameRight',
      };
    }

    if (rec.scene === 'up') {
      const host = rec.host;
      let hostRect = null;
      try { hostRect = host && host.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      const av = rec.avatar || findAvatar(host, a);
      rec.avatar = av;
      let avRect = null;
      try { avRect = av && av.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
      // text：UP 昵称 / 简介所在的文字块，标记必须避开它
      let textRect = null;
      try {
        if (rec.infoEl === undefined) {
          rec.infoEl = deepFindFirst(host && (host.shadowRoot || host), ['.up-info--container', '.up-detail-container', '[class*="up-info"]', '.up-detail', '.info']);
        }
        if (rec.infoEl) textRect = rec.infoEl.getBoundingClientRect();
      } catch (e) { /* 忽略 */ }
      if (!textRect || (!textRect.width && !textRect.height)) textRect = aRect;
      return {
        main: hostRect && (hostRect.width || hostRect.height) ? hostRect : aRect,
        guard: avRect && (avRect.width || avRect.height) ? avRect : aRect,
        text: textRect,
        name: aRect,
        avoids: avoidRectsOf(rec),
        mode: 'up',
      };
    }

    // card：UP 名这一行的右侧（此前放在标题下方，会盖住 UP 名）
    const t = rec.title || findCardTitle(rec.host);
    rec.title = t;
    let ownerRect = null;
    try {
      if (rec.ownerEl === undefined) rec.ownerEl = findCardOwner(rec.host);
      if (rec.ownerEl) ownerRect = rec.ownerEl.getBoundingClientRect();
    } catch (e) { /* 忽略 */ }
    if (!ownerRect || (!ownerRect.width && !ownerRect.height)) ownerRect = aRect;
    let cardRect = null;
    try { cardRect = rec.host && rec.host.getBoundingClientRect(); } catch (e) { /* 忽略 */ }
    const okCard = cardRect && cardRect.width ? cardRect : null;
    return {
      main: aRect,
      name: aRect,
      text: ownerRect,
      container: okCard,
      limit: okCard ? okCard.right - 4 : (window.innerWidth - 6),
      avoids: avoidRectsOf(rec),
      mode: 'cardRight',
    };
  }

  // 纯函数：给定矩形与尺寸，算出浮标左上角坐标
  function computePos(mode, rects, bw, bh, vw) {
    const main = rects.main;
    const guard = rects.guard || main;
    const text = rects.text || guard;
    const name = rects.name || main;
    const avoids = rects.avoids || [];
    const off = offsetSetting();
    let left, top, maxW = 0;

    const free = (x, y) => !collides(x, y, bw, bh, avoids);

    if (mode === 'up') {
      // 候选 A：UP 面板最左内侧的空白处（红框位置）——放得下完整内容才用，绝不压缩
      const availLeft = guard.left - main.left - 8;
      const ay = main.top + (main.height - bh) / 2;
      if (availLeft >= bw + 4 && free(main.left + 2, ay)) {
        left = main.left + 2;
        top = ay;
      } else {
        // 候选 B：昵称右侧（与昵称同一水平线），必须避开充电/关注按钮
        const by = name.top + (name.height - bh) / 2;
        // B1 紧贴昵称；B2 若紧贴处正好是按钮，则退到按钮之后（同一行）
        let afterBtn = name.right;
        for (const b of avoids) {
          if (b.bottom > name.top - 4 && b.top < name.bottom + 4 && b.right > afterBtn) afterBtn = b.right;
        }
        const cands = [name.right + 8, afterBtn + 8];
        let placed = false;
        for (const bx of cands) {
          if (bx + bw <= Math.min(main.right, vw) - 6 && free(bx, by)) {
            left = bx; top = by; placed = true; break;
          }
        }
        if (!placed) {
          // 候选 C：昵称下方（不遮挡头像、昵称与按钮）
          const cy = name.bottom + 4;
          if (free(name.left, cy)) {
            left = name.left;
            top = cy;
          } else {
            // 候选 D：整个 UP 面板下方
            left = main.left;
            top = main.bottom + 4;
          }
        }
      }
    } else if (mode === 'nameRight' || mode === 'cardRight') {
      // 空间页：紧贴昵称右侧，与昵称同高；压到按钮就退到按钮之后；都放不下才退到昵称下方
      const limit = Math.min(rects.limit || main.right, vw) - 6;
      const by = name.top + (name.height - bh) / 2;
      let afterBtn = name.right;
      for (const b of avoids) {
        if (b.bottom > name.top - 4 && b.top < name.bottom + 4 && b.right > afterBtn) afterBtn = b.right;
      }
      let placed = false;
      for (const bx of [name.right + 8, afterBtn + 8]) {
        if (bx + bw <= limit && free(bx, by)) { left = bx; top = by; placed = true; break; }
      }
      if (!placed) {
        const cy = name.bottom + 4;
        left = name.left;
        top = free(left, cy) ? cy : (text.bottom || name.bottom) + 4;
      }
    } else if (mode === 'right') {
      top = main.top + (main.height - bh) / 2;
      const cont = rects.container;
      // 优先右移到整条评论 / 信息区右侧的空白位置，避免压在昵称、等级上
      if (cont && cont.width >= bw + 220) {
        const rightEdge = cont.right - bw - 12;
        left = Math.min(rightEdge, main.right + 520);
        if (left < main.right + 24) left = main.right + 5; // 容器太窄时退回原位
      } else {
        left = main.right + 5;
      }
      if (left + bw > vw - 6) {
        const back = main.left - bw - 5;
        left = back >= 6 ? back : Math.max(6, vw - bw - 6);
      }
    } else { // below
      left = main.left;
      top = main.bottom + 3;
      if (left + bw > vw - 6) left = Math.max(6, vw - bw - 6);
    }
    left = Math.max(4, Math.min(left, Math.max(4, vw - bw - 4)));
    top = Math.max(4, top);
    return {
      left: Math.round(left + off.x),
      top: Math.round(top + off.y),
      maxW: maxW ? Math.round(maxW) : 0,
    };
  }

  function offsetSetting() {
    const s = (store.settings && store.settings.offset) || {};
    return { x: Number(s.x) || 0, y: Number(s.y) || 0 };
  }

  function layout() {
    if (!overlay || !overlay.isConnected) ensureOverlay();
    if (!overlay) return;
    // 真全屏时整个浮层收起：浏览器只允许全屏元素的子树显示，浮层不该盖在视频上
    const paused = !store.settings.enabled || store.settings.stealth || isFullscreenAPI();
    if (paused) { overlay.style.display = 'none'; return; }
    overlay.style.display = '';

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 打开的图片 / 视频查看器是模态层：整体收起浮层，不遮挡画面
    if (mediaViewerOpen(vw, vh)) { overlay.style.display = 'none'; return; }
    // 网页全屏（B站用 CSS 铺满播放器，不走 Fullscreen API）：逐标记避开播放器区域
    const playerAreas = playerRects(vw, vh);

    /* ---- 阶段 1：只读。集中读取几何信息，避免与写入交替触发强制同步布局 ---- */
    const jobs = [];
    targets.forEach((rec) => {
      let box = rec.box;
      if (!box) {
        box = makeBox(rec);
        rec.box = box;
        rec.rev = -1;
        overlay.appendChild(box);
      }
      if (rec.rev !== storeRev) {
        renderBox(rec);
        rec.rev = storeRev;
        rec.bw = 0; rec.bh = 0; // 内容变了，缓存的尺寸失效
      }

      if (!rec.a.isConnected) { jobs.push({ rec: rec, box: box, hide: true }); return; }

      // 快速剔除：先用锚点（或其容器）的矩形判断是否在视口附近
      const aRect = rectOfAnchored(rec.a);
      if (!aRect) { jobs.push({ rec: rec, box: box, hide: true }); return; }
      if (aRect.bottom < -VIEW_MARGIN || aRect.top > vh + VIEW_MARGIN) {
        jobs.push({ rec: rec, box: box, hide: true });
        return;
      }

      const rects = refRects(rec);
      if (!rects) { jobs.push({ rec: rec, box: box, hide: true }); return; }
      const m = rects.main;
      if (m.bottom < -VIEW_MARGIN || m.top > vh + VIEW_MARGIN || (!m.width && !m.height)) {
        jobs.push({ rec: rec, box: box, hide: true });
        return;
      }
      jobs.push({ rec: rec, box: box, rects: rects, hide: false });
    });

    // 尺寸只在内容变化后测一次，之后复用缓存（offsetWidth 会强制同步布局）
    for (const j of jobs) {
      if (j.hide) continue;
      if (!j.rec.bw) {
        j.rec.bw = j.box.offsetWidth || 40;
        j.rec.bh = j.box.offsetHeight || 18;
      }
    }

    /* ---- 阶段 2：只写。批量应用样式 ---- */
    const shown = [];
    // 同坐标去重：多个锚点若算到完全相同的 (left, top)，只显示一个。
    // 典型场景是同一条评论里的头像链接与昵称链接——它们的 container 相同，
    // mode:'right' 会把两者都放到行右侧同一位置，视觉上就是"标记重复显示两遍"。
    const occupied = new Set();
    for (const j of jobs) {
      const rec = j.rec, box = j.box;
      if (j.hide) { box.style.display = 'none'; continue; }
      box.style.display = '';
      const bw = rec.bw || 40, bh = rec.bh || 18;
      const pos = computePos(j.rects.mode, j.rects, bw, bh, vw);
      const key = pos.left + ',' + pos.top;
      // 全屏 / 网页全屏：落在大播放器矩形内的标记一律隐藏，不盖到视频画面上
      if (collides(pos.left, pos.top, bw, bh, playerAreas) || occupied.has(key)) {
        box.style.display = 'none';
        continue;
      }
      occupied.add(key);
      if (pos.maxW) box.style.maxWidth = pos.maxW + 'px';
      else box.style.maxWidth = '';
      box.style.transform = 'translate(' + pos.left + 'px,' + pos.top + 'px)';
      shown.push({ rec: rec, box: box, top: pos.top });
    }

    // 数量保护：超出上限时隐藏视口外的
    if (shown.length > MAX_BOXES) {
      shown.sort((x, y) => x.top - y.top);
      for (let i = 0; i < shown.length - MAX_BOXES; i++) shown[i].box.style.display = 'none';
    }
  }

  /* ====================== 扫描 ====================== */

  let scanTimer = null;
  let scanTimerFast = false;
  let layoutPending = false;
  let lastScanAt = 0;
  const SCAN_MIN_GAP = 1500; // 连续 DOM 变动时两次全量扫描的最小间隔
  // 楼中楼展开是「插骨架 → 请求数据 → 填昵称」的异步过程，单次扫描常常太早。
  // 突发期内做几次短间隔重扫，覆盖渲染窗口；结束后回归 8s 兜底。
  const BURST_WINDOW = 1800;
  const BURST_MAX_SCANS = 6;
  let burstUntil = 0, burstScans = 0;

  function noteBurst() { burstUntil = Date.now() + BURST_WINDOW; burstScans = 0; }

  function scheduleScan() {
    // 楼中楼展开等增量变动：先把新出现的 shadowRoot 补进缓存，再扫描
    let fresh = 0;
    try { fresh = extendShadowRoots(); } catch (e) { /* 忽略 */ }
    if (fresh) noteBurst();

    // 抢占：已有慢速 timer 时，真实新节点可以把它升级成快速扫描，
    // 避免「数据晚到了，但要等 1.4s 节流」表现为不显示。
    if (scanTimer) {
      if (fresh && !scanTimerFast) {
        clearTimeout(scanTimer);
        scanTimer = null;
      } else return;
    }
    const wait = fresh ? 160 : Math.max(400, SCAN_MIN_GAP - (Date.now() - lastScanAt));
    scanTimerFast = !!fresh;
    scanTimer = setTimeout(() => { scanTimer = null; scanTimerFast = false; scan(); }, wait);
  }

  function requestLayout() {
    if (layoutPending) return;
    layoutPending = true;
    const run = () => { layoutPending = false; layout(); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function scan() {
    if (!document.body) return;
    lastScanAt = Date.now();
    if (!store.settings.enabled) { if (overlay) overlay.style.display = 'none'; return; }

    // 清理已失效的锚点
    targets.forEach((rec, a) => {
      if (!a.isConnected) {
        if (rec.box && rec.box.parentNode) rec.box.parentNode.removeChild(rec.box);
        targets.delete(a);
      }
    });

    // 1) 收集候选（不在这里硬截断：楼中楼展开时新节点必须有机会进来看）
    const spacePage = isSpacePage();
    const ownerUid = spacePage ? spaceUid() : '';
    const cands = [];
    const vh = window.innerHeight || 900;
    forEachRoot((root) => {
      let as;
      try { as = root.querySelectorAll(LINK_SEL); } catch (e) { return; }
      for (const a of as) {
        // shadow 缓存里可能残留已卸载组件的 shadowRoot，其中的链接不能复活
        if (!a.isConnected) continue;
        // 顶部动态 / 关注下拉框内不显示标记（可在菜单里关闭此规则）
        if (store.settings.hideDropdown !== false && isInDropdown(a)) continue;
        const uid = uidFromChain(a);
        if (!uid) continue;
        // 空间页里，主人的视频卡片、动态全都同 UID，只在昵称处标一次，避免满屏重复
        if (ownerUid && uid === ownerUid && !isSpaceOwnerEl(a)) continue;
        const rect = rectOfAnchored(a);
        // 完全不可见（自身与近祖先都无尺寸）的节点跳过：多为隐藏的重复节点
        if (!rect) continue;
        // 已在追踪中：跳过 classify 等昂贵计算，但昵称若还是空的必须重试
        // （B站昵称异步渲染，首次扫描常拿不到文字）
        const known = targets.get(a);
        if (known) {
          let nick = known.nick;
          if (!nick) {
            nick = nickOf(a);
            if (nick) { known.nick = nick; known.rev = -1; } // 触发 chip 重绘
          }
          cands.push({
            a: a, uid: known.uid, nick: nick, scene: known.scene, host: known.host,
            rect: rect, isAvatar: known.isAvatar || false, cached: true,
            near: rect.top > -VIEW_MARGIN && rect.top < vh + VIEW_MARGIN,
          });
          continue;
        }
        const c = classifyLoose(a);
        const nick = nickOf(a);
        cands.push({
          a: a, uid: uid, nick: nick, scene: c.scene, host: c.host, rect: rect,
          isAvatar: isAvatarLink(a), cached: false,
          near: rect.top > -VIEW_MARGIN && rect.top < vh + VIEW_MARGIN,
        });
      }
    });

    // 1b) 空间页：给页面主人补一个锚点（昵称本身通常不是链接）
    if (ownerUid) {
      const owner = findSpaceOwner();
      if (owner && !cands.some((c) => c.uid === ownerUid && c.a === owner.el)) {
        cands.push({
          a: owner.el, uid: ownerUid, nick: owner.nick, scene: 'space',
          host: owner.el.parentElement || owner.el, rect: owner.rect, isAvatar: false,
        });
      }
    }

    // 2) 昵称回填：头像链接没有文字，用同 UID 的昵称链接补齐
    const nickMap = new Map();
    // 2a) 先放入历史映射 + 已保存过标记的用户昵称（最可靠的兜底）
    uidNickMap.forEach((v, k) => nickMap.set(k, v));
    Object.keys(store.users || {}).forEach((uid) => {
      const n = store.users[uid] && store.users[uid].nickname;
      if (n && (!nickMap.has(uid) || n.length > nickMap.get(uid).length)) nickMap.set(uid, n);
    });
    for (const c of cands) {
      if (!c.nick) continue;
      const cur = nickMap.get(c.uid);
      if (!cur || c.nick.length > cur.length) nickMap.set(c.uid, c.nick);
    }
    const fillNick = (list) => {
      for (const c of list) if (!c.nick && nickMap.has(c.uid)) c.nick = nickMap.get(c.uid);
    };
    fillNick(cands);
    for (const c of cands) if (c.nick) uidNickMap.set(c.uid, c.nick);

    // 3) 同一 UID 按空间去重：一处只留一个锚点
    const byUid = new Map();
    for (const c of cands) {
      if (!byUid.has(c.uid)) byUid.set(c.uid, []);
      byUid.get(c.uid).push(c);
    }
    const kept = [];
    byUid.forEach((list) => { kept.push.apply(kept, dedupeAnchors(list)); });
    // 去重后补一次：保留下来的可能是头像链接，昵称需要回填
    fillNick(kept);

    // 3b) 数量上限：视口内 + 刚展开的新节点优先，避免长列表把楼中楼挤出去
    if (kept.length > MAX_TARGETS) {
      kept.sort((x, y) => {
        const xn = x.near ? 1 : 0, yn = y.near ? 1 : 0;
        if (xn !== yn) return yn - xn;
        const xc = x.cached ? 1 : 0, yc = y.cached ? 1 : 0;
        if (xc !== yc) return xc - yc; // 新节点优先
        return (x.rect ? x.rect.top : 0) - (y.rect ? y.rect.top : 0);
      });
      kept.length = MAX_TARGETS;
    }

    // 4) 写入 targets
    const seen = new Set();
    for (const c of kept) {
      seen.add(c.a);
      const old = targets.get(c.a);
      if (old) {
        // 已存在：只更新可能变化的信息，保留 box
        old.uid = c.uid; old.nick = c.nick; old.scene = c.scene; old.host = c.host;
        old.isAvatar = c.isAvatar;
        continue;
      }
      targets.set(c.a, { a: c.a, uid: c.uid, nick: c.nick, scene: c.scene, host: c.host, isAvatar: c.isAvatar, box: null, rev: -1 });
    }

    const missing = [];
    targets.forEach((rec, a) => { if (!seen.has(a)) missing.push(a); });
    missing.forEach((a) => {
      const rec = targets.get(a);
      if (rec && rec.box && rec.box.parentNode) rec.box.parentNode.removeChild(rec.box);
      targets.delete(a);
    });

    layout();

    // 突发期内追加几次短间隔重扫：楼中楼数据常在插骨架之后几十~几百 ms 才回来，
    // 单次扫描太早会取不到昵称元素或拿到零尺寸矩形。仅在 DOM 变动窗口内触发，
    // 有次数上限，不干扰稳态性能。
    if (Date.now() < burstUntil && burstScans < BURST_MAX_SCANS) {
      burstScans++;
      setTimeout(() => {
        if (scanTimer) return;   // 已有排在前面的扫描，交给它
        try { scan(); } catch (e) { /* 忽略 */ }
      }, 260);
    }
  }

  /* ====================== 标记面板 ====================== */

  let panel = null;
  let lastPanelPos = null;
  let lastMgrPos = null;

  function closePanel() {
    if (panel) { panel.remove(); panel = null; }
  }

  function openPanel(rec) {
    closePanel();
    const uid = rec.uid;
    const nick = rec.nick || (store.users[uid] && store.users[uid].nickname) || '';
    const ctx = buildCtx(rec);
    const u = store.users[uid];

    const tagBox = h('div', { class: 'rt-tags' });
    const itemBox = h('div', { class: 'rt-items' });
    const drop = h('div', { class: 'rt-drop' });
    const input = h('input', {
      class: 'rt-input',
      type: 'text',
      placeholder: '输入标记，多个用逗号分隔，可下拉复用',
      autocomplete: 'off',
    });

    const refreshTags = () => {
      const cur = store.users[uid];
      while (tagBox.firstChild) tagBox.removeChild(tagBox.firstChild);
      if (!cur || !cur.tags.length) {
        tagBox.appendChild(h('div', { class: 'rt-empty', text: '暂无标记' }));
      } else {
        cur.tags.forEach((t) => {
          tagBox.appendChild(h('span', { class: 'rt-tag' }, [
            h('span', { class: 'rt-tag-t', text: t }),
            h('span', {
              class: 'rt-tag-x',
              title: '删除该标记',
              onclick: () => { removeTag(uid, t); refreshTags(); renderItems(); },
            }, ['×']),
          ]));
        });
      }
    };

    const renderItems = () => {
      const cur = store.users[uid];
      while (itemBox.firstChild) itemBox.removeChild(itemBox.firstChild);
      if (!cur || !cur.items.length) {
        itemBox.appendChild(h('div', { class: 'rt-empty', text: '暂无留痕记录' }));
        return;
      }
      cur.items.slice(0, 20).forEach((it) => {
        const isVideo = it.type === 'video';
        const lines = [];
        if (isVideo) {
          lines.push(h('div', { class: 'rt-item-line rt-item-line--t' }, [
            h('span', { class: 'rt-badge rt-badge--video', text: '视频' }),
            h('span', { text: (it.title || '(无标题)').slice(0, 60) }),
          ]));
          const meta = [];
          if (it.bv) meta.push(h('a', { class: 'rt-link', href: 'https://www.bilibili.com/video/' + it.bv, target: '_blank', rel: 'noreferrer', text: it.bv }));
          if (it.videoTime) meta.push(h('span', { text: it.videoTime }));
          meta.push(h('span', { class: 'rt-dim', text: fmtTime(it.at) }));
          lines.push(h('div', { class: 'rt-item-line rt-item-meta' }, interleave(meta)));
        } else {
          lines.push(h('div', { class: 'rt-item-line rt-item-line--t' }, [
            h('span', { class: 'rt-badge rt-badge--cmt', text: it.type === 'comment' ? '评论' : it.type === 'space' ? '空间' : '手动' }),
            h('span', { text: (sanitizeContent(it.content) || '(无内容)').slice(0, 90) }),
          ]));
          lines.push(h('div', { class: 'rt-item-meta' }, [
            it.bv ? h('a', { class: 'rt-link', href: 'https://www.bilibili.com/video/' + it.bv, target: '_blank', rel: 'noreferrer', text: it.bv }) : null,
            h('span', { class: 'rt-dim', text: fmtTime(it.at) }),
          ]));
        }
        const tags = (it.tags || []).map((t) => h('span', { class: 'rt-mini-tag', text: t }));
        itemBox.appendChild(h('div', { class: 'rt-item' }, [
          h('div', { class: 'rt-item-main' }, lines.concat([tags.length ? h('div', { class: 'rt-item-tags' }, tags) : null])),
          h('span', {
            class: 'rt-item-x',
            title: '删除这条留痕',
            onclick: () => { removeItem(uid, it.id); renderItems(); refreshTags(); },
          }, ['×']),
        ]));
      });
    };

    const ctxBox = h('div', { class: 'rt-ctx' });
    if (ctx.type === 'space') {
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '类型：' }), h('span', { text: '用户空间' })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '昵称：' }), h('span', { class: 'rt-v', text: (ctx.title || '(未识别)').slice(0, 60) })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '页面：' }), h('a', { class: 'rt-link', href: location.href, target: '_blank', rel: 'noreferrer', text: 'space.bilibili.com/' + uid })]));
    } else if (ctx.type === 'comment') {
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '类型：' }), h('span', { text: '评论' })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row rt-ctx-cmt' }, [h('span', { class: 'rt-k', text: '内容：' }), h('span', { class: 'rt-v', text: (ctx.content || '(未识别)').slice(0, 160) })]));
      if (ctx.bv) ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '所在视频：' }), h('a', { class: 'rt-link', href: 'https://www.bilibili.com/video/' + ctx.bv, target: '_blank', rel: 'noreferrer', text: ctx.bv })]));
    } else {
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '类型：' }), h('span', { text: rec.scene === 'up' ? '视频（UP主）' : '视频' })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '标题：' }), h('span', { class: 'rt-v', text: (ctx.title || '(未识别)').slice(0, 80) })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: 'BV号：' }), ctx.bv ? h('a', { class: 'rt-link', href: 'https://www.bilibili.com/video/' + ctx.bv, target: '_blank', rel: 'noreferrer', text: ctx.bv }) : h('span', { class: 'rt-dim', text: '(未识别)' })]));
      ctxBox.appendChild(h('div', { class: 'rt-ctx-row' }, [h('span', { class: 'rt-k', text: '时间：' }), h('span', { text: ctx.videoTime || fmtTime(Date.now()) })]));
    }

    const doAdd = () => {
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      const n = addMark(uid, nick, ctx, v);
      if (n > 0) {
        input.value = '';
        refreshTags();
        renderItems();
        hideDrop();
        toast('已添加 ' + n + ' 个标记');
      }
    };

    input.addEventListener('focus', renderDrop);
    input.addEventListener('input', renderDrop);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doAdd(); }
      if (e.key === 'Escape') closePanel();
    });
    input.addEventListener('blur', () => setTimeout(hideDrop, 200));

    function hideDrop() { drop.style.display = 'none'; }

    function renderDrop() {
      const kw = input.value.trim().toLowerCase();
      // 按常用度排序（tagStats 已按用户数/次数降序），再按关键词过滤取前 30
      const stats = tagStats();
      const list = stats.filter((s) => !kw || s.name.toLowerCase().indexOf(kw) >= 0).slice(0, 30);
      while (drop.firstChild) drop.removeChild(drop.firstChild);
      if (!list.length) { hideDrop(); return; }
      list.forEach((s) => {
        drop.appendChild(h('div', {
          class: 'rt-drop-item',
          onmousedown: (ev) => {
            ev.preventDefault();
            const cur = input.value.trim();
            const parts = cur ? cur.split(/[,，;；|]+/).map((s2) => s2.trim()).filter(Boolean) : [];
            if (parts.indexOf(s.name) === -1) parts.push(s.name);
            input.value = parts.join('，');
            renderDrop();
          },
        }, [
          h('span', { class: 'rt-drop-name', text: s.name }),
          h('span', { class: 'rt-drop-count', text: s.users ? s.users + ' 人' : '未使用' }),
        ]));
      });
      drop.style.display = 'block';
    }

    const panelHd = h('div', { class: 'rt-panel-hd' }, [
      h('span', { class: 'rt-panel-title', text: '标记用户' }),
      h('span', { class: 'rt-dim rt-panel-tip', text: '拖动此处移动' }),
      h('span', { class: 'rt-x', title: '关闭', onclick: closePanel, text: '×' }),
    ]);

    panel = h('div', { class: 'rt-panel' }, [
      panelHd,
      h('div', { class: 'rt-panel-bd' }, [
        h('div', { class: 'rt-user' }, [
          h('div', { class: 'rt-nick', text: nick || '(未知昵称)' }),
          h('div', { class: 'rt-uid' }, [
            h('span', { text: 'UID ' + uid }),
            h('a', { class: 'rt-link', href: 'https://space.bilibili.com/' + uid, target: '_blank', rel: 'noreferrer', text: '空间' }),
            u ? h('span', { class: 'rt-dim', text: '· 已记录 ' + (u.items || []).length + ' 条' }) : null,
          ]),
        ]),
        ctxBox,
        h('div', { class: 'rt-sec-title', text: '该用户的标记' }),
        tagBox,
        h('div', { class: 'rt-input-row' }, [
          h('div', { class: 'rt-input-wrap' }, [input, drop]),
          h('button', { class: 'rt-btn rt-btn--primary', onclick: doAdd, text: '添加' }),
        ]),
        h('div', { class: 'rt-sec-title', text: '留痕记录' }),
        itemBox,
        h('div', { class: 'rt-actions' }, [
          h('button', {
            class: 'rt-btn',
            text: '复制信息',
            onclick: () => {
              const cur = store.users[uid] || { tags: [], items: [] };
              const txt = ['昵称：' + (cur.nickname || nick), 'UID：' + uid, '标记：' + (cur.tags || []).join('、')]
                .concat((cur.items || []).slice(0, 5).map((it) => (it.type === 'video' ? '[视频] ' : it.type === 'comment' ? '[评论] ' : '[空间] ') + ((it.tags || []).join('、')) + ' | ' + (it.title || sanitizeContent(it.content) || '') + (it.bv ? ' | ' + it.bv : '')))
                .join('\n');
              copyText(txt);
            },
          }),
          h('button', { class: 'rt-btn rt-btn--danger', text: '删除该用户', onclick: () => { removeUser(uid); closePanel(); toast('已删除该用户'); } }),
        ]),
      ]),
    ]);

    document.documentElement.appendChild(panel);
    placePanel(panel, rec);
    makeDraggable(panel, panelHd);
    refreshTags();
    renderItems();
    setTimeout(() => { try { input.focus(); } catch (e) { /* 忽略 */ } }, 30);
  }

  // 面板拖拽：按住标题栏拖动，松手结束；始终限制在视口内
  function makeDraggable(el, handle) {
    if (!el || !handle) return;
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0, moved = false;

    const onDown = (ev) => {
      if (ev.target && ev.target.classList && ev.target.classList.contains('rt-x')) return;
      if (ev.button != null && ev.button !== 0) return;
      const r = el.getBoundingClientRect();
      dragging = true; moved = false;
      sx = ev.clientX; sy = ev.clientY;
      ox = ev.clientX - r.left; oy = ev.clientY - r.top;
      el.classList.add('rt-dragging');
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('mouseup', onUp, true);
      ev.preventDefault();
      ev.stopPropagation();
    };
    const onMove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      setPanelPos(el, ev.clientX - ox, ev.clientY - oy);
      ev.preventDefault();
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('rt-dragging');
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      if (moved) {
        const r = el.getBoundingClientRect();
        const pos = { left: Math.round(r.left), top: Math.round(r.top) };
        el.__rtDragged = pos;
        if (el.classList.contains('rt-panel--mgr')) lastMgrPos = pos;
        else lastPanelPos = pos;
      }
    };
    // 结束后的一次点击不应触发面板里的按钮
    handle.addEventListener('click', (ev) => { if (moved) { ev.stopPropagation(); moved = false; } }, true);

    handle.addEventListener('mousedown', onDown);
    el.__rtDrag = true;
  }

  function setPanelPos(el, left, top) {
    const w = el.offsetWidth || 360;
    const h = el.offsetHeight || 400;
    const maxL = Math.max(4, window.innerWidth - w - 4);
    const maxT = Math.max(4, window.innerHeight - Math.min(h, window.innerHeight) - 4);
    el.style.left = Math.max(4, Math.min(left, maxL)) + 'px';
    el.style.top = Math.max(4, Math.min(top, maxT)) + 'px';
  }

  function placePanel(p, rec) {
    p.style.visibility = 'hidden';
    const w = p.offsetWidth || 360;
    const hh = p.offsetHeight || 400;
    // 本次会话里拖过面板就沿用上次的位置，避免重新打开又跳回原处
    const last = p.__rtDragged || (p.classList.contains('rt-panel--mgr') ? lastMgrPos : lastPanelPos);
    if (last) {
      setPanelPos(p, last.left, last.top);
      p.style.visibility = '';
      return;
    }
    let left = 12, top = 12;
    try {
      const r = rec.a.getBoundingClientRect();
      left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 12));
      top = r.bottom + 6;
      if (top + hh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - hh - 12);
    } catch (e) { /* 忽略 */ }
    setPanelPos(p, left, top);
    p.style.visibility = '';
  }

  function interleave(arr) {
    const out = [];
    arr.filter(Boolean).forEach((x, i) => { if (i) out.push(h('span', { class: 'rt-sep', text: '·' })); out.push(x); });
    return out;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function copyText(txt) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt); toast('已复制'); return; }
    } catch (e) { /* 忽略 */ }
    try {
      const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:-9999px' });
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('已复制');
    } catch (e) { toast('复制失败'); }
  }

  /* ====================== 管理面板 ====================== */

  let mgr = null;

  function openManager() {
    if (mgr) { mgr.remove(); mgr = null; }
    const listBox = h('div', { class: 'rt-mgr-list' });
    const tagBox = h('div', { class: 'rt-tagadmin' });
    const search = h('input', { class: 'rt-input', type: 'text', placeholder: '搜索昵称 / UID / 标记' });
    const tagSearch = h('input', { class: 'rt-input', type: 'text', placeholder: '搜索标签' });
    let tab = 'users';
    let sortMode = 'freq';   // freq = 常用优先；name = 按名称
    let editing = null;      // { name, mode: 'rename' | 'merge' }

    const rankMap = () => {
      const m = new Map();
      tagStats().forEach((s, i) => m.set(s.name, i));
      return m;
    };

    const renderList = () => {
      const kw = search.value.trim().toLowerCase();
      const rank = rankMap();
      const arr = Object.keys(store.users).map((k) => store.users[k]);
      arr.sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
      const filtered = arr.filter((u) => {
        if (!kw) return true;
        return (u.nickname || '').toLowerCase().indexOf(kw) >= 0 ||
          String(u.uid).indexOf(kw) >= 0 ||
          (u.tags || []).join('、').toLowerCase().indexOf(kw) >= 0;
      });
      while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
      listBox.appendChild(h('div', { class: 'rt-dim', text: '共 ' + arr.length + ' 位用户 / 命中 ' + filtered.length + ' 位' }));
      filtered.slice(0, 200).forEach((u) => {
        const delUser = h('span', { class: 'rt-mgr-x', title: '删除该用户', text: '删除' });
        delUser.addEventListener('click', () => { removeUser(u.uid); renderList(); });
        const head = h('div', { class: 'rt-mgr-hd' }, [
          h('a', { class: 'rt-link rt-nick', href: 'https://space.bilibili.com/' + u.uid, target: '_blank', rel: 'noreferrer', text: u.nickname || '(未知)' }),
          h('span', { class: 'rt-dim', text: 'UID ' + u.uid }),
          h('span', { class: 'rt-dim', text: '留痕 ' + (u.items || []).length + ' 条' }),
          delUser,
        ]);

        // 用户身上的标签也按常用度排序，与下拉候选一致
        const tags = (u.tags || []).slice().sort((a, b) => (rank.get(a) == null ? 1e9 : rank.get(a)) - (rank.get(b) == null ? 1e9 : rank.get(b)));
        const tagNodes = tags.map((t) => {
          const x = h('span', { class: 'rt-tag-x', title: '删除标记', text: '×' });
          x.addEventListener('click', () => { removeTag(u.uid, t); renderList(); });
          return h('span', { class: 'rt-tag' }, [h('span', { class: 'rt-tag-t', text: t }), x]);
        });

        const addTag = h('span', { class: 'rt-mini-tag rt-mini-tag--add', title: '添加标记', text: '＋' });
        addTag.addEventListener('click', () => {
          const v = window.prompt('为该用户添加标记（多个用逗号分隔）', '');
          if (v && v.trim()) {
            addMark(u.uid, u.nickname, { type: 'manual', bv: '', title: '', videoTime: '', content: '', url: location.href }, v.trim());
            renderList();
          }
        });
        tagNodes.push(addTag);

        listBox.appendChild(h('div', { class: 'rt-mgr-item' }, [
          head,
          h('div', { class: 'rt-mgr-tags' }, tagNodes),
        ]));
      });
    };

    const renderTags = () => {
      const kw = tagSearch.value.trim().toLowerCase();
      let stats = tagStats();
      if (sortMode === 'name') stats = stats.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      const all = stats;
      const filtered = all.filter((s) => !kw || s.name.toLowerCase().indexOf(kw) >= 0);
      while (tagBox.firstChild) tagBox.removeChild(tagBox.firstChild);
      const totalUses = all.reduce((n, s) => n + s.uses, 0);
      tagBox.appendChild(h('div', {
        class: 'rt-dim',
        text: '共 ' + all.length + ' 个标签 / ' + Object.keys(store.users).length + ' 位用户 / 累计 ' + totalUses + ' 次使用' +
          (sortMode === 'freq' ? '　·　常用优先' : '　·　按名称'),
      }));
      if (!filtered.length) { tagBox.appendChild(h('div', { class: 'rt-empty', text: '没有标签' })); return; }

      filtered.forEach((s) => {
        const row = h('div', { class: 'rt-tagrow' });

        if (editing && editing.name === s.name) {
          const mode = editing.mode;
          const inp = h('input', { class: 'rt-input rt-edit', type: 'text', placeholder: mode === 'merge' ? '可直接输入新名称' : '新名称' });
          inp.value = mode === 'rename' ? s.name : '';
          let sel = null;
          if (mode === 'merge') {
            sel = h('select', { class: 'rt-select' });
            sel.appendChild(h('option', { value: '', text: '选择要合并到的标签…' }));
            all.filter((x) => x.name !== s.name).forEach((x) => {
              sel.appendChild(h('option', { value: x.name, text: x.name + '（' + x.users + ' 人）' }));
            });
            sel.appendChild(h('option', { value: '__new__', text: '＋ 用新名称（右侧输入）' }));
          }
          const cancel = h('button', { class: 'rt-btn', text: '取消', onclick: () => { editing = null; renderTags(); } });
          const ok = h('button', { class: 'rt-btn rt-btn--primary', text: '确定' });
          ok.addEventListener('click', () => {
            let to;
            if (mode === 'rename') to = inp.value.trim();
            else if (sel.value === '__new__' || !sel.value) to = inp.value.trim();
            else to = sel.value;
            if (!to) { toast('请输入或选择目标标签'); return; }
            if (to === s.name) { editing = null; renderTags(); return; }
            const n = renameTag(s.name, to);
            editing = null;
            renderTags();
            renderList();
            toast('「' + s.name + '」→「' + to + '」，已更新 ' + n + ' 处');
          });
          row.appendChild(h('span', { class: 'rt-tag' }, [h('span', { class: 'rt-tag-t', text: s.name })]));
          if (sel) row.appendChild(sel);
          row.appendChild(inp);
          row.appendChild(ok);
          row.appendChild(cancel);
          tagBox.appendChild(row);
          if (mode === 'rename') setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) { /* 忽略 */ } }, 20);
          return;
        }

        row.appendChild(h('span', { class: 'rt-tag' }, [h('span', { class: 'rt-tag-t', text: s.name })]));
        row.appendChild(h('span', { class: 'rt-tagcount', text: s.users + ' 人 · ' + s.uses + ' 次' }));
        const editBtn = h('button', { class: 'rt-btn rt-btn--sm', text: '改名' });
        editBtn.addEventListener('click', () => { editing = { name: s.name, mode: 'rename' }; renderTags(); });
        const mergeBtn = h('button', { class: 'rt-btn rt-btn--sm', text: '合并' });
        mergeBtn.addEventListener('click', () => { editing = { name: s.name, mode: 'merge' }; renderTags(); });
        const delBtn = h('button', { class: 'rt-btn rt-btn--sm rt-btn--danger', text: '删除' });
        delBtn.addEventListener('click', () => {
          if (!window.confirm('从所有用户与留痕中彻底移除标签「' + s.name + '」？留痕本身不会删除。')) return;
          const n = deleteTagGlobally(s.name);
          renderTags();
          renderList();
          toast('已删除标签「' + s.name + '」，影响 ' + n + ' 位用户');
        });
        row.appendChild(editBtn);
        row.appendChild(mergeBtn);
        row.appendChild(delBtn);
        tagBox.appendChild(row);
      });
    };

    const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const fr = new FileReader();
      fr.onload = () => { importJSON(String(fr.result), () => { renderList(); renderTags(); }); };
      fr.readAsText(f);
      fileInput.value = '';
    });

    const tabUsers = h('button', { class: 'rt-tab rt-tab--on', text: '用户列表' });
    const tabTags = h('button', { class: 'rt-tab', text: '标签管理' });
    const userView = h('div', {}, [
      h('div', { class: 'rt-input-row' }, [search]),
      h('div', { class: 'rt-dim', text: '显示/隐藏：切换页面上标记的显示（隐藏时照常记录）。下拉框内不显示标记：排除顶部「动态」「关注」等 hover 面板里的用户。页面渲染：完全停止浮层，用于排查页面异常。' }),
      listBox,
    ]);
    const sortBtn = h('button', { class: 'rt-btn', text: '排序：常用优先' });
    sortBtn.addEventListener('click', () => {
      sortMode = sortMode === 'freq' ? 'name' : 'freq';
      sortBtn.textContent = sortMode === 'freq' ? '排序：常用优先' : '排序：按名称';
      renderTags();
    });
    const tagView = h('div', { style: 'display:none' }, [
      h('div', { class: 'rt-input-row' }, [tagSearch, sortBtn]),
      h('div', { class: 'rt-dim', text: '改名 = 全局重命名；合并 = 把左侧标签并入目标标签（自动去重，含历史留痕）。标签按使用人数优先排序，下拉候选同样常用优先。' }),
      tagBox,
    ]);
    const setTab = (t) => {
      tab = t;
      tabUsers.className = 'rt-tab' + (t === 'users' ? ' rt-tab--on' : '');
      tabTags.className = 'rt-tab' + (t === 'tags' ? ' rt-tab--on' : '');
      userView.style.display = t === 'users' ? '' : 'none';
      tagView.style.display = t === 'tags' ? '' : 'none';
      if (t === 'tags') renderTags(); else renderList();
    };
    tabUsers.addEventListener('click', () => setTab('users'));
    tabTags.addEventListener('click', () => setTab('tags'));

    const mgrHd = h('div', { class: 'rt-panel-hd' }, [
      h('span', { class: 'rt-panel-title', text: '标记管理' }),
      h('span', { class: 'rt-dim rt-panel-tip', text: '拖动此处移动' }),
      h('span', { class: 'rt-x', title: '关闭', onclick: () => { mgr.remove(); mgr = null; }, text: '×' }),
    ]);

    mgr = h('div', { class: 'rt-panel rt-panel--mgr' }, [
      mgrHd,
      h('div', { class: 'rt-panel-bd' }, [
        h('div', { class: 'rt-tabs' }, [tabUsers, tabTags]),
        userView,
        tagView,
        h('div', { class: 'rt-actions' }, [
          h('button', { class: 'rt-btn', text: '导出 JSON', onclick: exportJSON }),
          h('button', { class: 'rt-btn', text: '导入 JSON', onclick: () => fileInput.click() }),
          h('button', { class: 'rt-btn', id: 'rt-btn-stealth', text: visibilityLabel(), onclick: (ev) => { toggleStealth(); ev.target.textContent = visibilityLabel(); } }),
          h('button', { class: 'rt-btn', id: 'rt-btn-enable', text: store.settings.enabled ? '页面渲染：开' : '页面渲染：关', onclick: (ev) => { toggleEnabled(); ev.target.textContent = store.settings.enabled ? '页面渲染：开' : '页面渲染：关'; } }),
          h('button', { class: 'rt-btn', id: 'rt-btn-dim', text: store.settings.dim ? '标记显示：半透明' : '标记显示：常显', onclick: (ev) => { toggleDim(); ev.target.textContent = store.settings.dim ? '标记显示：半透明' : '标记显示：常显'; } }),
          h('button', { class: 'rt-btn', id: 'rt-btn-dropdown', text: dropdownLabel(), onclick: (ev) => { toggleDropdown(); ev.target.textContent = dropdownLabel(); } }),
          h('button', { class: 'rt-btn', text: '位置微调', onclick: askOffset }),
          h('button', { class: 'rt-btn', text: '重置偏移', onclick: resetOffset }),
          h('button', { class: 'rt-btn', text: '清理样式残留', onclick: purgeCSS }),
          h('button', {
            class: 'rt-btn rt-btn--danger',
            text: '清空全部',
            onclick: () => {
              if (window.confirm('确定清空全部标记数据？建议先导出备份。')) {
                store = blankStore();
                saveStore();
                renderList();
                renderTags();
                toast('已清空');
              }
            },
          }),
        ]),
        fileInput,
      ]),
    ]);

    search.addEventListener('input', renderList);
    tagSearch.addEventListener('input', renderTags);
    document.documentElement.appendChild(mgr);
    const w = 560, hh = Math.min(600, window.innerHeight - 80);
    mgr.style.left = Math.max(8, (window.innerWidth - w) / 2) + 'px';
    mgr.style.top = Math.max(8, (window.innerHeight - hh) / 2) + 'px';
    mgr.style.maxHeight = hh + 'px';
    makeDraggable(mgr, mgrHd);
    setTab(tab);
  }

  function importJSON(text, done) {
    try {
      const o = JSON.parse(text);
      const incoming = (o && o.users) || o;
      let n = 0;
      Object.keys(incoming).forEach((uid) => {
        const src = incoming[uid];
        if (!src || !uid) return;
        const dst = store.users[uid] || { uid: uid, nickname: src.nickname || '', tags: [], items: [], createdAt: Date.now() };
        dst.nickname = src.nickname || dst.nickname;
        dst.tags = unionArr(dst.tags || [], src.tags || []);
        dst.items = (src.items || []).concat(dst.items || []).slice(0, MAX_ITEMS_PER_USER);
        dst.updatedAt = Date.now();
        store.users[uid] = dst;
        n++;
      });
      store.tagLib = unionArr(store.tagLib || [], (o && o.tagLib) || []);
      saveStore();
      if (done) done();
      toast('已导入 ' + n + ' 位用户');
    } catch (e) {
      toast('导入失败：文件不是合法 JSON');
    }
  }

  // 清理历史留痕里的 CSS 垃圾（旧版本曾把 B站组件的样式表当成评论正文存下来）
  function purgeCSS() {
    let n = 0;
    Object.keys(store.users).forEach((uid) => {
      const u = store.users[uid];
      if (!u || !u.items) return;
      u.items.forEach((it) => {
        if (!it.content) return;
        const cleaned = sanitizeContent(it.content);
        if (cleaned !== it.content) { it.content = cleaned; n++; }
      });
    });
    if (!n) { toast('没有需要清理的记录'); return; }
    saveStore();
    toast('已清理 ' + n + ' 条历史记录中的样式代码');
  }

  function unionArr(a, b) {
    const out = a.slice();
    b.forEach((x) => { if (x && out.indexOf(x) === -1) out.push(x); });
    return out;
  }

  function exportJSON() {
    try {
      const raw = JSON.stringify(store, null, 2);
      const blob = new Blob([raw], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: 'replicant-tag-' + new Date().toISOString().slice(0, 10) + '.json' });
      document.documentElement.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('已导出 JSON');
    } catch (e) { toast('导出失败'); }
  }

  /* ====================== 隐身 / 暂停 ====================== */

  function applyStealth() {
    if (overlay) {
      overlay.style.display = (!store.settings.enabled || store.settings.stealth || isFullscreenAPI()) ? 'none' : '';
      overlay.classList.toggle('rt-dim', !!store.settings.dim);
    }
  }

  function toggleDim() {
    store.settings.dim = !store.settings.dim;
    saveStore();
    applyStealth();
    refreshDimMenu();
    toast(store.settings.dim ? '标记改为半透明（悬停清晰）' : '标记改为常显');
  }

  // 位置微调：整体偏移，用于适配特殊布局
  function askOffset() {
    const off = offsetSetting();
    const cur = off.x + ',' + off.y;
    const v = window.prompt('设置标记整体偏移（格式：水平,垂直，单位 px，可为负数）\n例如 40,0 表示整体右移 40px', cur);
    if (v == null) return;
    const m = String(v).match(/(-?\d+)\s*[,，]\s*(-?\d+)/);
    if (!m) { toast('格式不正确，示例：40,0'); return; }
    store.settings.offset = { x: Math.max(-400, Math.min(400, +m[1])), y: Math.max(-400, Math.min(400, +m[2])) };
    saveStore();
    requestLayout();
    toast('偏移已设为 ' + store.settings.offset.x + ',' + store.settings.offset.y);
  }

  function resetOffset() {
    store.settings.offset = { x: 0, y: 0 };
    saveStore();
    requestLayout();
    toast('偏移已重置');
  }

  function toggleStealth() {
    store.settings.stealth = !store.settings.stealth;
    saveStore();
    applyStealth();
    refreshVisibilityMenu();
    toast(store.settings.stealth ? '已隐藏页面上的标记（照常记录）' : '已显示页面上的标记');
  }

  function toggleEnabled() {
    store.settings.enabled = !store.settings.enabled;
    saveStore();
    applyStealth();
    refreshVisibilityMenu();
    refreshRenderMenu();
    if (store.settings.enabled) scan();
    toast(store.settings.enabled ? '页面渲染：已开启' : '页面渲染：已关闭（数据仍可管理）');
  }

  /* ====================== 样式 ====================== */

  function injectStyle() {
    const css = [
      '#rt-overlay{position:fixed;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483000;pointer-events:none}',
      '.rt-box{position:absolute;left:0;top:0;display:inline-flex;align-items:center;gap:4px;pointer-events:auto;opacity:1;transition:opacity .15s;white-space:nowrap;overflow:hidden;font-family:inherit!important;line-height:1.2}',
      '.rt-box:hover{opacity:1;filter:brightness(1.08)}',
      '#rt-overlay.rt-dim .rt-box{opacity:.55}',
      '#rt-overlay.rt-dim .rt-box:hover{opacity:1}',
      '.rt-chip{display:inline-flex;align-items:center;min-width:0;max-width:120px;height:18px;padding:0 7px;border-radius:9px;background:#fb7299;color:#fff!important;font-size:12px;font-weight:500;line-height:18px;overflow:hidden;text-overflow:ellipsis;cursor:pointer;user-select:none;box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,.45)}',
      '.rt-chip:hover{filter:brightness(1.1)}',
      '.rt-chip--more{background:#8a8a8a}',
      '.rt-mini{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:9px;background:#fb7299;color:#fff!important;font-size:12px;font-weight:500;line-height:18px;cursor:pointer;user-select:none;box-shadow:0 1px 5px rgba(0,0,0,.45)}',
      '.rt-mini--add{background:#fff;color:#fb7299!important;border:1px solid #fb7299;box-shadow:0 1px 5px rgba(0,0,0,.45)}',
      '.rt-panel{position:fixed;z-index:2147483100;width:360px;max-height:72vh;overflow:auto;background:#fff;color:#222;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.28);font-size:13px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.5}',
      '.rt-panel--mgr{width:560px}',
      '.rt-panel-hd{position:sticky;top:0;display:flex;align-items:center;gap:8px;padding:10px 12px;background:#fb7299;color:#fff;font-weight:600;border-radius:10px 10px 0 0;cursor:move;user-select:none;-webkit-user-select:none}',
      '.rt-panel-title{flex:none}',
      '.rt-panel-tip{flex:1;color:#ffe3ec!important;font-size:11px;font-weight:400;opacity:.9}',
      '.rt-panel.rt-dragging{box-shadow:0 14px 40px rgba(0,0,0,.4)}',
      '.rt-x{cursor:pointer;font-size:18px;line-height:1;padding:0 4px}',
      '.rt-panel-bd{padding:10px 12px 14px}',
      '.rt-user{margin-bottom:8px}',
      '.rt-nick{font-weight:600;font-size:14px;word-break:break-all}',
      '.rt-uid{display:flex;gap:8px;align-items:center;color:#666;font-size:12px;margin-top:2px}',
      '.rt-ctx{background:#f7f8fa;border-radius:8px;padding:8px 10px;margin-bottom:10px;font-size:12px}',
      '.rt-ctx-row{display:flex;gap:4px;align-items:flex-start;margin:2px 0;word-break:break-all}',
      '.rt-ctx-cmt{max-height:64px;overflow:auto}',
      '.rt-k{color:#888;flex:none}',
      '.rt-v{color:#333}',
      '.rt-sec-title{font-weight:600;margin:10px 0 6px;font-size:13px;color:#333}',
      '.rt-tags,.rt-mgr-tags{display:flex;flex-wrap:wrap;gap:6px}',
      '.rt-tag{display:inline-flex;align-items:center;gap:4px;max-width:100%;background:#ffefd5;color:#a05a00;border-radius:10px;padding:2px 6px;font-size:12px}',
      '.rt-tag-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px}',
      '.rt-tag-x{cursor:pointer;color:#c00;font-weight:700;padding:0 2px}',
      '.rt-empty{color:#aaa;font-size:12px}',
      '.rt-input-row{display:flex;gap:6px;margin:6px 0 10px}',
      '.rt-input-wrap{position:relative;flex:1}',
      '.rt-input{width:100%;box-sizing:border-box;height:30px;padding:0 8px;border:1px solid #dcdfe6;border-radius:6px;font-size:13px;outline:none;color:#222;background:#fff}',
      '.rt-input:focus{border-color:#fb7299}',
      '.rt-drop{display:none;position:absolute;left:0;right:0;top:32px;max-height:180px;overflow:auto;background:#fff;border:1px solid #dcdfe6;border-radius:6px;z-index:5;box-shadow:0 4px 14px rgba(0,0,0,.12)}',
      '.rt-drop-item{padding:5px 8px;cursor:pointer;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.rt-drop-item:hover{background:#fff0f5}',
      '.rt-items{max-height:220px;overflow:auto;border-top:1px dashed #eee;padding-top:6px}',
      '.rt-item{display:flex;gap:6px;padding:6px 0;border-bottom:1px dashed #f0f0f0}',
      '.rt-item-main{flex:1;min-width:0}',
      '.rt-item-line{word-break:break-all}',
      '.rt-item-line--t{margin-bottom:2px}',
      '.rt-item-meta{display:flex;flex-wrap:wrap;gap:5px;align-items:center;color:#888;font-size:11px}',
      '.rt-item-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}',
      '.rt-mini-tag{background:#eef3ff;color:#3a6ff2;border-radius:8px;padding:0 6px;font-size:11px}',
      '.rt-mini-tag--add{cursor:pointer;background:#f0f0f0;color:#666}',
      '.rt-item-x{cursor:pointer;color:#bbb;font-size:14px;flex:none;padding:0 2px}',
      '.rt-item-x:hover{color:#c00}',
      '.rt-badge{display:inline-block;padding:0 5px;border-radius:4px;font-size:11px;margin-right:5px;color:#fff}',
      '.rt-badge--video{background:#00a1d6}',
      '.rt-badge--cmt{background:#fb7299}',
      '.rt-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}',
      '.rt-btn{height:28px;padding:0 10px;border:1px solid #dcdfe6;background:#fff;color:#333;border-radius:6px;font-size:12px;cursor:pointer}',
      '.rt-btn:hover{border-color:#fb7299;color:#fb7299}',
      '.rt-btn--primary{background:#fb7299;border-color:#fb7299;color:#fff;flex:none}',
      '.rt-btn--primary:hover{color:#fff;filter:brightness(1.05)}',
      '.rt-btn--danger{color:#c00;border-color:#f3c9c9}',
      '.rt-link{color:#00a1d6!important;text-decoration:none}',
      '.rt-link:hover{text-decoration:underline}',
      '.rt-dim{color:#999;font-size:11px}',
      '.rt-sep{color:#ccc;margin:0 2px}',
      '.rt-mgr-list{margin-top:10px}',
      '.rt-mgr-item{border:1px solid #f0f0f0;border-radius:8px;padding:8px 10px;margin-bottom:8px}',
      '.rt-mgr-hd{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
      '.rt-mgr-x{margin-left:auto;color:#c00;cursor:pointer;font-size:12px}',
      '.rt-tabs{display:flex;gap:6px;border-bottom:1px solid #f0f0f0;margin-bottom:10px}',
      '.rt-tab{height:30px;padding:0 14px;border:0;border-bottom:2px solid transparent;background:transparent;color:#888;font-size:13px;cursor:pointer}',
      '.rt-tab:hover{color:#fb7299}',
      '.rt-tab--on{color:#fb7299;border-bottom-color:#fb7299;font-weight:600}',
      '.rt-tagadmin{margin-top:10px;max-height:46vh;overflow:auto}',
      '.rt-tagrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 4px;border-bottom:1px dashed #f0f0f0}',
      '.rt-tagrow .rt-tag{flex:none;max-width:180px}',
      '.rt-tagcount{color:#999;font-size:11px;flex:1;min-width:80px}',
      '.rt-btn--sm{height:24px;padding:0 8px;font-size:11px}',
      '.rt-edit{width:150px;height:26px;font-size:12px}',
      '.rt-select{height:26px;max-width:170px;border:1px solid #dcdfe6;border-radius:6px;font-size:12px;color:#222;background:#fff}',
      '.rt-drop-item{display:flex;align-items:center;justify-content:space-between;gap:8px;overflow:visible;white-space:normal;text-overflow:clip}',
      '.rt-drop-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.rt-drop-count{color:#aaa;font-size:11px;flex:none}',
      '.rt-toast{position:fixed;left:50%;bottom:40px;transform:translateX(-50%) translateY(20px);background:rgba(0,0,0,.8);color:#fff;padding:8px 14px;border-radius:18px;font-size:13px;z-index:2147483200;opacity:0;transition:.2s;pointer-events:none}',
      '.rt-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}',
    ].join('\n');
    try { GM_addStyle(css); } catch (e) {
      const s = document.createElement('style');
      s.textContent = css;
      document.head.appendChild(s);
    }
  }

  function toast(msg) {
    let t = document.getElementById('rt-toast');
    if (!t) {
      t = h('div', { id: 'rt-toast', class: 'rt-toast' });
      (document.documentElement || document.body).appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t.__t);
    t.__t = setTimeout(() => t.classList.remove('show'), 2000);
  }

  /* ====================== 启动 ====================== */

  function init() {
    injectStyle();
    ensureOverlay();
    applyStealth();
    scan();

    // 页面结构变化 -> 防抖重扫（只读取，不写入页面 DOM）
    // 复用 onRootMutation：新增节点会被增量扩展进 shadow 缓存，楼中楼展开能立刻被看到
    try {
      new MutationObserver(onRootMutation).observe(document.body, { childList: true, subtree: true });
    } catch (e) { /* 忽略 */ }
    // 给已存在的 shadowRoot 也挂观察器（MutationObserver 不跨 shadow boundary）
    try { observeShadowRoots(getShadowRoots()); } catch (e) { /* 忽略 */ }

    // 位置跟随滚动 / 缩放：passive 避免阻塞滚动，rAF 节流避免每帧多次计算
    const passiveOpt = { passive: true, capture: true };
    window.addEventListener('scroll', requestLayout, passiveOpt);
    window.addEventListener('resize', () => { invalidatePlayerEls(); requestLayout(); }, { passive: true });
    document.addEventListener('scroll', requestLayout, passiveOpt);

    // 进入 / 退出真全屏，以及 B站网页全屏（给 html 加 class）时立即重算，
    // 避免标记滞留或无法及时恢复
    const onFsChange = () => { invalidatePlayerEls(); invalidateViewerCache(); requestLayout(); };
    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']
      .forEach((ev) => { try { document.addEventListener(ev, onFsChange); } catch (e) { /* 忽略 */ } });
    try {
      new MutationObserver(onFsChange).observe(document.documentElement, {
        attributes: true, attributeFilter: ['class', 'style'],
      });
      new MutationObserver(onFsChange).observe(document.body, {
        attributes: true, attributeFilter: ['class', 'style'],
      });
    } catch (e) { /* 忽略 */ }

    // 定时兜底：应对纯 CSS 布局变化与懒加载（频率已下调，主要靠 MutationObserver）
    setInterval(() => { scan(); }, SCAN_INTERVAL);

    // 有些查看器是预置节点、靠 style/class 切换显隐（不插入 DOM，MutationObserver 收不到）。
    // 轻量轮询只在「打开状态变化」时触发一次重排，稳态几乎零开销。
    let lastViewerOpen = false;
    setInterval(() => {
      const v = mediaViewerOpen(window.innerWidth || 0, window.innerHeight || 0);
      if (v !== lastViewerOpen) { lastViewerOpen = v; requestLayout(); }
    }, 500);

    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) { e.preventDefault(); toggleStealth(); }
      if (e.key === 'Escape') closePanel();
    });
    document.addEventListener('click', (e) => {
      if (panel && !panel.contains(e.target) && !(overlay && overlay.contains(e.target))) closePanel();
    }, true);

    if (typeof GM_registerMenuCommand === 'function') {
      menuLabel('manager', '打开标记管理面板', openManager);
      refreshVisibilityMenu();
      menuLabel('render', '页面渲染：' + (store.settings.enabled ? '开' : '关') + '（排查用）', toggleEnabled);
      menuLabel('dim', '标记显示：' + (store.settings.dim ? '半透明' : '常显'), toggleDim);
      refreshDropdownMenu();
      menuLabel('purge', '清理历史留痕中的样式代码', purgeCSS);
      menuLabel('offset', '位置微调（整体偏移）', askOffset);
      menuLabel('resetOffset', '重置位置偏移', resetOffset);
      menuLabel('relocate', '立即重新定位标记', () => { scan(); toast('已重新定位'); });
      menuLabel('export', '导出标记数据（JSON）', exportJSON);
      menuLabel('import', '导入标记数据（JSON）', () => {
        const inp = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none' });
        inp.addEventListener('change', () => {
          const f = inp.files && inp.files[0];
          if (!f) return;
          const fr = new FileReader();
          fr.onload = () => importJSON(String(fr.result));
          fr.readAsText(f);
        });
        document.documentElement.appendChild(inp);
        inp.click();
        setTimeout(() => inp.remove(), 3000);
      });
    }
  }

  /* ---------------- 菜单项（可刷新标题以显示当前状态） ---------------- */

  const menuIds = {};

  // 反注册 + 重新注册，让菜单标题能反映最新状态
  function menuLabel(key, label, fn) {
    try {
      if (menuIds[key] != null && typeof GM_unregisterMenuCommand === 'function') GM_unregisterMenuCommand(menuIds[key]);
    } catch (e) { /* 部分管理器不支持反注册，忽略 */ }
    try {
      menuIds[key] = GM_registerMenuCommand(label, fn);
    } catch (e) { /* 忽略 */ }
    return menuIds[key];
  }

  // 显示/隐藏：标题始终带当前状态
  function visibilityLabel() {
    if (!store.settings.enabled) return '显示标记（当前：已关闭渲染）';
    return store.settings.stealth ? '显示标记（当前：已隐藏）' : '隐藏标记（当前：显示中）';
  }

  function refreshVisibilityMenu() {
    menuLabel('visibility', visibilityLabel() + '　Alt+Shift+M', toggleStealth);
  }

  function refreshRenderMenu() {
    menuLabel('render', '页面渲染：' + (store.settings.enabled ? '开' : '关') + '（排查用）', toggleEnabled);
  }

  function refreshDimMenu() {
    menuLabel('dim', '标记显示：' + (store.settings.dim ? '半透明' : '常显'), toggleDim);
  }

  function dropdownLabel() {
    return store.settings.hideDropdown !== false
      ? '下拉框内不显示标记：开（当前不显示）'
      : '下拉框内不显示标记：关（当前显示）';
  }

  function refreshDropdownMenu() {
    menuLabel('dropdown', dropdownLabel(), toggleDropdown);
  }

  function toggleDropdown() {
    // 与 scan() 的判断保持一致：只有显式 false 才算「关」
    store.settings.hideDropdown = !(store.settings.hideDropdown !== false);
    saveStore();
    refreshDropdownMenu();
    scan(); // 立即重新扫描，让下拉框里的标记马上出现 / 消失
    toast(store.settings.hideDropdown ? '动态/关注下拉框内不再显示标记' : '下拉框内恢复显示标记');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 供测试使用
  window.__rt = {
    computePos: computePos,
    targets: targets,
    store: () => store,
    isAvatarLink: isAvatarLink,
    dedupeAnchors: dedupeAnchors,
    isSpacePage: isSpacePage,
    spaceUid: spaceUid,
    sanitizeContent: sanitizeContent,
    looksLikeCSS: looksLikeCSS,
    commentContent: commentContent,
    purgeCSS: purgeCSS,
    visibilityLabel: visibilityLabel,
    collides: collides,
    layout: layout,
    scan: scan,
    shadowRoots: getShadowRoots,
    uidFromEl: uidFromEl,
    classifyLoose: classifyLoose,
    rectNear: rectNear,
    isFullscreenAPI: isFullscreenAPI,
    playerRects: playerRects,
    invalidatePlayerEls: invalidatePlayerEls,
    isInDropdown: isInDropdown,
    toggleDropdown: toggleDropdown,
    dropdownLabel: dropdownLabel,
    tagStats: tagStats,
    sortedTagLib: sortedTagLib,
    renameTag: renameTag,
    deleteTagGlobally: deleteTagGlobally,
    openManager: openManager,
    mediaViewerOpen: mediaViewerOpen,
    invalidateViewerCache: invalidateViewerCache,
  };
})();
