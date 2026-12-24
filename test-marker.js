(async () => {
const fs = require('fs');
const { JSDOM } = require('jsdom');
const src = fs.readFileSync('/data/workspace/ReplicantTag.user.js', 'utf8');

function rect(el, x, y, w, hh) {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, right: x + w, bottom: y + hh, width: w, height: hh, toJSON() { return this; } });
}
function stubGM(window) {
  const mem = {};
  const menus = [];
  window.GM_setValue = (k, v) => { mem[k] = v; };
  window.GM_getValue = (k, d) => (k in mem ? mem[k] : d);
  window.GM_addStyle = (css) => { const s = window.document.createElement('style'); s.textContent = css; window.document.head.appendChild(s); };
  window.GM_registerMenuCommand = (n, fn) => { menus.push([n, fn]); return menus.length; };
  window.GM_unregisterMenuCommand = (id) => { const it = menus[id - 1]; if (it) it[0] = '(removed)'; };
  return { mem, menus };
}

let fails = 0;
function assert(cond, msg) { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; }

/* ==================================================================== */
/*  场景 A：视频页 —— 评论去重 / 正文 / 定位                              */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>测试视频标题 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">测试视频标题</h1><span class="pubdate-ip">2024-05-01 10:00</span></div>
  <bili-comment id="c0"></bili-comment>
  <bili-comment id="c1"></bili-comment>
  <bili-comment id="c2"></bili-comment>
  <bili-video-card id="v1"></bili-video-card>
  <div class="up-panel-container" id="up1">
    <a class="avatar" href="https://space.bilibili.com/999"><img src="x"></a>
    <div class="up-info--container"><a class="up-name" href="https://space.bilibili.com/999">王五</a></div>
  </div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem, menus } = stubGM(window);

  // 评论 0：正文整个渲染在 shadow DOM 里且与 <style> 混排（B站 bili-rich-text 真实形态）
  const c0 = doc.getElementById('c0');
  const csr0 = c0.attachShadow({ mode: 'open' });
  csr0.innerHTML = `<div class="comment-wrap">
    <div class="user-info"><a href="//space.bilibili.com/777" class="user-name">老戴</a><span class="level">Lv6</span></div>
    <bili-rich-text class="rt"></bili-rich-text>
  </div>`;
  const rich0 = csr0.querySelector('bili-rich-text');
  const rsr = rich0.attachShadow({ mode: 'open' });
  rsr.innerHTML = `<style>:host{--bili-rich-text-display: block;color: inherit;font-size:15px}.x{display:none}</style><div class="c"><span>热评通知书(=·ω·=)</span></div>`;
  rect(csr0.querySelector('.user-name'), 160, 100, 90, 16);
  rect(csr0.querySelector('.level'), 255, 100, 30, 16);
  rect(c0, 90, 90, 900, 120);

  // 评论 1：头像链接 + 昵称链接 + 内嵌 style 的正文（B站真实结构：bili-avatar 是独立组件）
  const c1 = doc.getElementById('c1');
  const csr = c1.attachShadow({ mode: 'open' });
  csr.innerHTML = `<div class="comment-wrap">
    <bili-avatar><a class="bili-avatar-face" href="//space.bilibili.com/123456"><img src="x"></a></bili-avatar>
    <div class="user-info">
      <a href="//space.bilibili.com/123456" class="user-name">张三</a>
      <span class="level">Lv5</span>
    </div>
    <bili-rich-text><style>:host{--bili-rich-text-display: block;color: inherit}</style><span>这是一条测试评论内容</span></bili-rich-text>
  </div>`;
  const av1 = csr.querySelector('.bili-avatar-face');
  rect(av1, 100, 300, 48, 48);
  const name1 = csr.querySelector('.user-name');
  rect(name1, 160, 300, 90, 16);
  rect(csr.querySelector('.level'), 255, 300, 30, 16);
  rect(c1, 90, 290, 900, 120);

  // 评论 2：同一用户另一楼层
  const c2 = doc.getElementById('c2');
  const csr2 = c2.attachShadow({ mode: 'open' });
  csr2.innerHTML = `<div class="comment-wrap">
    <bili-avatar><a class="bili-avatar-face" href="//space.bilibili.com/123456"><img src="x"></a></bili-avatar>
    <div class="user-info"><a href="//space.bilibili.com/123456" class="user-name">张三</a><span class="level">Lv5</span></div>
    <bili-rich-text><span>张三的第二条评论</span></bili-rich-text>
  </div>`;
  rect(csr2.querySelector('.bili-avatar-face'), 100, 600, 48, 48);
  rect(csr2.querySelector('.user-name'), 160, 600, 90, 16);
  rect(csr2.querySelector('.level'), 255, 600, 30, 16);
  rect(c2, 90, 590, 900, 120);

  // 视频卡片
  const v1 = doc.getElementById('v1');
  const vsr = v1.attachShadow({ mode: 'open' });
  vsr.innerHTML = `<div class="bili-video-card__info">
    <a class="bili-video-card__info--tit" href="https://www.bilibili.com/video/BV9y7411q7Xx">卡片视频标题</a>
    <div class="bili-video-card__info--owner"><a class="up-name" href="https://space.bilibili.com/654321">李四</a><span class="date">2023-01-02</span></div>
  </div>`;
  rect(vsr.querySelector('.bili-video-card__info--tit'), 200, 900, 300, 40);
  rect(vsr.querySelector('.up-name'), 200, 945, 120, 20);

  // UP 面板
  const upHost = doc.getElementById('up1');
  rect(upHost, 300, 1050, 500, 60);
  rect(upHost.querySelector('.avatar'), 352, 1055, 48, 48);
  rect(upHost.querySelector('.up-name'), 410, 1070, 120, 20);

  window.innerWidth = 1440; window.innerHeight = 900;
  await new Promise((r) => setTimeout(r, 100));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const overlay = doc.getElementById('rt-overlay');
  const recs = () => Array.from(rt.targets.values());

  console.log('--- 场景 A：视频页 ---');
  // 修复 2：头像链接 + 昵称链接只出一个 +标
  const cmtRecs = recs().filter((r) => r.scene === 'comment');
  assert(cmtRecs.length === 3, '三条评论共 3 个锚点（头像与昵称已合并），实际 ' + cmtRecs.length);
  assert(cmtRecs.every((r) => r.a.className === 'user-name'), '保留的是昵称链接，头像链接被丢弃');
  assert(cmtRecs.every((r) => r.nick && !/^\s*$/.test(r.nick)), '每个锚点都有昵称');
  assert(cmtRecs.filter((r) => r.uid === '123456').length === 2 && cmtRecs.filter((r) => r.uid === '123456').every((r) => r.nick === '张三'), '同一用户两条评论各自保留昵称正确');
  assert(rt.isAvatarLink(av1) === true, '头像链接被识别为 avatar（含 bili-avatar 祖先）');
  assert(rt.isAvatarLink(name1) === false, '昵称链接不被识别为 avatar');

  const upRecs = recs().filter((r) => r.uid === '999');
  assert(upRecs.length === 1, 'UP 区头像+昵称合并为一个锚点，实际 ' + upRecs.length);
  assert(overlay.querySelectorAll('.rt-box').length === rt.targets.size, '浮层框数量与锚点数一致');

  // 修复 3：可见性 —— 默认不半透明
  const css = Array.from(doc.head.querySelectorAll('style')).map((s) => s.textContent).join('');
  assert(/\.rt-box\{[^}]*opacity:1/.test(css), '标记默认完全不透明（此前 .55 看不清）');
  assert(!overlay.classList.contains('rt-dim'), '默认非暗淡模式');

  // 修复 3：位置右移到空白区
  const pCmt = rt.computePos('right', {
    main: { left: 255, top: 300, right: 285, bottom: 316, width: 30, height: 16 },
    container: { left: 90, top: 290, right: 990, bottom: 410, width: 900, height: 120 },
  }, 40, 18, 1440);
  assert(pCmt.left > 800, '评论标记右移到容器右侧空白区: left=' + pCmt.left);
  assert(pCmt.left + 40 <= 990, '未溢出评论容器右边界');
  assert(pCmt.top >= 296 && pCmt.top <= 318, '与等级徽章垂直对齐: top=' + pCmt.top);
  const pNarrow = rt.computePos('right', {
    main: { left: 255, top: 300, right: 285, bottom: 316, width: 30, height: 16 },
    container: { left: 90, top: 290, right: 340, bottom: 410, width: 250, height: 120 },
  }, 40, 18, 1440);
  assert(pNarrow.left === 290, '容器过窄时退回等级右侧: left=' + pNarrow.left);

  // 偏移设置生效
  rt.store().settings.offset = { x: 40, y: 0 };
  const pOff = rt.computePos('right', {
    main: { left: 255, top: 300, right: 285, bottom: 316, width: 30, height: 16 },
    container: { left: 90, top: 290, right: 990, bottom: 410, width: 900, height: 120 },
  }, 40, 18, 1440);
  assert(pOff.left === pCmt.left + 40, '偏移设置生效: ' + pOff.left + ' = ' + pCmt.left + '+40');
  rt.store().settings.offset = { x: 0, y: 0 };

  // 修复 1（回归）：正文不含 CSS
  const cmt1 = cmtRecs.filter((r) => r.a === name1)[0];
  cmt1.box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const panel = doc.querySelector('.rt-panel');
  const ctxText = panel.querySelector('.rt-ctx').textContent;
  assert(/这是一条测试评论内容/.test(ctxText), '正文抓取到真实评论内容');
  assert(!/--bili-rich-text-display/.test(ctxText), '正文不含 B站 CSS 变量');

  // 修复 2：正文在 shadow DOM 里与 <style> 混排的情况
  const cmt0 = recs().filter((r) => r.scene === 'comment' && r.uid === '777')[0];
  assert(!!cmt0, '识别出 shadow 正文评论的锚点');
  const c0Text = rt.commentContent(cmt0.host);
  assert(/热评通知书/.test(c0Text), 'shadow DOM 正文被正确提取: ' + JSON.stringify(c0Text.slice(0, 40)));
  assert(!/--bili-rich-text-display/.test(c0Text), 'shadow 场景不含 CSS 变量');
  assert(!/display:/.test(c0Text) && !/font-size/.test(c0Text), 'shadow 场景不含 CSS 声明');
  assert(!/\{/.test(c0Text), 'shadow 场景不含花括号');
  const sPure = rt.sanitizeContent(':host{--bili-rich-text-display: block;color: inherit}');
  assert(sPure === '', '纯 CSS 被清洗为空串: ' + JSON.stringify(sPure));
  const sMix = rt.sanitizeContent('热评通知书(=·ω·=)');
  assert(sMix === '热评通知书(=·ω·=)', '正常文本不被误清洗');
  assert(rt.looksLikeCSS('--bili-rich-text-display: block;') === true, 'CSS 被正确识别');
  assert(rt.looksLikeCSS('哦那可太糟糕了') === false, '中文评论不被误判为 CSS');

  // 留痕记录渲染时也做清洗（覆盖历史脏数据）
  cmt0.box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const panel0 = doc.querySelector('.rt-panel');
  panel0.querySelector('.rt-input').value = 'shadow测试';
  Array.from(panel0.querySelectorAll('.rt-btn')).find((b) => b.textContent === '添加').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const s0 = JSON.parse(mem['ReplicantTag_store_v1']);
  const item0 = s0.users['777'].items[0];
  assert(/热评通知书/.test(item0.content), '存储的内容是真实评论');
  assert(!/--bili/.test(item0.content), '存储的内容不含 CSS');

  // 修复 1：面板可拖拽
  const hd = panel.querySelector('.rt-panel-hd');
  assert(!!hd, '面板有标题栏');
  const cssAll = Array.from(doc.head.querySelectorAll('style')).map((s2) => s2.textContent).join('');
  assert(/\.rt-panel-hd\{[^}]*cursor:move/.test(cssAll), '标题栏带 cursor:move（可拖拽）');
  const posBefore = { left: parseFloat(panel.style.left) || 0, top: parseFloat(panel.style.top) || 0 };
  // jsdom 默认 rect 全 0，这里补一个真实位置，才能验证「按位移量」拖拽
  panel.getBoundingClientRect = () => ({ x: posBefore.left, y: posBefore.top, left: posBefore.left, top: posBefore.top, right: posBefore.left + 360, bottom: posBefore.top + 400, width: 360, height: 400, toJSON() { return this; } });
  hd.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 50, button: 0 }));
  doc.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 180, clientY: 130 }));
  doc.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, clientX: 180, clientY: 130 }));
  const posAfter = { left: parseFloat(panel.style.left) || 0, top: parseFloat(panel.style.top) || 0 };
  assert(posAfter.left === posBefore.left + 80, '面板跟随鼠标水平移动: ' + posBefore.left + ' -> ' + posAfter.left);
  assert(posAfter.top === posBefore.top + 80, '面板跟随鼠标垂直移动: ' + posBefore.top + ' -> ' + posAfter.top);

  // 修复 3：UP 标记不再截断 / 不再遮挡昵称简介
  // 3a 左侧空白够宽：完整显示，不设限宽
  const upWide = rt.computePos('up', {
    main: { left: 100, top: 700, right: 900, bottom: 780, width: 800, height: 80 },
    guard: { left: 260, top: 705, right: 308, bottom: 753, width: 48, height: 48 },
    text: { left: 320, top: 710, right: 700, bottom: 770, width: 380, height: 60 },
  }, 120, 18, 1440);
  assert(upWide.left === 102, 'UP 左侧空间足够时放在红框位置: left=' + upWide.left);
  assert(!upWide.maxW, '不再因空间不足而截断（无限宽）: maxW=' + upWide.maxW);
  assert(upWide.left + 120 <= 260, '未越过头像左边界');
  // 3b 左侧空白窄：改放昵称右侧（同一水平线），且必须避开充电/关注按钮
  const upName = { left: 360, top: 710, right: 460, bottom: 730, width: 100, height: 20 };
  const upCharge = { left: 480, top: 705, right: 560, bottom: 745, width: 80, height: 40 };
  const upFollow = { left: 570, top: 705, right: 680, bottom: 745, width: 110, height: 40 };
  // 3b-1 昵称右侧是空白（截图里的真实布局：按钮在下一行）：紧贴昵称
  const upSepCharge = { left: 480, top: 750, right: 560, bottom: 790, width: 80, height: 40 };
  const upTightFree = rt.computePos('up', {
    main: { left: 300, top: 700, right: 900, bottom: 800, width: 600, height: 100 },
    guard: { left: 305, top: 705, right: 353, bottom: 753, width: 48, height: 48 },
    text: { left: 360, top: 710, right: 600, bottom: 770, width: 240, height: 60 },
    name: upName, avoids: [upSepCharge],
  }, 60, 18, 1440);
  assert(upTightFree.left === 468, '左侧不足时紧贴昵称右侧: left=' + upTightFree.left);
  assert(upTightFree.top >= 710 && upTightFree.top <= 730, '与昵称同一水平线: top=' + upTightFree.top);
  assert(!rt.collides(upTightFree.left, upTightFree.top, 60, 18, [upSepCharge]), '未压到充电按钮');
  assert(!upTightFree.maxW, '该场景同样不截断');
  // 3b-2 昵称右侧正好是按钮：退到按钮之后，仍保持同一行
  const upTight = rt.computePos('up', {
    main: { left: 300, top: 700, right: 900, bottom: 780, width: 600, height: 80 },
    guard: { left: 305, top: 705, right: 353, bottom: 753, width: 48, height: 48 },
    text: { left: 360, top: 710, right: 600, bottom: 770, width: 240, height: 60 },
    name: upName, avoids: [upCharge, upFollow],
  }, 60, 18, 1440);
  assert(upTight.left >= upFollow.right + 8, '右侧是按钮时退到按钮之后: left=' + upTight.left);
  assert(upTight.top >= 710 && upTight.top <= 730, '仍与昵称同一水平线: top=' + upTight.top);
  assert(!rt.collides(upTight.left, upTight.top, 60, 18, [upCharge, upFollow]), '未压到充电/关注按钮');
  assert(!upTight.maxW, '该场景同样不截断');
  // 3c 昵称右侧就是按钮（截图场景）：退到昵称下方
  const upName2 = { left: 360, top: 710, right: 480, bottom: 730, width: 120, height: 20 };
  const upCharge2 = { left: 490, top: 700, right: 600, bottom: 780, width: 110, height: 80 };
  const upBlocked = rt.computePos('up', {
    main: { left: 300, top: 700, right: 900, bottom: 780, width: 600, height: 80 },
    guard: { left: 305, top: 705, right: 353, bottom: 753, width: 48, height: 48 },
    text: { left: 360, top: 710, right: 600, bottom: 770, width: 240, height: 60 },
    name: upName2, avoids: [upCharge2],
  }, 60, 18, 1440);
  assert(upBlocked.left >= upCharge2.right + 8, '昵称右侧被按钮占据时放到按钮之后: left=' + upBlocked.left);
  assert(!rt.collides(upBlocked.left, upBlocked.top, 60, 18, [upCharge2]), '未压到充电按钮');
  // 3d 整行都被按钮占满：退到昵称下方
  const upFullBtn = { left: 490, top: 700, right: 890, bottom: 780, width: 400, height: 80 };
  const upBelow = rt.computePos('up', {
    main: { left: 300, top: 700, right: 900, bottom: 780, width: 600, height: 80 },
    guard: { left: 305, top: 705, right: 353, bottom: 753, width: 48, height: 48 },
    text: { left: 360, top: 710, right: 600, bottom: 770, width: 240, height: 60 },
    name: upName2, avoids: [upFullBtn],
  }, 60, 18, 1440);
  assert(upBelow.top >= 734, '整行被按钮占满时退到昵称下方: top=' + upBelow.top);
  assert(!rt.collides(upBelow.left, upBelow.top, 60, 18, [upFullBtn]), '下方方案未压到按钮');

  // 卡片标记：UP 名这一行的右侧，不再盖住名字
  const cardOwnerRow = { left: 200, top: 545, right: 500, bottom: 565, width: 300, height: 20 };
  const cardUpName = { left: 200, top: 545, right: 320, bottom: 565, width: 120, height: 20 };
  const pCard = rt.computePos('cardRight', {
    main: cardUpName, name: cardUpName, text: cardOwnerRow,
    container: { left: 180, top: 400, right: 520, bottom: 570, width: 340, height: 170 },
    limit: 516, avoids: [],
  }, 60, 18, 1440);
  assert(pCard.left === 328, '卡片标记紧贴 UP 名右侧: left=' + pCard.left);
  assert(pCard.top >= 545 && pCard.top <= 565, '与 UP 名同一行: top=' + pCard.top);
  assert(pCard.left >= cardUpName.right, '未盖住 UP 名（在名字右边界之外）');
  assert(pCard.left + 60 <= 516, '未越出卡片右边界: ' + (pCard.left + 60));
  // 名字太长占满一行：退到名字下方，而不是压在名字上
  const longName = { left: 200, top: 545, right: 500, bottom: 565, width: 300, height: 20 };
  const pCardLong = rt.computePos('cardRight', {
    main: longName, name: longName, text: cardOwnerRow,
    container: { left: 180, top: 400, right: 520, bottom: 575, width: 340, height: 175 },
    limit: 516, avoids: [],
  }, 60, 18, 1440);
  assert(pCardLong.top >= 565, '名字占满一行时退到名字下方: top=' + pCardLong.top);

  // UP 定位回归
  const pUp = rt.computePos('up', { main: { left: 300, top: 1050, right: 800, bottom: 1110, width: 500, height: 60 }, guard: { left: 352, top: 1055, right: 400, bottom: 1103, width: 48, height: 48 }, text: { left: 410, top: 1070, right: 530, bottom: 1090, width: 120, height: 20 } }, 40, 18, 1440);
  assert(pUp.left === 302, 'UP 标记仍在面板最左内侧: ' + JSON.stringify(pUp));

  // 修复 4：菜单显示当前状态（显示/隐藏）
  const visMenu = () => menus.filter((m) => m[0] && /^(隐藏标记|显示标记)（当前：/.test(m[0]) && !/removed/.test(m[0])).pop();
  assert(!!visMenu(), '存在显示/隐藏菜单项');
  assert(/当前：显示中/.test(visMenu()[0]), '初始状态显示「当前：显示中」: ' + visMenu()[0]);
  assert(/^隐藏标记/.test(visMenu()[0]), '当前可见时菜单提示的是「隐藏标记」');
  const toggleStealth = menus.find((m) => /Alt\+Shift\+M/.test(m[0]) && !/removed/.test(m[0]));
  assert(!!toggleStealth, '快捷键仍绑定在显示/隐藏上');
  toggleStealth[1]();
  const m2 = visMenu();
  assert(/当前：已隐藏/.test(m2[0]), '切换后菜单显示「当前：已隐藏」: ' + m2[0]);
  assert(/^显示标记/.test(m2[0]), '当前隐藏时菜单提示的是「显示标记」');
  assert(overlay.style.display === 'none', '隐藏时浮层确实不可见');
  toggleStealth[1]();
  assert(/当前：显示中/.test(visMenu()[0]), '再切换回「当前：显示中」');
  assert(overlay.style.display !== 'none', '恢复显示');

  // 不污染页面 DOM
  assert(csr.querySelector('.rt-box') === null, '评论 shadow DOM 内无注入节点');
  assert(upHost.querySelector('.rt-box') === null, 'UP 面板内无注入节点');

  // 打标记
  panel.querySelector('.rt-input').value = '广告号';
  Array.from(panel.querySelectorAll('.rt-btn')).find((b) => b.textContent === '添加').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const saved = JSON.parse(mem['ReplicantTag_store_v1']);
  assert(saved.users['123456'].nickname === '张三' && saved.users['123456'].tags.includes('广告号'), '标记已保存');
  assert(!/--bili/.test(saved.users['123456'].items[0].content), '留痕内容不含 CSS');
}

