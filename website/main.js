'use strict';
const one = (q, root = document) => root.querySelector(q);
const all = (q, root = document) => [...root.querySelectorAll(q)];
const $ = (id) => document.getElementById(id);
const icons = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const scenarios = [
  {
    title: '群里交代的事，私聊提醒你',
    text: '指定会话里出现「今天四点前发一下海报」，Dot 找出待办，下午三点半在本人微信收到提醒。',
    app: '微信',
    group: '周末读书会 <small>(8)</small>',
    time: '15:30',
    contact: 0,
    mac: [
      ['time', '14:18'],
      ['book', '周六读书会还在老地方。', '书页'],
      ['me', '好，我来准备海报。'],
      ['tree', '今天四点前发一下海报吧。', '小芒'],
    ],
    phone: [
      ['time', '14:20'],
      ['robot', '待办建议 · 发送读书会海报\\n今天 16:00 前完成，15:30 提醒。'],
      ['time', '15:30'],
      ['robot', '到时提醒 · 发送读书会海报\\n截止时间 16:00'],
    ],
  },
  {
    title: '只用一句指令，也能设提醒',
    text: '向配对的 ClawBot 发 /remind 1 整理读书会资料，Mac 在本机计时。一分钟后，提醒回到同一段私聊。',
    app: '微信',
    group: '微信 ClawBot',
    time: '15:21',
    contact: 1,
    mac: [
      ['time', '15:20'],
      ['me', '/remind 1 整理读书会资料'],
      ['robot', '已记录 · 整理读书会资料\\n提醒时间 15:21'],
      ['time', '15:21'],
      ['robot', '到时提醒 · 整理读书会资料'],
    ],
    phone: [
      ['time', '15:20'],
      ['me', '/remind 1 整理读书会资料'],
      ['robot', '已记录 · 整理读书会资料\\n提醒时间 15:21'],
      ['time', '15:21'],
      ['robot', '到时提醒 · 整理读书会资料'],
    ],
  },
  {
    title: '离开电脑，也能收到 Dot 的进展',
    text: '在功能设置里开启 Dot 消息同步，刷新插件并向 Dot 确认同步说明。需要同步普通问答时，还要打开对应选项。',
    app: 'ChatGPT',
    group: '我的 Dot',
    time: '16:08',
    mode: 'agent',
    mac: [
      ['time', '15:50'],
      ['me', '书单整理好后告诉我一声。'],
      ['spark', '好，整理完就告诉你。'],
      ['time', '16:08'],
      ['spark', '周末书单整理好了。选了三本短篇小说，附上了每本的讨论题。'],
    ],
    phone: [
      ['time', '16:08'],
      ['robot', 'Dot 结果 · 周末书单整理好了。选了三本短篇小说，附上了每本的讨论题。'],
      ['me', '收到，我晚点看。'],
    ],
  },
  {
    title: '重要邮件，也能在微信里提醒',
    text: '开启后每 15 分钟只读查信。Mac 把筛出的事项类别和时间交给 Dot。入队 5 分钟仍无决定，本机就补发一条提醒。',
    app: '邮件',
    group: '收件箱 <small class="mail-label">只读</small>',
    time: '14:05',
    mode: 'mail',
    mac: [
      ['time', '今天 13:55'],
      [
        'mail',
        '期末考试安排已公布\\n\\n本学期期末考试安排已发布，请同学们查阅最新安排，提前做好准备。',
        '教学通知',
      ],
    ],
    phone: [
      ['time', '14:05'],
      ['robot', '本机补发 · QQ邮箱\\n请查看考试安排。'],
    ],
  },
];
function messages(items) {
  return items
    .map(([avatar, body, name], idx) => {
      if (avatar === 'time') return `<time>${body}</time>`;
      const self = avatar === 'me';
      const picture = self || avatar === 'tree' ? '' : icons(avatar);
      const content = body.split('\\n').join('<br>');
      return `<div style="--n:${idx}" class="line ${self ? 'mine' : ''}"><span class="av ${self ? 'person' : avatar}">${picture}</span><div>${name ? '<small>' + name + '</small>' : ''}<div class="bubble">${content}</div></div></div>`;
    })
    .join('');
}
function setupTabs(group, choose) {
  const tabs = all('[role=tab]', $(group));
  const select = (i, focus = false) => {
    tabs.forEach((el, k) => {
      el.setAttribute('aria-selected', String(i === k));
      el.tabIndex = i === k ? 0 : -1;
    });
    if (focus) tabs[i].focus({ preventScroll: true });
    choose(i);
  };
  tabs.forEach((el, i) => {
    el.addEventListener('click', () => select(i));
    el.addEventListener('keydown', (e) => {
      const target = {
        ArrowLeft: (i + tabs.length - 1) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[e.key];
      if (target == null) return;
      e.preventDefault();
      select(target, true);
    });
  });
  return select;
}
let index = 0,
  playing = false,
  raf = 0,
  t0 = 0,
  advancing = false,
  progress = 0;
const stage = one('.stage'),
  playback = $('playback');
const sidebar = one('.rolodex'),
  normal = sidebar.innerHTML;
function renderScene(i) {
  if (!advancing) {
    pause();
    progress = 0;
    draw();
  }
  index = i;
  const scene = scenarios[i];
  stage.dataset.scene = String(i);
  $('appname').textContent = scene.app;
  $('phoneclock').textContent = scene.time;
  one('.systembar div:last-child').lastChild.nodeValue = ' 周五 ' + scene.time;
  $('talk').innerHTML = messages(scene.mac);
  $('thread').innerHTML = messages(scene.phone);
  one('.chat-title span').innerHTML = scene.group;
  if (scene.mode) {
    let options =
      scene.mode === 'agent'
        ? ['我的 Dot', '新对话', '周末读书会', '读书笔记', '书单整理']
        : ['收件箱', '已加星标', '草稿箱', '已发送', '归档'];
    sidebar.innerHTML =
      `<div class="search"><span>${icons('magnify')}搜索</span></div>` +
      options
        .map(
          (x, n) =>
            `<div class="folder-line ${!n ? 'current' : ''}">${icons(n ? 'folder' : scene.mode === 'agent' ? 'spark' : 'mail')}${x}</div>`,
        )
        .join('');
  } else {
    sidebar.innerHTML = normal;
    all('.contact', sidebar).forEach((el, k) =>
      el.classList.toggle('selected', k === scene.contact),
    );
    if (scene.contact === 1) {
      one('.contact.selected small').textContent = '[拾事] 到时提醒 · 整理资料';
      one('.contact.selected time').textContent = scene.time;
    }
  }
  $('demotitle').textContent = scene.title;
  $('demodesc').textContent = scene.text;
  $('scene-panel').setAttribute('aria-labelledby', 'scene-' + index);
}
const selectScene = setupTabs('scenes', renderScene);
function draw() {
  one('circle', playback).style.strokeDashoffset = String(100 - progress * 100);
}
function pause() {
  cancelAnimationFrame(raf);
  playing = false;
  playback.classList.remove('playing');
  playback.setAttribute('aria-label', '播放场景演示');
}
const duration = 6700;
function cycle(t) {
  if (!playing) return;
  progress = Math.min(1, Math.max(0, (t - t0) / duration));
  draw();
  if (progress >= 1) {
    if (index === scenarios.length - 1) {
      pause();
      progress = 0;
      draw();
      return;
    }
    advancing = true;
    selectScene(index + 1);
    advancing = false;
    t0 = t;
    progress = 0;
  }
  raf = requestAnimationFrame(cycle);
}
function play() {
  if (playing) {
    pause();
    return;
  }
  if (index === scenarios.length - 1 && !progress) selectScene(0);
  playback.setAttribute('aria-label', '暂停场景演示');
  playback.classList.add('playing');
  playing = true;
  t0 = performance.now() - duration * progress;
  raf = requestAnimationFrame(cycle);
}
selectScene(0);
playback.addEventListener('click', play);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && playing) pause();
  });
  observer.observe($('demo'));
}

