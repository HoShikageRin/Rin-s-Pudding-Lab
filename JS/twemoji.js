// Optional presentation enhancement: native text remains available if either CDN request fails.
const TWEMOJI_SCRIPT = 'https://cdn.jsdelivr.net/npm/twemoji@14.0.2/dist/twemoji.min.js';
const TWEMOJI_ASSETS = 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/';
const SKIP_EMOJI = 'script, style, noscript, textarea, input, select, option, code, pre, .twemoji-native-fallback';

// Avoid native emoji font differences while leaving UI text and form controls untouched.
const style = document.createElement('style');
style.textContent = '.twemoji{height:1em;width:1em;margin:0 .05em;vertical-align:-.12em;display:inline-block}';
document.head.append(style);

function parseTextNode(node, twemoji) {
  if (!node.parentElement || !node.nodeValue || !/[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u.test(node.nodeValue)) return;
  if (node.parentElement.closest(SKIP_EMOJI)) return;

  const holder = document.createElement('span');
  holder.textContent = node.nodeValue;
  try {
    twemoji.parse(holder, {
      base: TWEMOJI_ASSETS,
      folder: 'svg',
      ext: '.svg',
      className: 'twemoji',
      attributes: () => ({ draggable: 'false', loading: 'lazy' }),
    });
  } catch (_) {
    return;
  }
  if (!holder.querySelector('img.twemoji')) return;

  for (const image of holder.querySelectorAll('img.twemoji')) {
    const original = image.alt;
    image.addEventListener('error', () => {
      if (!image.isConnected) return;
      const fallback = document.createElement('span');
      fallback.className = 'twemoji-native-fallback';
      fallback.textContent = original;
      image.replaceWith(fallback);
    }, { once: true });
  }
  node.replaceWith(...holder.childNodes);
}

function parseTree(node, twemoji) {
  if (node.nodeType === Node.TEXT_NODE) {
    parseTextNode(node, twemoji);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.matches(SKIP_EMOJI) || node.closest(SKIP_EMOJI)) return;
  for (const child of [...node.childNodes]) parseTree(child, twemoji);
}

function startTwemoji(twemoji) {
  parseTree(document.body, twemoji);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') parseTree(record.target, twemoji);
      else for (const node of record.addedNodes) parseTree(node, twemoji);
    }
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
}

const script = document.createElement('script');
script.src = TWEMOJI_SCRIPT;
script.async = true;
script.crossOrigin = 'anonymous';
script.onload = () => {
  if (window.twemoji && document.body) startTwemoji(window.twemoji);
};
// An unreachable script leaves the page's original emoji text untouched.
script.onerror = () => {};
document.head.append(script);