/* ==================================================================== */
/*  场景 B：用户空间页                                                     */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>老戴在此的个人空间</title></head><body>
  <div id="app"><div class="space-header">
    <div class="bili-avatar"><img src="x"></div>
    <div class="info"><span id="h-name">老戴在此</span><div class="desc">商务联系</div></div>
  </div>
  <div class="video-list">
    <bili-video-card id="sv1"></bili-video-card>
    <bili-video-card id="sv2"></bili-video-card>
  </div></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://space.bilibili.com/29508762/video', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);

  const nick = doc.getElementById('h-name');
  rect(nick, 200, 150, 160, 28);

  // 空间页主人的视频卡片（全部同 UID）
  for (const id of ['sv1', 'sv2']) {
    const el = doc.getElementById(id);
    const sr = el.attachShadow({ mode: 'open' });
    sr.innerHTML = `<div class="bili-video-card__info">
      <a class="bili-video-card__info--tit" href="https://www.bilibili.com/video/BV1xx411c7mD">空间里的视频</a>
      <div class="bili-video-card__info--owner"><a class="up-name" href="https://space.bilibili.com/29508762">老戴在此</a></div>
    </div>`;
    rect(el, 100, 400, 300, 200);
    rect(sr.querySelector('.up-name'), 100, 500, 120, 20);
  }

  window.innerWidth = 1440; window.innerHeight = 900;
  await new Promise((r) => setTimeout(r, 100));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const recs = () => Array.from(rt.targets.values());
  console.log('--- 场景 B：用户空间页 ---');
  assert(rt.isSpacePage() === true, '识别为空间页');
  assert(rt.spaceUid() === '29508762', '从 URL 解析出 UID: ' + rt.spaceUid());

  const spaceRecs = recs().filter((r) => r.scene === 'space');
  assert(spaceRecs.length === 1, '空间页生成 1 个主人锚点，实际 ' + spaceRecs.length);
  assert(spaceRecs[0] && spaceRecs[0].uid === '29508762', '锚点 UID 正确');
  assert(spaceRecs[0] && spaceRecs[0].nick === '老戴在此', '锚点昵称为页面主人: ' + (spaceRecs[0] && spaceRecs[0].nick));
  assert(recs().length === 1, '主人的视频卡片不再重复标记（共 ' + recs().length + ' 个锚点）');

  // 空间页可打标记
  spaceRecs[0].box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const panel = doc.querySelector('.rt-panel');
  const ctxText = panel.querySelector('.rt-ctx').textContent;
  assert(/用户空间/.test(ctxText) && /老戴在此/.test(ctxText), '空间页面板显示「用户空间」上下文: ' + ctxText.replace(/\s+/g, ' ').slice(0, 60));
  panel.querySelector('.rt-input').value = '主机区UP';
  Array.from(panel.querySelectorAll('.rt-btn')).find((b) => b.textContent === '添加').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const saved = JSON.parse(mem['ReplicantTag_store_v1']);
  assert(saved.users['29508762'].tags.includes('主机区UP'), '空间页成功打标记');
  assert(saved.users['29508762'].items[0].type === 'space', '留痕类型为 space');

  // 空间页定位：紧贴昵称右侧，且避开充电/关注按钮
  const nickRect = { left: 200, top: 150, right: 360, bottom: 178, width: 160, height: 28 };
  const chargeBtn = { left: 380, top: 150, right: 460, bottom: 178, width: 80, height: 28 };
  const followBtn = { left: 470, top: 150, right: 570, bottom: 178, width: 100, height: 28 };
  // 真实布局：充电/关注在昵称下方一行
  const chargeBelow = { left: 200, top: 200, right: 300, bottom: 240, width: 100, height: 40 };
  const followBelow = { left: 310, top: 200, right: 430, bottom: 240, width: 120, height: 40 };
  const pSpace = rt.computePos('nameRight', {
    main: nickRect, name: nickRect, text: nickRect, container: { left: 100, top: 100, right: 900, bottom: 300, width: 800, height: 200 },
    limit: 900, avoids: [chargeBelow, followBelow],
  }, 40, 18, 1440);
  assert(pSpace.left === 368, '空间标记紧贴昵称右侧: left=' + pSpace.left);
  assert(pSpace.top > 150 && pSpace.top < 178, '与昵称同一水平线: top=' + pSpace.top);
  assert(!rt.collides(pSpace.left, pSpace.top, 40, 18, [chargeBelow, followBelow]), '未压到充电/关注按钮');
  // 按钮就在昵称右边：退到按钮之后
  const pSpaceBtn = rt.computePos('nameRight', {
    main: nickRect, name: nickRect, text: nickRect, container: { left: 100, top: 100, right: 900, bottom: 300, width: 800, height: 200 },
    limit: 900, avoids: [chargeBtn, followBtn],
  }, 40, 18, 1440);
  assert(pSpaceBtn.left >= followBtn.right + 8, '右侧是按钮时退到按钮之后: left=' + pSpaceBtn.left);
  assert(pSpaceBtn.top > 150 && pSpaceBtn.top < 178, '仍与昵称同一水平线: top=' + pSpaceBtn.top);
  assert(!rt.collides(pSpaceBtn.left, pSpaceBtn.top, 40, 18, [chargeBtn, followBtn]), '未压到按钮');
  // 右侧被按钮占满时退到昵称下方
  const pSpace2 = rt.computePos('nameRight', {
    main: nickRect, name: nickRect, text: nickRect, container: { left: 100, top: 100, right: 600, bottom: 300, width: 500, height: 200 },
    limit: 372, avoids: [chargeBtn, followBtn],
  }, 40, 18, 1440);
  assert(pSpace2.top >= 178, '右侧放不下时退到昵称下方: top=' + pSpace2.top);
  assert(!rt.collides(pSpace2.left, pSpace2.top, 40, 18, [chargeBtn, followBtn]), '下方方案也未压到按钮');
}

