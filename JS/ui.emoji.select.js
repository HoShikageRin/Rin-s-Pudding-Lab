/**
 * Emoji 下拉：原生 <select> 的弹出层是浏览器自己画的，里面塞不进 <img>，
 * 所以表情永远是系统字形，Twemoji 也换不进去。
 * 这里把选择框换成一块自己画的下拉：原来的 <select> 留在 DOM 里（只隐藏显示），
 * 值和 change 事件全部照旧，其它代码不需要知道显示层换了。
 *
 * Twemoji 模块会观察整个 body，列表项里的 emoji 会被自动替换成图片；
 * 万一 CDN 不可用，退回原生 emoji 字形，功能不受影响。
 */
const enhanced = new Set();
let openPanelCloser = null;

function chevron() {
  // 和 style.css 里原生 select 用同一个粉色小箭头，换掉显示层后看起来仍是一套控件。
  const icon = document.createElement('span');
  icon.className = 'emoji-select__chevron';
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function enhanceEmojiSelect(select) {
  if (!select || enhanced.has(select)) return null;
  enhanced.add(select);

  const wrap = document.createElement('div');
  wrap.className = 'emoji-select';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'emoji-select__button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');

  const current = document.createElement('span');
  current.className = 'emoji-select__current';
  button.append(current, chevron());

  const panel = document.createElement('div');
  panel.className = 'emoji-select__panel';
  panel.setAttribute('role', 'listbox');
  panel.hidden = true;

  select.after(wrap);
  wrap.append(button);
  // 挂到 body 上：设置面板的滚动容器会裁掉溢出内容，下拉放进面板里会被切掉一截。
  document.body.append(panel);
  select.classList.add('emoji-select__native');

  const place = () => {
    const rect = button.getBoundingClientRect();
    const gap = 6;
    panel.style.minWidth = `${Math.floor(rect.width)}px`;
    panel.style.maxWidth = `${Math.max(180, Math.min(340, window.innerWidth - 16))}px`;
    panel.style.maxHeight = 'none';
    panel.style.left = '0px';
    panel.style.top = '0px';
    const width = panel.offsetWidth;
    const naturalHeight = panel.scrollHeight;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(340, Math.floor(openUp ? spaceAbove : spaceBelow)));
    panel.style.maxHeight = `${maxHeight}px`;
    const height = Math.min(naturalHeight, maxHeight);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = openUp ? Math.max(8, rect.top - gap - height) : rect.bottom + gap;
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  };

  const items = [];

  const syncCurrent = () => {
    const picked = select.selectedOptions && select.selectedOptions[0];
    current.textContent = picked ? picked.textContent.trim() : '';
  };

  const addOption = (option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'emoji-select__option';
    item.setAttribute('role', 'option');
    item.dataset.value = option.value;
    item.textContent = option.textContent.trim();
    item.addEventListener('click', () => choose(option.value));
    panel.append(item);
    items.push(item);
  };

  const build = () => {
    panel.textContent = '';
    items.length = 0;
    for (const node of select.children) {
      if (node.tagName === 'OPTGROUP') {
        const title = document.createElement('div');
        title.className = 'emoji-select__group';
        title.textContent = node.label;
        panel.append(title);
        for (const option of node.children) addOption(option);
      } else if (node.tagName === 'OPTION') {
        addOption(node);
      }
    }
    syncCurrent();
    mark();
  };

  const mark = () => {
    for (const item of items) {
      const on = item.dataset.value === select.value;
      item.classList.toggle('is-selected', on);
      item.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  };

  const close = () => {
    panel.hidden = true;
    wrap.classList.remove('is-open');
    button.setAttribute('aria-expanded', 'false');
    if (openPanelCloser === close) openPanelCloser = null;
  };

  const choose = (value) => {
    if (select.value !== value) {
      select.value = value;
      // 其它代码都监听原生 select 的 change，这里照原样派发一次。
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    mark();
    syncCurrent();
    close();
    button.focus();
  };

  button.addEventListener('click', () => {
    if (panel.hidden) {
      if (openPanelCloser && openPanelCloser !== close) openPanelCloser();
      openPanelCloser = close;
      build();
      panel.hidden = false;
      wrap.classList.add('is-open');
      button.setAttribute('aria-expanded', 'true');
      place();
      const picked = items.find(item => item.dataset.value === select.value) || items[0];
      picked?.focus({ preventScroll: true });
    } else {
      close();
    }
  });
  window.addEventListener('resize', () => { if (!panel.hidden) place(); });
  window.addEventListener('scroll', (event) => { if (!panel.hidden && event.target !== panel) place(); }, true);

  panel.addEventListener('keydown', (event) => {
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      close();
      button.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[Math.min(items.length - 1, index + 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[Math.max(0, index - 1)]?.focus();
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (!wrap.contains(event.target) && !panel.contains(event.target)) close();
  });

  wrap.__emojiSelect = { build, syncCurrent, mark };
  build();
  return wrap.__emojiSelect;
}

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u;

/** 选项里含 emoji 的 select 才换成自绘下拉；纯文字下拉保持原生外观。 */
export function enhanceEmojiSelects(root = document) {
  for (const select of root.querySelectorAll('select')) {
    if (select.classList.contains('emoji-select__native')) continue;
    const hasEmoji = [...select.options].some(option => EMOJI_RE.test(option.textContent || ''));
    if (hasEmoji) enhanceEmojiSelect(select);
  }
}

/** 语言切换后原生 option 的文案被 i18n 改过，显示层需要照着重建一遍。 */
export function refreshEmojiSelects() {
  enhanceEmojiSelects();
  document.querySelectorAll('.emoji-select').forEach(wrap => wrap.__emojiSelect?.build());
}