// Keep the static poster (including on #video deep links) until a visitor asks to play.
const cover = $('film-cover');
const frame = $('film-frame');
const closeFilm = $('film-close');
function playFilm(seconds = 0) {
  pause();
  const url = new URL('https://player.bilibili.com/player.html');
  url.search = new URLSearchParams({
    bvid: new URL(cover.href).pathname.split('/')[2],
    autoplay: 1,
    muted: 0,
    danmaku: 0,
    t: seconds,
  });
  const player = document.createElement('iframe');
  player.title = '拾事 Shishi · B 站宣传片';
  player.allow = 'autoplay; fullscreen; picture-in-picture';
  player.allowFullscreen = true;
  player.referrerPolicy = 'strict-origin-when-cross-origin';
  player.src = url.href;
  cover.hidden = $('film-note').hidden = true;
  closeFilm.hidden = false;
  frame.replaceChildren(cover, player);
  frame.scrollIntoView({ behavior: reduced.matches ? 'instant' : 'smooth', block: 'center' });
  player.focus({ preventScroll: true });
}
for (const link of [$('watch'), cover]) {
  link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    playFilm();
  });
}
for (const button of all('#chapters button')) {
  button.addEventListener('click', () => playFilm(button.dataset.start));
}
$('chapters').hidden = false;
closeFilm.addEventListener('click', () => {
  frame.replaceChildren(cover);
  cover.hidden = $('film-note').hidden = false;
  closeFilm.hidden = true;
  cover.focus({ preventScroll: true });
});