/* ==================================================================== */
/*  场景 C：非空间页不应误判                                               */
/* ==================================================================== */
{
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  stubGM(dom.window);
  await new Promise((r) => setTimeout(r, 60));
  dom.window.eval(src);
  await new Promise((r) => setTimeout(r, 60));
  console.log('--- 场景 C：视频页不误判为空间页 ---');
  assert(dom.window.__rt.isSpacePage() === false, '视频页不被识别为空间页');
}

/* ==================================================================== */
/*  场景 D：性能 —— 大量标记时的开销控制                                  */
/* ==================================================================== */
{
  const N = 200;
  const parts = ['<!doctype html><html><head><title>perf</title></head><body><div id="wrap">'];
  for (let i = 0; i < N; i++) parts.push('<bili-comment id="pc' + i + '"></bili-comment>');
  parts.push('</div></body></html>');
  const dom = new JSDOM(parts.join(''), { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // 前 10 条在视口内，其余远在视口下方
  const inView = 10;
  for (let i = 0; i < N; i++) {
    const el = doc.getElementById('pc' + i);
    const sr = el.attachShadow({ mode: 'open' });
    sr.innerHTML = `<div class="comment-wrap">
      <div class="user-info"><a href="//space.bilibili.com/${100000 + i}" class="user-name">用户${i}</a><span class="level">Lv${i % 7}</span></div>
      <bili-rich-text><span>评论内容${i}</span></bili-rich-text>
    </div>`;
    const y = i < inView ? (100 + i * 60) : (50000 + i * 60);
    rect(sr.querySelector('.user-name'), 160, y, 90, 16);
    rect(sr.querySelector('.level'), 255, y, 30, 16);
    rect(el, 90, y - 10, 900, 120);
  }

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const overlay = doc.getElementById('rt-overlay');
  console.log('--- 场景 D：性能 ---');
  assert(rt.targets.size === N, '追踪了全部 ' + N + ' 个锚点，实际 ' + rt.targets.size);

  // 给每个 box 装 offsetWidth 计数器，验证第二次 layout 不再读尺寸
  let offsetReads = 0;
  const boxes = Array.from(overlay.querySelectorAll('.rt-box'));
  assert(boxes.length === N, '浮层创建了 ' + N + ' 个标记框，实际 ' + boxes.length);
  for (const b of boxes) {
    let real = 0;
    Object.defineProperty(b, 'offsetWidth', {
      configurable: true,
      get() { offsetReads++; return real || 60; },
    });
    Object.defineProperty(b, 'offsetHeight', { configurable: true, get() { return 18; } });
  }

  offsetReads = 0;
  rt.layout();
  assert(offsetReads === 0, '第二次 layout 复用缓存尺寸，不再触发 offsetWidth（实际 ' + offsetReads + ' 次）');

  // 视口裁剪：视口外的标记框全部隐藏
  const hidden = Array.from(overlay.querySelectorAll('.rt-box')).filter((b) => b.style.display === 'none').length;
  const visible = Array.from(overlay.querySelectorAll('.rt-box')).filter((b) => b.style.display !== 'none').length;
  assert(visible <= inView + 2, '只有视口内的标记参与渲染：可见 ' + visible + ' / 共 ' + N);
  assert(hidden >= N - inView - 2, '视口外的标记被隐藏：隐藏 ' + hidden);

  // 阴影 DOM 缓存：连续两次取 shadow roots，第二次不应重新全量遍历
  const r1 = rt.shadowRoots();
  const r2 = rt.shadowRoots();
  assert(r1 === r2, 'shadow root 列表命中缓存（同一引用）');
  assert(r1.length > 1, 'shadow root 列表包含下潜结果: ' + r1.length);

  // 滚动重排不应抛错，且保持稳定
  let threw = null;
  try { rt.layout(); rt.layout(); } catch (e) { threw = e; }
  assert(!threw, '连续 layout 不抛异常');

  // 标记数量上限
  assert(rt.targets.size <= 300, '锚点总数受 MAX_TARGETS 约束: ' + rt.targets.size);

  // 已知锚点走缓存路径：改掉 DOM 文本后重扫，昵称应保持旧值（说明未重算 textOf/classify）
  const first = Array.from(rt.targets.values())[0];
  const oldNick = first.nick;
  first.a.textContent = '被改掉的昵称';
  rt.scan();
  const still = rt.targets.get(first.a);
  assert(!!still, '已知锚点在重扫后仍保留');
  assert(still.nick === oldNick, '已知锚点复用缓存昵称，未重复执行昂贵的文本提取');
}

/* ==================================================================== */
/*  场景 E：楼中楼（子回复）—— 展开后必须立刻出现标记入口                  */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>楼中楼测试 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">楼中楼测试</h1></div>
  <div id="comment"><bili-comment id="root-cmt"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  const rootCmt = doc.getElementById('root-cmt');
  const sr = rootCmt.attachShadow({ mode: 'open' });
  sr.innerHTML = `<div class="root-reply">
    <div class="user-info"><a href="//space.bilibili.com/111" class="user-name">楼主</a><span class="level">Lv5</span></div>
    <bili-rich-text><span>主评论内容</span></bili-rich-text>
    <div class="sub-reply-list" id="sub-list"></div>
  </div>`;
  rect(sr.querySelector('.user-name'), 160, 100, 90, 16);
  rect(sr.querySelector('.level'), 255, 100, 30, 16);
  rect(rootCmt, 90, 90, 900, 300);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const overlay = doc.getElementById('rt-overlay');
  console.log('--- 场景 E：楼中楼 ---');
  assert(rt.targets.size === 1, '初始只有主评论 1 个锚点，实际 ' + rt.targets.size);

  // === 关键：在 shadow DOM 内部动态展开 3 条楼中楼 ===
  // 注意 body 的 MutationObserver 收不到 shadow 内部变动，必须给 shadowRoot 单独挂
  const subList = sr.getElementById('sub-list');
  const makeReply = (uid, name, y, viaDataAttr) => {
    const item = doc.createElement('div');
    item.className = 'sub-reply-item';
    if (viaDataAttr) {
      item.innerHTML = `<div class="sub-user"><span class="sub-reply-user-name" data-user-id="${uid}">${name}</span></div>
        <bili-rich-text><span>楼中楼回复 by ${name}</span></bili-rich-text>`;
    } else {
      item.innerHTML = `<div class="sub-user"><a href="//space.bilibili.com/${uid}" class="sub-reply-user-name">${name}</a></div>
        <bili-rich-text><span>楼中楼回复 by ${name}</span></bili-rich-text>`;
    }
    subList.appendChild(item);
    const nickEl = item.querySelector('.sub-reply-user-name');
    rect(nickEl, 200, y, 100, 16);
    rect(item, 190, y - 4, 700, 40);
    return nickEl;
  };

  const r1 = makeReply(222, '回复者A', 200, false);   // 标准链接
  const r2 = makeReply(222, '回复者A', 245, false);   // 同一用户，另一层楼（不应被合并）
  const r3 = makeReply(333, '回复者B', 290, true);    // 只有 data-user-id，没有 space 链接

  // 再挂一个自带 shadowRoot 的新 Web Component，验证增量发现
  const wc = doc.createElement('bili-comment-reply-renderer');
  wc.id = 'wc-reply';
  const wsr = wc.attachShadow({ mode: 'open' });
  wsr.innerHTML = `<div class="sub-reply-item"><a href="//space.bilibili.com/444" class="user-name">回复者C</a></div>`;
  subList.appendChild(wc);
  rect(wsr.querySelector('.user-name'), 200, 335, 100, 16);
  rect(wc, 190, 330, 700, 40);

  // 等待 MutationObserver + 快速重扫
  await new Promise((r) => setTimeout(r, 700));

  const recs = Array.from(rt.targets.values());
  const byUid = (u) => recs.filter((x) => x.uid === u);
  assert(byUid('222').length === 2, '同一用户在楼中楼的两条回复各有一个标记入口，实际 ' + byUid('222').length);
  assert(byUid('222').every((x) => x.a.className === 'sub-reply-user-name'), '两条回复都锚定在昵称上');
  assert(byUid('333').length === 1, 'data-user-id 形式的昵称（无 space 链接）也能识别');
  assert(byUid('444').length === 1, '新展开且自带 shadowRoot 的回复组件被发现（增量 shadow 缓存）');
  assert(rt.shadowRoots().indexOf(wsr) !== -1, '新 Web Component 的 shadowRoot 已增量加入缓存');
  assert(rt.targets.size === 5, '主评论 + 4 条楼中楼共 5 个锚点，实际 ' + rt.targets.size);

  // 每条楼中楼都能点开面板
  const r3Rec = byUid('333')[0];
  r3Rec.box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const p = doc.querySelector('.rt-panel');
  assert(!!p, '楼中楼标记可点开面板');
  assert(/评论/.test(p.querySelector('.rt-ctx').textContent), '楼中楼按评论场景留痕');
  p.querySelector('.rt-input').value = '楼中楼测试';
  Array.from(p.querySelectorAll('.rt-btn')).find((b) => b.textContent === '添加').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const saved = JSON.parse(mem['ReplicantTag_store_v1']);
  assert(!!saved.users['333'] && saved.users['333'].nickname === '回复者B', '楼中楼标记成功保存（昵称来自 data-user-id 元素）');

  // 相邻楼中楼不合并
  assert(rt.rectNear({ left: 200, top: 200, right: 300, bottom: 216, width: 100, height: 16 },
                     { left: 200, top: 245, right: 300, bottom: 261, width: 100, height: 16 }) === false,
         '上下相邻的两条楼中楼不会被误判为同一处');
  // 但头像+昵称仍应合并
  assert(rt.rectNear({ left: 100, top: 300, right: 148, bottom: 348, width: 48, height: 48 },
                     { left: 160, top: 300, right: 250, bottom: 316, width: 90, height: 16 }, true) === true,
         '头像↔昵称配对时仍宽松合并');
  assert(rt.rectNear({ left: 100, top: 300, right: 148, bottom: 348, width: 48, height: 48 },
                     { left: 160, top: 300, right: 250, bottom: 316, width: 90, height: 16 }, false) === true,
         '几何上是头像+昵称组合时，即便未显式允许也合并（不依赖 isAvatar 布尔）');
  const rowA = { left: 200, top: 200, right: 300, bottom: 220, width: 100, height: 20 };
  const rowB = { left: 200, top: 224, right: 300, bottom: 244, width: 100, height: 20 };
  assert(rt.rectNear(rowA, rowB, false) === false, '等高的楼中楼相邻两行不合并');
  assert(rt.rectNear(rowA, rowB, true) === false, '即便显式允许，中心差 24px 的两行也不合并');

  // 收起楼中楼后锚点清理
  subList.innerHTML = '';
  // 删除节点没有新增，走节流间隔（1.5s），故等待时间需覆盖
  await new Promise((r) => setTimeout(r, 1900));
  assert(rt.targets.size === 1, '收起楼中楼后锚点被清理，只剩主评论，实际 ' + rt.targets.size);
}

/* ==================================================================== */
/*  场景 F：全屏 / 网页全屏 —— 标记不得盖在视频画面上                      */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>全屏测试 - 哔哩哔哩</title></head><body>
  <div class="bpx-player-container" id="player"></div>
  <div id="comment"><bili-comment id="f1"></bili-comment><bili-comment id="f2"></bili-comment><bili-comment id="f3"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem, menus } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // 播放器矩形可动态切换：普通播放页只占上半部分；网页全屏时铺满视口
  let playerRect = { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600 };
  const player = doc.getElementById('player');
  player.getBoundingClientRect = () => Object.assign({ toJSON() { return this; } }, playerRect);

  const ys = [700, 750, 800];
  ys.forEach((y, i) => {
    const el = doc.getElementById('f' + (i + 1));
    const sr = el.attachShadow({ mode: 'open' });
    sr.innerHTML = `<div class="comment-wrap">
      <div class="user-info"><a href="//space.bilibili.com/${900 + i}" class="user-name">观众${i}</a><span class="level">Lv3</span></div>
      <bili-rich-text><span>评论${i}</span></bili-rich-text>
    </div>`;
    rect(sr.querySelector('.user-name'), 200, y, 90, 16);
    rect(sr.querySelector('.level'), 295, y, 30, 16);
    rect(el, 90, y - 10, 900, 60);
  });

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const overlay = doc.getElementById('rt-overlay');
  const boxes = () => Array.from(overlay.querySelectorAll('.rt-box'));
  const visibleCount = () => boxes().filter((b) => b.style.display !== 'none').length;

  console.log('--- 场景 F：全屏 / 网页全屏 ---');
  assert(rt.targets.size === 3, '识别出 3 个评论锚点，实际 ' + rt.targets.size);
  assert(visibleCount() === 3, '普通播放页：播放器下方的评论标记正常显示，实际 ' + visibleCount());
  assert(rt.isFullscreenAPI() === false, '未进入真全屏');
  assert(rt.playerRects(1440, 900).length === 0, '普通播放页：播放器不被误判为全屏禁区');

  // === 网页全屏：B站用 CSS 把播放器铺满视口，并给 html 加 class ===
  playerRect = { x: 0, y: 0, left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 };
  doc.documentElement.classList.add('player-mode-widescreen');
  rt.invalidatePlayerEls();
  rt.layout();
  assert(visibleCount() === 0, '网页全屏：所有落在视频上的标记被隐藏，实际可见 ' + visibleCount());
  assert(overlay.style.display !== 'none', '网页全屏时浮层本身仍在（只是逐个标记隐藏）');

  // === 退出网页全屏：标记自动恢复 ===
  playerRect = { x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600 };
  doc.documentElement.classList.remove('player-mode-widescreen');
  rt.invalidatePlayerEls();
  rt.layout();
  assert(visibleCount() === 3, '退出网页全屏后标记全部恢复，实际 ' + visibleCount());

  // === 真全屏（Fullscreen API）：整个浮层收起 ===
  let fsEl = doc.getElementById('player');
  Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get: () => fsEl });
  assert(rt.isFullscreenAPI() === true, '检测到 Fullscreen API 全屏');
  rt.layout();
  assert(overlay.style.display === 'none', '真全屏时整个浮层隐藏');
  assert(boxes().length === 3, '真全屏时标记框仍在 DOM 中，靠父级 display:none 整体隐藏');

  // 退出真全屏：fullscreenchange 事件应触发重排并恢复
  fsEl = null;
  doc.dispatchEvent(new window.Event('fullscreenchange'));
  await new Promise((r) => setTimeout(r, 60));
  assert(rt.isFullscreenAPI() === false, '退出全屏后状态复位');
  assert(overlay.style.display !== 'none', 'fullscreenchange 后浮层恢复');
  assert(visibleCount() === 3, '退出真全屏后标记全部恢复，实际 ' + visibleCount());

  // 隐藏优先级：隐身模式与全屏互不冲突
  const toggle = menus.find((m) => /Alt\+Shift\+M/.test(m[0]) && !/removed/.test(m[0]));
  assert(!!toggle, '显示/隐藏菜单仍可用');
  toggle[1]();
  assert(overlay.style.display === 'none', '隐身模式依然隐藏全部');
  toggle[1]();
  assert(overlay.style.display !== 'none', '再次切换恢复');
}

/* ==================================================================== */
/*  场景 G：昵称兜底 / 标记入口兜底                                        */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>兜底测试 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">兜底测试</h1></div>
  <div id="comment">
    <bili-comment id="g1"></bili-comment>
    <bili-comment id="g2"></bili-comment>
    <bili-comment id="g3"></bili-comment>
    <div id="g4" class="odd-wrapper"></div>
    <bili-comment id="g5"></bili-comment>
    <bili-comment id="g6"></bili-comment>
  </div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // g1：昵称异步渲染 —— 首次扫描时 span 里还没有文字
  const g1 = doc.getElementById('g1');
  const s1 = g1.attachShadow({ mode: 'open' });
  s1.innerHTML = `<div class="comment-wrap">
    <div class="user-info"><a href="//space.bilibili.com/7001" class="user-name" id="g1-name"></a><span class="level">Lv4</span></div>
    <bili-rich-text><span>异步昵称评论</span></bili-rich-text>
  </div>`;
  rect(s1.querySelector('.user-name'), 160, 100, 90, 16);
  rect(s1.querySelector('.level'), 255, 100, 30, 16);
  rect(g1, 90, 90, 900, 100);

  // g2：只有头像链接，昵称在兄弟 span 里（没有同 UID 的昵称链接）
  const g2 = doc.getElementById('g2');
  const s2 = g2.attachShadow({ mode: 'open' });
  s2.innerHTML = `<div class="comment-wrap">
    <div class="user-info">
      <a href="//space.bilibili.com/7002" class="bili-avatar"><img alt="头像老哥"></a>
      <span class="user-name">头像老哥</span>
    </div>
    <bili-rich-text><span>只有头像链接</span></bili-rich-text>
  </div>`;
  rect(s2.querySelector('.bili-avatar'), 100, 200, 48, 48);
  rect(s2.querySelector('.user-name'), 160, 200, 90, 16);
  rect(g2, 90, 190, 900, 100);

  // g3：UID 挂在祖先容器，昵称元素自身既无 href 也无 data-*
  const g3 = doc.getElementById('g3');
  const s3 = g3.attachShadow({ mode: 'open' });
  s3.innerHTML = `<div class="comment-wrap">
    <div class="reply-item" data-user-id="7003">
      <span class="user-name">祖先UID用户</span>
    </div>
    <bili-rich-text><span>UID 在祖先上</span></bili-rich-text>
  </div>`;
  rect(s3.querySelector('.user-name'), 160, 300, 90, 16);
  rect(g3, 90, 290, 900, 100);

  // g4：容器类名完全不含 comment / reply 关键词（classifyLoose 最终兜底）
  const g4 = doc.getElementById('g4');
  const s4 = g4.attachShadow({ mode: 'open' });
  s4.innerHTML = `<div class="odd-wrapper"><a href="//space.bilibili.com/7004" class="user-name">冷门容器用户</a></div>`;
  rect(s4.querySelector('.user-name'), 160, 400, 90, 16);
  rect(g4, 90, 390, 900, 100);

  // g5：昵称元素自身宽高为 0（display:contents 类场景），父容器才有尺寸
  const g5 = doc.getElementById('g5');
  const s5 = g5.attachShadow({ mode: 'open' });
  s5.innerHTML = `<div class="comment-wrap"><div class="user-info"><a href="//space.bilibili.com/7005" class="user-name">零尺寸昵称</a></div></div>`;
  rect(s5.querySelector('.user-name'), 160, 500, 0, 0);
  rect(s5.querySelector('.user-info'), 150, 495, 200, 30);
  rect(g5, 90, 490, 900, 100);

  // g6：只有头像链接、页面上也取不到昵称，靠「已保存过的用户昵称」回填
  const g6 = doc.getElementById('g6');
  const s6 = g6.attachShadow({ mode: 'open' });
  s6.innerHTML = `<div class="comment-wrap"><a href="//space.bilibili.com/7006" class="bili-avatar"><img></a></div>`;
  rect(s6.querySelector('.bili-avatar'), 100, 600, 48, 48);
  rect(g6, 90, 590, 900, 100);
  window.GM_setValue('ReplicantTag_store_v1', JSON.stringify({
    users: { '7006': { nickname: '历史记录里的昵称', tags: ['老标记'], items: [] } },
    tagLib: [], settings: { stealth: false, enabled: true, dim: false, offset: { x: 0, y: 0 } }, rev: 0,
  }));

  // g4 移出评论区大容器，才能真正走到 classifyLoose 的 user 兜底
  doc.body.appendChild(g4);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  console.log('--- 场景 G：昵称 / 入口兜底 ---');
  const byUid = (u) => Array.from(rt.targets.values()).filter((x) => x.uid === u);

  // === 入口兜底：5 类「以前会漏」的结构都要有锚点 ===
  assert(byUid('7001').length === 1, '异步昵称（初始无文字）仍有标记入口');
  assert(byUid('7002').length === 1, '只有头像链接、无昵称链接时仍有标记入口');
  assert(byUid('7003').length === 1, 'UID 只在祖先容器上时仍能识别并给入口');
  assert(byUid('7004').length === 1, '容器类名不含 comment/reply 时走通用 user 兜底，仍有入口');
  assert(byUid('7005').length === 1, '昵称元素自身零尺寸时借父容器矩形，仍有入口');

  // === 昵称兜底 ===
  assert(byUid('7002')[0].nick === '头像老哥', '头像链接从兄弟 name 元素拿到昵称: ' + byUid('7002')[0].nick);
  assert(byUid('7003')[0].nick === '祖先UID用户', '祖先 UID 场景昵称正确: ' + byUid('7003')[0].nick);
  assert(byUid('7004')[0].nick === '冷门容器用户', '通用 user 场景昵称正确');
  assert(byUid('7004')[0].scene === 'user', '通用兜底场景标记为 user');
  assert(byUid('7005')[0].nick === '零尺寸昵称', '零尺寸锚点昵称正确');

  // === 关键回归：空昵称绝不缓存，文字后出现要能补上 ===
  assert(byUid('7001')[0].nick === '', '首次扫描时昵称确实为空（模拟异步渲染）');
  s1.getElementById('g1-name').textContent = '后来才出现的昵称';
  rt.scan();
  assert(byUid('7001')[0].nick === '后来才出现的昵称',
         '昵称异步出现后重扫能补上（空结果未缓存）: ' + byUid('7001')[0].nick);

  // === 已保存用户的昵称回填：当前锚点取不到文字时，从存储里补 ===
  const r6 = byUid('7006')[0];
  assert(!!r6, '仅有头像的锚点被识别');
  assert(r6.nick === '历史记录里的昵称', '从已保存用户记录回填昵称: ' + r6.nick);
  r6.box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const p6 = doc.querySelector('.rt-panel');
  assert(!!p6 && /历史记录里的昵称/.test(p6.textContent), '仅有头像的锚点点开面板显示正确昵称');
  assert(/老标记/.test(p6.textContent), '该用户的历史标记也正常显示');
}