setupTabs('platforms', (i) => {
  all('.package').forEach((p, n) => (p.hidden = i !== n));
});
const menu = one('.menukey');
function menuState(on) {
  one('.topbar').classList.toggle('is-open', on);
  menu.setAttribute('aria-expanded', String(on));
  menu.setAttribute('aria-label', on ? '关闭导航' : '打开导航');
}
menu.addEventListener('click', () => menuState(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) menuState(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    menuState(false);
    menu.focus();
  }
});
const img = $('panel-img');
const labels = {
  panel: '拾事 Shishi 主面板',
  settings: '可选功能设置',
  permissions: '按应用授权指南',
};
all('.perm').forEach((d) =>
  d.addEventListener('toggle', () => {
    if (!d.open) return;
    for (const other of all('.perm')) if (other !== d) other.open = false;
    const screen = d.dataset.screen;
    img.src = '../docs/media/' + screen + '.png';
    img.alt = labels[screen] + '，模拟数据';
  }),
);
const viewer = $('viewer');
function showMedia(source, caption) {
  pause();
  $('zoomed').src = source;
  $('zoomed').alt = caption;
  $('caption').textContent = caption;
  viewer.showModal();
  document.documentElement.classList.add('locked');
}
one('[data-zoom]').addEventListener('click', () => showMedia(img.src, img.alt));
one('[data-movie]').addEventListener('click', () =>
  showMedia('../docs/media/demo-zh.gif', '读书会提醒全过程 · 虚构聊天，时间已快进'),
);
one('.close').addEventListener('click', () => viewer.close());
viewer.addEventListener('click', (e) => {
  if (e.target === viewer) viewer.close();
});
viewer.addEventListener('close', () => {
  $('zoomed').removeAttribute('src');
  document.documentElement.classList.remove('locked');
});
let toastTimeout;
const copied = new WeakMap();
async function copyText(button) {
  const key = button.dataset.copy,
    value = key === 'release' ? one('.release').href : key;
  const toast = $('toast');
  let success = false;
  try {
    await navigator.clipboard.writeText(value);
    success = true;
  } catch {
    const field = document.createElement('textarea');
    field.value = value;
    field.readOnly = true;
    field.className = 'cliptemp';
    document.body.append(field);
    field.focus();
    field.select();
    try {
      success = document.execCommand('copy');
    } catch {}
    field.remove();
    button.focus({ preventScroll: true });
  }
  if (success) {
    const original = copied.get(button)?.html || button.innerHTML;
    clearTimeout(copied.get(button)?.timer);
    button.innerHTML = icons('check') + '<span>已复制</span>';
    const timer = setTimeout(() => {
      button.innerHTML = original;
      copied.delete(button);
    }, 2100);
    copied.set(button, { html: original, timer });
    toast.textContent = key === 'release' ? '已复制 GitHub 安装页，请在 Mac 上打开' : '命令已复制';
  } else {
    toast.textContent = '请手动复制 ' + value;
  }
  clearTimeout(toastTimeout);
  toast.classList.add('shown');
  toastTimeout = setTimeout(() => toast.classList.remove('shown'), success ? 2450 : 14000);
}
all('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b)));
if (location.hash === '#troubleshoot') $('troubleshoot').open = true;