/* ==================================================================== */
/*  场景 H：动态 / 关注下拉框内不显示标记                                  */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>下拉框测试 - 哔哩哔哩</title></head><body>
  <div id="bili-header-container">
    <div class="bili-header__bar">
      <div class="right-entry">
        <div class="right-entry__outside">动态</div>
        <div class="right-entry__panel dynamic-panel" id="dyn-panel">
          <a href="//space.bilibili.com/8001" class="user-name" id="dyn-user">动态里的UP</a>
        </div>
      </div>
      <div class="right-entry">
        <div class="right-entry__outside">关注</div>
        <div class="right-entry__panel follow-panel" id="fol-panel">
          <a href="//space.bilibili.com/8002" class="user-name" id="fol-user">关注列表UP</a>
        </div>
      </div>
      <bili-header-dropdown id="shadow-dd"></bili-header-dropdown>
    </div>
  </div>
  <!-- 通过 portal 挂到 body 下的显式动态面板（不在 header 树内） -->
  <div class="dynamic-panel" id="portal-panel">
    <a href="//space.bilibili.com/8004" class="user-name" id="portal-user">传送面板UP</a>
  </div>
  <div id="comment"><bili-comment id="h-normal"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { menus } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // header 内自定义组件，用户链接在 shadowRoot 里（验证 ancestors 跨 shadow boundary）
  const dd = doc.getElementById('shadow-dd');
  const dsr = dd.attachShadow({ mode: 'open' });
  dsr.innerHTML = `<div class="header-dropdown"><a href="//space.bilibili.com/8003" class="user-name" id="shadow-user">组件里的UP</a></div>`;
  const shadowUser = dsr.getElementById('shadow-user');

  const normal = doc.getElementById('h-normal');
  const nsr = normal.attachShadow({ mode: 'open' });
  nsr.innerHTML = `<div class="comment-wrap">
    <div class="user-info"><a href="//space.bilibili.com/8005" class="user-name">正常观众</a><span class="level">Lv3</span></div>
    <bili-rich-text><span>正常评论</span></bili-rich-text>
  </div>`;

  const mkRect = (el, x, y, w, h) => rect(el, x, y, w, h);
  mkRect(doc.getElementById('dyn-user'), 300, 60, 90, 16);
  mkRect(doc.getElementById('dyn-panel'), 280, 40, 300, 200);
  mkRect(doc.getElementById('fol-user'), 300, 60, 90, 16);
  mkRect(doc.getElementById('fol-panel'), 280, 40, 300, 200);
  mkRect(shadowUser, 300, 60, 90, 16);
  mkRect(dd, 280, 40, 300, 200);
  mkRect(doc.getElementById('portal-user'), 300, 60, 90, 16);
  mkRect(doc.getElementById('portal-panel'), 280, 40, 300, 200);
  mkRect(nsr.querySelector('.user-name'), 160, 400, 90, 16);
  mkRect(nsr.querySelector('.level'), 255, 400, 30, 16);
  mkRect(normal, 90, 390, 900, 100);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  console.log('--- 场景 H：动态 / 关注下拉框 ---');
  const has = (u) => Array.from(rt.targets.values()).some((x) => x.uid === u);

  // 判定函数本身
  assert(rt.isInDropdown(doc.getElementById('dyn-user')) === true, '动态下拉内的用户被判定为下拉框');
  assert(rt.isInDropdown(doc.getElementById('fol-user')) === true, '关注下拉内的用户被判定为下拉框');
  assert(rt.isInDropdown(shadowUser) === true, 'shadowRoot 内的下拉用户也能跨边界判定');
  assert(rt.isInDropdown(doc.getElementById('portal-user')) === true, 'portal 到 body 的显式动态面板同样被排除');
  assert(rt.isInDropdown(nsr.querySelector('.user-name')) === false, '正常评论区用户不被误判');

  // 默认：下拉框内无标记，正常评论区有
  assert(!has('8001'), '动态下拉里的 UP 不显示标记');
  assert(!has('8002'), '关注下拉里的 UP 不显示标记');
  assert(!has('8003'), 'header 自定义组件下拉里的 UP 不显示标记');
  assert(!has('8004'), 'portal 动态面板里的 UP 不显示标记');
  assert(has('8005'), '正常评论区用户的标记照常显示');
  assert(rt.targets.size === 1, '全页只剩 1 个正常锚点，实际 ' + rt.targets.size);

  // 菜单显示当前状态
  const ddMenu = () => menus.filter((m) => m[0] && /^下拉框内不显示标记/.test(m[0]) && !/removed/.test(m[0])).pop();
  assert(!!ddMenu(), '菜单里有下拉框开关');
  assert(/开（当前不显示）/.test(ddMenu()[0]), '默认状态显示「开（当前不显示）」: ' + ddMenu()[0]);
  assert(rt.dropdownLabel().indexOf('当前不显示') !== -1, 'dropdownLabel 反映默认状态');

  // 关掉规则：下拉框里的锚点应恢复
  rt.toggleDropdown();
  assert(rt.store().settings.hideDropdown === false, '开关写入设置');
  assert(/关（当前显示）/.test(ddMenu()[0]), '切换后菜单显示「关（当前显示）」');
  assert(has('8001') && has('8002') && has('8003') && has('8004'), '关闭规则后下拉框内锚点全部恢复');
  assert(has('8005'), '正常评论区锚点不受影响');

  // 再打开：立即清理，且不残留浮层框
  rt.toggleDropdown();
  assert(rt.store().settings.hideDropdown === true, '开关切回');
  assert(rt.targets.size === 1, '重新开启后下拉框锚点被立即清理，实际 ' + rt.targets.size);
  const overlay = doc.getElementById('rt-overlay');
  const stale = Array.from(overlay.querySelectorAll('.rt-box')).filter((b) => /动态里的UP|关注列表UP|组件里的UP|传送面板UP/.test(b.textContent)).length;
  assert(stale === 0, '下拉框对应的浮层框已移除，无残留，实际 ' + stale);
}

/* ==================================================================== */
/*  场景 I：标签管理 —— 常用排序 / 改名 / 合并                             */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>标签管理测试 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">标签管理测试</h1></div>
  <div id="comment"><bili-comment id="i1"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // 预置数据：搬运 3 人 / 广告号 2 人 / 干货 1 人 / 历史标签 0 人
  const u = (uid, nick, tags, itemTags) => ({
    uid, nickname: nick, tags, items: itemTags ? [{ id: 'it' + uid, type: 'comment', tags: itemTags, content: '留痕', at: 1 }] : [],
    createdAt: 1, updatedAt: 1,
  });
  window.GM_setValue('ReplicantTag_store_v1', JSON.stringify({
    users: {
      '901': u('901', '甲', ['搬运', '广告号'], ['搬运']),
      '902': u('902', '乙', ['搬运']),
      '903': u('903', '丙', ['搬运', '干货'], ['搬运', '干货']),
      '904': u('904', '丁', ['广告号']),
    },
    tagLib: ['历史标签', '干货', '广告号', '搬运'],
    settings: { stealth: false, enabled: true, dim: false, hideDropdown: true, offset: { x: 0, y: 0 } }, rev: 0,
  }));

  const el = doc.getElementById('i1');
  const sr = el.attachShadow({ mode: 'open' });
  sr.innerHTML = `<div class="comment-wrap">
    <div class="user-info"><a href="//space.bilibili.com/901" class="user-name">甲</a><span class="level">Lv3</span></div>
    <bili-rich-text><span>测试评论</span></bili-rich-text>
  </div>`;
  rect(sr.querySelector('.user-name'), 160, 100, 90, 16);
  rect(sr.querySelector('.level'), 255, 100, 30, 16);
  rect(el, 90, 90, 900, 100);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  console.log('--- 场景 I：标签管理 ---');
  const stats = () => rt.tagStats();
  const names = () => stats().map((x) => x.name);
  const stored = () => JSON.parse(mem['ReplicantTag_store_v1']);

  // === 常用度排序 ===
  assert(names().join(',') === '搬运,广告号,干货,历史标签', '按使用人数降序: ' + names().join(','));
  assert(stats()[0].users === 3 && stats()[0].uses === 5, '搬运 3 人 / 5 次（含留痕）: ' + JSON.stringify(stats()[0]));
  assert(stats()[1].users === 2, '广告号 2 人');
  assert(stats()[2].users === 1 && stats()[2].uses === 2, '干货 1 人 / 2 次（含 1 次留痕）');
  assert(stats()[3].users === 0, '历史标签未使用排最后');
  assert(rt.sortedTagLib()[0] === '搬运', 'sortedTagLib 首位是最常用的搬运');

  // === 下拉候选按常用优先 ===
  rt.targets.forEach((rec) => { if (rec.box) { rec.box.querySelector('.rt-mini').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); } });
  const panel = doc.querySelector('.rt-panel:not(.rt-panel--mgr)');
  assert(!!panel, '打开标记面板');
  const input = panel.querySelector('.rt-input');
  input.dispatchEvent(new window.Event('focus'));
  const dropNames = Array.from(panel.querySelectorAll('.rt-drop-item .rt-drop-name')).map((x) => x.textContent);
  assert(dropNames.join(',') === '搬运,广告号,干货,历史标签', '下拉候选常用优先: ' + dropNames.join(','));
  assert(/3 人/.test(panel.querySelector('.rt-drop-count').textContent), '候选项显示使用人数');
  // 关键词过滤仍生效
  input.value = '干';
  input.dispatchEvent(new window.Event('input'));
  const filtered = Array.from(panel.querySelectorAll('.rt-drop-item .rt-drop-name')).map((x) => x.textContent);
  assert(filtered.join(',') === '干货', '下拉支持关键词过滤: ' + filtered.join(','));
  doc.dispatchEvent(new window.MouseEvent('keydown', { bubbles: true, key: 'Escape' }));

  // === 改名（全局） ===
  rt.renameTag('广告号', '营销号');
  assert(names()[1] === '营销号', '改名后标签名变化，仍按频次排在第二: ' + names().join(','));
  assert(stored().users['901'].tags.join(',') === '搬运,营销号', '用户 901 的标签已更新');
  assert(stored().users['904'].tags.join(',') === '营销号', '用户 904 的标签已更新');
  assert(stored().tagLib.indexOf('广告号') === -1 && stored().tagLib.indexOf('营销号') !== -1, '标签库已更新，旧名不残留');
  assert(stored().users['901'].items[0].tags.join(',') === '搬运', '无关留痕未被改动');

  // === 合并（目标已存在，需去重） ===
  rt.renameTag('干货', '搬运');
  assert(names().join(',') === '搬运,营销号,历史标签', '合并后干货消失: ' + names().join(','));
  assert(stats()[0].users === 3, '合并后搬运仍是 3 人（丙已有搬运，不重复计数）');
  assert(stats()[0].uses === 5, '干货引用与搬运共存处被去重，次数不虚增: ' + stats()[0].uses);
  assert(stored().users['903'].tags.join(',') === '搬运', '用户 903 的标签去重为 [搬运]: ' + stored().users['903'].tags.join(','));
  assert(stored().users['903'].items[0].tags.join(',') === '搬运', '留痕里的标签也合并去重');
  assert(stored().tagLib.indexOf('干货') === -1, '标签库不含被合并的干货');

  // === 合并到新名称 ===
  rt.renameTag('营销号', '推广号');
  assert(names().join(',') === '搬运,推广号,历史标签', '合并到新名称同样生效');

  // === 全局删除 ===
  const n = rt.deleteTagGlobally('历史标签');
  assert(n === 0 && names().join(',') === '搬运,推广号', '未使用标签可被清理，不影响用户数据');

  // === 管理面板 UI ===
  rt.openManager();
  const mgr = doc.querySelector('.rt-panel--mgr');
  assert(!!mgr, '管理面板打开');
  const tabs = Array.from(mgr.querySelectorAll('.rt-tab')).map((x) => x.textContent);
  assert(tabs.join(',') === '用户列表,标签管理', '新增标签管理 Tab: ' + tabs.join(','));
  const tagTab = mgr.querySelectorAll('.rt-tab')[1];
  tagTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const rows = () => Array.from(mgr.querySelectorAll('.rt-tagrow'));
  const rowNames = () => rows().map((r) => r.querySelector('.rt-tag-t').textContent);
  assert(rowNames().join(',') === '搬运,推广号', '标签页默认常用优先: ' + rowNames().join(','));
  assert(/3 人/.test(rows()[0].querySelector('.rt-tagcount').textContent), '标签行显示使用人数');
  assert(rows()[0].querySelectorAll('.rt-btn').length === 3, '每行有改名 / 合并 / 删除');

  // 排序切换
  const sortBtn = Array.from(mgr.querySelectorAll('.rt-btn')).find((b) => /^排序：/.test(b.textContent));
  assert(!!sortBtn, '有排序切换按钮');
  sortBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert(sortBtn.textContent === '排序：按名称', '切换为按名称排序');
  sortBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  // UI 改名：点「改名」→ 行内输入 → 确定
  const btns = Array.from(rows()[0].querySelectorAll('.rt-btn'));
  btns[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const edit = mgr.querySelector('.rt-edit');
  assert(!!edit && edit.value === '搬运', '改名行内输入框预填原名: ' + (edit && edit.value));
  edit.value = '转载';
  Array.from(rows()[0].querySelectorAll('.rt-btn')).find((b) => b.textContent === '确定')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert(names()[0] === '转载', 'UI 改名已写入存储: ' + names().join(','));
  assert(stored().users['901'].tags.indexOf('转载') !== -1, 'UI 改名同步到用户标签');

  // UI 合并：点「合并」→ 选目标 → 确定
  Array.from(rows()[0].querySelectorAll('.rt-btn'))[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const sel = mgr.querySelector('.rt-select');
  assert(!!sel, '合并行内出现目标选择框');
  const opts = Array.from(sel.querySelectorAll('option')).map((o) => o.value);
  assert(opts.indexOf('推广号') !== -1, '目标列表包含其他标签: ' + opts.join(','));
  sel.value = '推广号';
  Array.from(rows()[0].querySelectorAll('.rt-btn')).find((b) => b.textContent === '确定')
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert(names().join(',') === '推广号', 'UI 合并后只剩一个标签: ' + names().join(','));
  assert(stats()[0].users === 4, '合并后推广号覆盖 4 位用户（901 重合处去重）: ' + stats()[0].users);
  assert(rowNames().join(',') === '推广号', '面板列表同步刷新');
}

/* ==================================================================== */
/*  场景 J：楼中楼复现 —— 误判下拉 / 紧凑行合并 / 异步渲染                */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>楼中楼复现 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">楼中楼复现</h1></div>
  <div id="comment"><bili-comment id="j-root"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  const root = doc.getElementById('j-root');
  const sr = root.attachShadow({ mode: 'open' });
  // 评论项里带 <header>、以及"更多操作"popover 类名：模拟 B站真实结构
  sr.innerHTML = `<div class="reply-item">
    <header class="comment-header" role="menu">
      <a href="//space.bilibili.com/6001" class="user-name">楼主</a>
    </header>
    <div class="sub-reply-list" id="j-sub"></div>
  </div>`;
  rect(sr.querySelector('.user-name'), 160, 100, 90, 16);
  rect(root, 90, 90, 900, 400);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));
  const rt = window.__rt;
  console.log('--- 场景 J：楼中楼复现 ---');
  assert(rt.isInDropdown(sr.querySelector('.user-name')) === false,
         '评论区里带 header/role=menu 的结构不被误判为顶部下拉框');
  assert(Array.from(rt.targets.values()).some((x) => x.uid === '6001'),
         '楼主标记正常显示（下拉框规则不再误伤评论区）');

  // 展开 3 条紧凑楼中楼，其中 2 条同 UID
  const sub = sr.getElementById('j-sub');
  const mk = (uid, name, y) => {
    const d = doc.createElement('div');
    d.className = 'sub-reply-item';
    d.innerHTML = `<span class="sub-reply-user-name" data-user-id="${uid}">${name}</span>`;
    sub.appendChild(d);
    rect(d.querySelector('.sub-reply-user-name'), 200, y, 100, 20);
    rect(d, 190, y - 2, 700, 24);
  };
  mk(6011, 'A1', 200);
  mk(6011, 'A2', 224);   // 同一 UID，紧凑相邻两行
  mk(6012, 'B1', 248);
  // 楼中楼容器恰好带「动态」相关类名：评论区优先应压过显式下拉排除
  const dyn = doc.createElement('div');
  dyn.className = 'sub-reply-item dynamic-list';
  dyn.innerHTML = `<span class="sub-reply-user-name" data-user-id="6014">动态类名用户</span>`;
  sub.appendChild(dyn);
  rect(dyn.querySelector('.sub-reply-user-name'), 200, 272, 100, 20);
  rect(dyn, 190, 270, 700, 24);

  await new Promise((r) => setTimeout(r, 1000));
  const recs = Array.from(rt.targets.values());
  const byUid = (u) => recs.filter((x) => x.uid === u);
  assert(byUid('6011').length === 2, '同 UID 的紧凑相邻楼中楼应有 2 个入口，实际 ' + byUid('6011').length);
  assert(byUid('6012').length === 1, '另一用户应有 1 个入口，实际 ' + byUid('6012').length);
  assert(byUid('6014').length === 1, '带 dynamic-list 类名的楼中楼仍显示标记（评论区优先）');
  assert(rt.isInDropdown(dyn.querySelector('.sub-reply-user-name')) === false,
         '评论区优先压过显式动态面板排除');

  // 异步渲染：先插骨架，稍后才插入昵称元素
  const late = doc.createElement('div');
  late.className = 'sub-reply-item';
  sub.appendChild(late);
  await new Promise((r) => setTimeout(r, 300));
  late.innerHTML = `<span class="sub-reply-user-name" data-user-id="6013">晚到昵称</span>`;
  rect(late.querySelector('.sub-reply-user-name'), 200, 280, 100, 20);
  rect(late, 190, 278, 700, 24);
  await new Promise((r) => setTimeout(r, 600));
  const lateRec = Array.from(rt.targets.values()).filter((x) => x.uid === '6013');
  assert(lateRec.length === 1, '异步渲染的楼中楼昵称应出现标记入口，实际 ' + lateRec.length);
}

/* ==================================================================== */
/*  场景 K：主楼（根评论）头像 + 昵称 —— 不得重复显示两遍                  */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>主楼重复测试 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">主楼重复测试</h1></div>
  <div id="comment"><bili-comment id="k-root"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  const root = doc.getElementById('k-root');
  const sr = root.attachShadow({ mode: 'open' });
  // 昵称链接内含 <svg> 等级图标：isAvatarLink 会把昵称也判成"头像"，
  // 于是上一版依赖 isAvatar 配对的宽松合并失效。
  sr.innerHTML = `<div class="reply-item">
    <div class="user-info">
      <a href="//space.bilibili.com/6101" class="bili-avatar"><img></a>
      <a href="//space.bilibili.com/6101" class="user-name">主楼老哥<svg></svg></a>
      <span class="level">Lv6</span>
    </div>
    <bili-rich-text><span>主楼评论内容</span></bili-rich-text>
    <div class="sub-reply-list" id="k-sub"></div>
  </div>`;
  rect(sr.querySelector('.bili-avatar'), 100, 100, 48, 48);
  rect(sr.querySelector('.user-name'), 160, 100, 100, 16);
  rect(sr.querySelector('.level'), 265, 100, 30, 16);
  rect(root, 90, 90, 900, 400);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));
  const rt = window.__rt;
  console.log('--- 场景 K：主楼重复 ---');
  const recs = () => Array.from(rt.targets.values());
  console.log('    DIAG 6101 anchors =', recs().filter((x) => x.uid === '6101').length,
              ' avatarFlags =', recs().filter((x) => x.uid === '6101').map((x) => x.isAvatar));

  // 展开两条楼中楼，验证修复不影响紧凑行
  const sub = sr.getElementById('k-sub');
  const mk = (uid, name, y) => {
    const d = doc.createElement('div');
    d.className = 'sub-reply-item';
    d.innerHTML = `<span class="sub-reply-user-name" data-user-id="${uid}">${name}</span><span class="level">Lv2</span>`;
    sub.appendChild(d);
    rect(d.querySelector('.sub-reply-user-name'), 200, y, 100, 20);
    rect(d.querySelector('.level'), 305, y, 26, 16);
    rect(d, 190, y - 2, 700, 24);
  };
  mk(6101, '主楼老哥', 210);   // 同一 UID，楼中楼里再回一条
  mk(6102, '路人', 234);
  await new Promise((r) => setTimeout(r, 1000));

  const main = recs().filter((x) => x.uid === '6101');
  console.log('    DIAG after expand 6101 =', main.length, ' total =', recs().length);
  assert(main.length === 2, '主楼 1 个 + 楼中楼 1 个，共 2 个入口（不是主楼重复两遍），实际 ' + main.length);

  const overlay = doc.getElementById('rt-overlay');
  const visibleBoxes = () => Array.from(overlay.querySelectorAll('.rt-box')).filter((b) => b.style.display !== 'none');
  const mainBoxes = visibleBoxes().filter((b) => b.textContent.indexOf('主楼老哥') !== -1 || b.getAttribute('data-uid') === '6101');
  console.log('    DIAG visible boxes =', visibleBoxes().length,
              ' transforms =', visibleBoxes().map((b) => b.style.transform).join(' | '));
  assert(visibleBoxes().length === 3, '主楼 1 个 + 楼中楼 2 个可见标记，同坐标去重未误伤，实际 ' + visibleBoxes().length);
  const keys = visibleBoxes().map((b) => b.style.transform);
  assert(new Set(keys).size === keys.length, '可见标记坐标互不相同，无重叠重复');
}

/* ==================================================================== */
/*  场景 L：打开的图片 / 视频查看器 —— 标记不得遮挡画面                    */
/* ==================================================================== */
{
  const html = `<!doctype html><html><head><title>查看器测试 - 哔哩哔哩</title></head><body>
  <div class="video-info"><h1 class="video-title">查看器测试</h1></div>
  <div class="bpx-player-container" id="l-player"></div>
  <div id="comment"><bili-comment id="l-cmt"></bili-comment></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', pretendToBeVisual: true, runScripts: 'outside-only' });
  const { window } = dom; const doc = window.document;
  const { mem } = stubGM(window);
  window.innerWidth = 1440; window.innerHeight = 900;

  // 普通播放页内嵌播放器：覆盖视口中心且很大，但不该被当成"打开"的查看器
  rect(doc.getElementById('l-player'), 0, 0, 1000, 600);

  const cmt = doc.getElementById('l-cmt');
  const sr = cmt.attachShadow({ mode: 'open' });
  sr.innerHTML = `<div class="comment-wrap">
    <div class="user-info"><a href="//space.bilibili.com/6201" class="user-name">观众甲</a><span class="level">Lv4</span></div>
    <bili-rich-text><span>查看器测试评论</span></bili-rich-text>
  </div>`;
  rect(sr.querySelector('.user-name'), 160, 700, 90, 16);
  rect(sr.querySelector('.level'), 255, 700, 30, 16);
  rect(cmt, 90, 690, 900, 100);

  await new Promise((r) => setTimeout(r, 80));
  window.eval(src);
  await new Promise((r) => setTimeout(r, 80));

  const rt = window.__rt;
  const overlay = doc.getElementById('rt-overlay');
  const vis = () => Array.from(overlay.querySelectorAll('.rt-box')).filter((b) => b.style.display !== 'none').length;
  console.log('--- 场景 L：图片 / 视频查看器 ---');
  assert(rt.mediaViewerOpen(1440, 900) === false, '普通播放页内嵌播放器不被误判为查看器');
  assert(overlay.style.display !== 'none', '初始浮层正常显示');
  assert(vis() === 1, '评论区标记正常可见，实际 ' + vis());
  assert(rt.targets.size === 1, '锚点数量正确');

  // === 打开图片查看器（light DOM 模态层） ===
  const viewer = doc.createElement('div');
  viewer.className = 'bili-image-viewer';
  viewer.setAttribute('style', 'position:fixed;left:0;top:0;width:100%;height:100%');
  viewer.innerHTML = '<img>';
  doc.body.appendChild(viewer);
  rect(viewer, 0, 0, 1440, 900);
  await new Promise((r) => setTimeout(r, 150));
  assert(rt.mediaViewerOpen(1440, 900) === true, '检测到图片查看器已打开');
  assert(overlay.style.display === 'none', '图片查看器打开时浮层整体收起，不遮挡画面');
  assert(rt.targets.size === 1, '收起浮层不清理锚点，数据保留');

  // === 关闭查看器：自动恢复 ===
  viewer.remove();
  rt.invalidateViewerCache();
  await new Promise((r) => setTimeout(r, 150));
  assert(rt.mediaViewerOpen(1440, 900) === false, '查看器关闭后状态复位');
  assert(overlay.style.display !== 'none', '查看器关闭后浮层恢复');
  assert(vis() === 1, '标记重新可见，实际 ' + vis());

  // === 视频浮层：role=dialog 且位于 shadowRoot 内 ===
  const wc = doc.createElement('bili-video-modal');
  doc.body.appendChild(wc);
  const wsr = wc.attachShadow({ mode: 'open' });
  wsr.innerHTML = '<div role="dialog"><video></video></div>';
  const dlg = wsr.querySelector('[role="dialog"]');
  rect(dlg, 0, 0, 1440, 900);
  rect(wc, 0, 0, 1440, 900);
  rt.invalidateViewerCache();
  await new Promise((r) => setTimeout(r, 150));
  assert(rt.shadowRoots().indexOf(wsr) !== -1, '新组件的 shadowRoot 被增量发现');
  assert(rt.mediaViewerOpen(1440, 900) === true, 'shadowRoot 内的视频模态层也能检测到');
  assert(overlay.style.display === 'none', '视频浮层打开时标记不遮挡');

  wc.remove();
  rt.invalidateViewerCache();
  await new Promise((r) => setTimeout(r, 150));
  assert(overlay.style.display !== 'none', '视频浮层关闭后恢复');

  // === 隐藏态的模态容器不算（rect 为 0） ===
  const hiddenDlg = doc.createElement('div');
  hiddenDlg.setAttribute('aria-modal', 'true');
  hiddenDlg.setAttribute('style', 'display:none');
  doc.body.appendChild(hiddenDlg);
  rt.invalidateViewerCache();
  assert(rt.mediaViewerOpen(1440, 900) === false, '隐藏的模态容器不误触发收起');
  assert(overlay.style.display !== 'none', '隐藏模态框时标记照常显示');
  hiddenDlg.remove();

  // === body 类名变化（B站查看器常加 no-scroll）不应误伤 ===
  doc.body.className = 'no-scroll';
  rt.invalidateViewerCache();
  await new Promise((r) => setTimeout(r, 120));
  assert(overlay.style.display !== 'none', '仅 body 类名变化不误收起浮层');
  doc.body.className = '';

  // === 预置节点靠 style 切换显隐（无 DOM 插入，MutationObserver 收不到） ===
  const preset = doc.createElement('div');
  preset.className = 'image-preview';
  preset.setAttribute('style', 'display:none');
  doc.body.appendChild(preset);
  rect(preset, 0, 0, 1440, 900);
  rt.invalidateViewerCache();
  assert(rt.mediaViewerOpen(1440, 900) === false, '预置查看器隐藏时状态为关');
  preset.setAttribute('style', 'display:block;position:fixed;left:0;top:0;width:100%;height:100%');
  await new Promise((r) => setTimeout(r, 700)); // 等轮询周期
  assert(rt.mediaViewerOpen(1440, 900) === true, '纯 style 切换也能被轮询检测到');
  assert(overlay.style.display === 'none', '预置查看器显示后浮层收起');
  preset.setAttribute('style', 'display:none');
  await new Promise((r) => setTimeout(r, 700));
  assert(overlay.style.display !== 'none', '预置查看器再次隐藏后浮层恢复');
  preset.remove();

  // === 全屏与查看器逻辑互不冲突 ===
  let fsEl = doc.getElementById('l-player');
  Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get: () => fsEl });
  rt.layout();
  assert(overlay.style.display === 'none', '真全屏仍整体收起');
  fsEl = null;
  rt.layout();
  assert(overlay.style.display !== 'none', '退出真全屏后恢复');
  assert(vis() === 1, '回归：最终标记正常可见');
}

console.log(fails ? ('\nFAILED: ' + fails) : '\nALL PASS');
process.exit(fails ? 1 : 0);
})();
