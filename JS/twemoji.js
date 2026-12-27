// Optional presentation enhancement: the parser and the SVG assets used by this page are served locally.
const TWEMOJI_SCRIPT = new URL('./vendor/twemoji.min.js', import.meta.url).href;
const TWEMOJI_ASSETS = new URL('../assets/twemoji/', import.meta.url).href;
const SKIP_EMOJI = 'script, style, noscript, textarea, input, select, option, code, pre, .twemoji-native-fallback';

// Twemoji 14.0.2, CC BY 4.0 (see THIRD-PARTY-NOTICES.md).
// Bundle the additions so older static asset directories cannot leave blank rows.
const bundled = new Map([
  ['1f428', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iIzk5QUFCNSIgZD0iTTM2IDEzLjUzM0MzNiA4Ljg2NyAzMi44NjYgNyAyOSA3Yy0xLjYyMSAwLTMuMjg1LjM1NC00LjY3NiAxLjAyN0MyMi41MjMgNi43OTggMjAuNDA1IDYuMDYyIDE4IDYuMDYycy00LjUyMy43MzYtNi4zMjQgMS45NjVDMTAuMjg1IDcuMzU0IDguNjIxIDcgNyA3Yy0zLjg2NiAwLTcgMS44NjctNyA2LjUzMyAwIDMuODQ0IDIuMTI4IDYuNDE3IDUuMDM4IDcuMjA2LS4wNDMuNTM2LS4wNjggMS4wNzMtLjA2OCAxLjYxMSAwIDUuNzI5IDQuNTIgNy42NzUgOC41ODEgOC4zMjZDMTQuNjQ5IDMxLjQ4NyAxNi4yMzIgMzIgMTggMzJzMy4zNTEtLjUxMyA0LjQ0OS0xLjMyM2M0LjA2Mi0uNjUxIDguNTgxLTIuNTk3IDguNTgxLTguMzI2IDAtLjUzOC0uMDI1LTEuMDc1LS4wNjgtMS42MTEgMi45MS0uNzkgNS4wMzgtMy4zNjMgNS4wMzgtNy4yMDd6Ii8+PHBhdGggZmlsbD0iIzY2NzU3RiIgZD0iTTkuNTU0IDkuODU0QzkuMjM2IDkuODIxIDguOTE3IDkuOCA4LjYgOS44IDUuNTA3IDkuOCAzIDExLjI5MyAzIDE1LjAyNmMwIDIuMTU0LjgzOCAzLjgwOCAyLjEzOCA0LjgyNC40NzMtMy43OTcgMi4wMDUtNy40MTYgNC40MTYtOS45OTZ6TTI3LjQgOS44Yy0uMzE3IDAtLjYzNy4wMjEtLjk1NS4wNTQgMi40MTIgMi41OCAzLjk0MyA2LjE5OSA0LjQxNiA5Ljk5N0MzMi4xNjIgMTguODM0IDMzIDE3LjE4MSAzMyAxNS4wMjZjMC0zLjczMy0yLjUwNy01LjIyNi01LjYtNS4yMjZ6Ii8+PHBhdGggZmlsbD0iIzI5MkYzMyIgZD0iTTIxLjcyOCAyNC44MDdDMjEuNzI4IDI4LjE1MiAyMCAyOSAxOCAyOXMtMy43MjctLjg0OC0zLjcyNy00LjE5M2MwLTMuMzQ1IDEuNzI3LTYuMDU3IDMuNzI3LTYuMDU3czMuNzI4IDIuNzEyIDMuNzI4IDYuMDU3eiIvPjxjaXJjbGUgZmlsbD0iIzI5MkYzMyIgY3g9IjEyLjUiIGN5PSIxOS44NzUiIHI9IjEuNSIvPjxjaXJjbGUgZmlsbD0iIzI5MkYzMyIgY3g9IjIzLjUiIGN5PSIxOS44NzUiIHI9IjEuNSIvPjwvc3ZnPg=='],
  ['1f43f', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iI0FENzQzRCIgZD0iTTM1LjQzMiAyMi43NzNjLS4xOTUuODU4LS42MzggMS43NzMtMS4wMjIgMi4xNTkgMS4zOTktNC40MTggMS4zOTktOS4xMTEtMi4yNS0xMS4xNjcuMTEyIDEuMTA3LS4xMSAxLjY5MS0uMjY1IDIuMTUzLS4yMS0yLjIxOS0uNTc4LTMuNzQ0LTIuMTU4LTQuOTI3LTEuODItMS4zNjMtMi42MTEtLjQ1Mi0uNzM2IDMuNzY1IDIuMiA0Ljk0NSAxLjQ3NSA4LjYwMy44MjcgMTEuMjE2LS4wMzguMTU0LS4wOC4yOS0uMTIuNDM5LjgwNC01Ljc2NS0uOTg5LTExLjcyMi02LjgyNS0xNC45MTUtMi45ODktMS42MzYtNS4yMTEtMS44NTItNS4zMjktMy4wMzctLjEzNS0xLjM3Ny0xLjIxOC0zLjY5OC0zLjgxMS01LjMyNy40NDQtMS4zMDktLjQ4NS0yLjc4Ny0xLjExNy0yLjg0MS0uNjMxLS4wNTQtMi4wMjQgMS4wMzktMi4xNiAyLjUyOC00LjY5NCAxLjM5OS05LjQ5MiA3LjIxOS05LjM0NSA4LjM5Ny4xNDggMS4xNzcuMzQxIDIuNjM4IDYuNTcgMy42NTYgMS4xMDQuMTggMy45OTUgMS44MzUgNC40IDUuNzc5LjQ1NiA0LjQ0IDIuMjc2IDguMDU0IDQuNzEyIDExLjIxNmgtMS43M2MtNC4xMzIgMC00LjEzMiA0LjEzMi0xLjM3NyA0LjEzMmgxMC45MjhsLS4wMDItLjAwMmMuMzYtLjAwMy43ODgtLjAyOSAxLjMwNC0uMDg1IDYuOTMxLS42MTIgMTAuNzkyLTcuMzQ5IDkuNTA2LTEzLjEzOXoiLz48cGF0aCBmaWxsPSIjRDk5RTgyIiBkPSJNMTEuMzI1IDE1LjI3OWMzLjI1OC0uMDkgNC41MjQtNi4wNDktLjY4Mi02LjgyLS4xMjItMS4wNzctLjc2My0yLjYxNC0yLjI1Ny0yLjcyNC0yLjM0OC0uMTczLTUuMjk0IDIuMTE2LTYuMDk5IDcuNDc4Ljg4MS42MDEgMi40NjcgMS4xOCA1LjQwNSAxLjY2MSAxLjEwNC4xOCAzLjk5NSAxLjgzNSA0LjQgNS43NzkuNTMxIDUuMTc0IDIuOTE0IDkuMjI0IDUuOTY2IDEyLjc0Ny45MDMtLjk0IDEuNjM2LTIuMzI1IDIuMDI4LTQuMjg1IDEuMzc4LTYuODg2LTcuMzg0LTEyLjQ1OC04Ljc2MS0xMy44MzZ6Ii8+PGNpcmNsZSBmaWxsPSIjMjkyRjMzIiBjeD0iNy42OTIiIGN5PSI5LjQ1OSIgcj0iMS4zNzciLz48cGF0aCBmaWxsPSIjNjYyMTEzIiBkPSJNMjEuMjU0IDEzLjU2NGM0LjA2NSAzLjM0MSA2LjE1OCA3LjI5NiA1LjQwMiAxMi4zNy0uMzE4IDIuMTQzLjgzIDIuOTMzIDEuNjg4LjkwMi41OTktMS40MjMuOTM2LTkuODg3LTYuMDUtMTQuMzExLTEuODU5LTEuMTc3LTEuOTYxLjI4NC0xLjA0IDEuMDM5eiIvPjxwYXRoIGZpbGw9IiNBRDc0M0QiIGQ9Ik0xMy4yMzQgMTkuNjc2Yy0xLjI0My0xLjI0My00Ljk3IDAtNi4yMTEtMi40ODgtLjc4Ni0xLjU3Mi0zLjcyOCAxLjI0NS0yLjQ4NSAzLjczNCAxLjI0MiAyLjQ4MyA0Ljk2OSAyLjQ4MyA3LjQ1NCAxLjI0MiAyLjQ4NS0xLjI0MiAxLjI0Mi0yLjQ4OCAxLjI0Mi0yLjQ4OHoiLz48cGF0aCBmaWxsPSIjNjYyMTEzIiBkPSJNNi4yNiAyMC4xNDZjLjMwNCAxLjQ5LS4zODMgNC4yOTUtMS44NzQgNC42LTEuNDkuMzA0LTMuMjItMi4wMDctMy41MjQtMy40OTYtLjMwNC0xLjQ5LjY1OC0yLjk0NyAyLjE0Ny0zLjI1MyAxLjQ5Mi0uMzA1IDIuOTQ2LjY1OSAzLjI1MSAyLjE0OXoiLz48cGF0aCBmaWxsPSIjQUQ3NDNEIiBkPSJNMTMuOTA3IDIxLjM3NWMtMS42MzUtMS4wNjItNS4zODggMS4xNDgtNy4zMDktMS4yNTktMS4yMTUtMS41MjMtMy43NTMgMi4yMDktMS44MzIgNC42MTUgMS45MjEgMi40MDUgNS45NjIgMS41NDMgOC4zNjgtLjM3OCAyLjQwNy0xLjkyLjc3My0yLjk3OC43NzMtMi45Nzh6Ii8+PC9zdmc+'],
  ['1f418', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iIzk5QUFCNSIgZD0iTTM0LjQ1MyAxNS41NzNjLS44NjQtNy4zLTUuNzI5LTEwLjQ0Ny0xMy45My0xMC40NDctLjM5MSAwLS43NjMuMDE3LTEuMTM5LjAzMS0uMDEzLS4wMS0uMDIyLS4wMjEtLjAzNS0uMDMxQzE0LjY1NSAxLjYwNSA0LjA5MSAyLjc3OSAxLjc0NSA2LjNjLTMuMjU1IDQuODgzLTEuMTc0IDIyLjMgMCAyNC42NDYgMS4xNzMgMi4zNSA0LjY5NCAzLjUyMSA1Ljg2OCAyLjM1IDEuMTc0LTEuMTc2IDAtMS4xNzYtMS4xNzMtMy41MjEtLjg1LTEuNzAxLS40NjYtNS44NTkuMjU1LTguNDcxLjAyOC4xNjguMDY4LjMyMi4xLjQ4Ni4zOSAyLjg3MSAxLjk5MyA3LjQxMiAxLjk5MyA5Ljc0NCAwIDMuNTY0IDIuMTAyIDQuMTA3IDQuNjk0IDQuMTA3IDIuNTkzIDAgNC42OTUtLjU0MyA0LjY5NS00LjEwNyAwLS4yNC0uMDA4LS40NjMtLjAxMi0uNjk1Ljc1Ny4wNjQgMS41MzUuMTA3IDIuMzU5LjEwNy40OTcgMCAuOTc3LS4wMTYgMS40NDgtLjAzOS0uMDA0LjIwOS0uMDEzLjQxLS4wMTMuNjI3IDAgMy41NjQgMi4xMDMgNC4xMDcgNC42OTQgNC4xMDcgMi41OTMgMCA0LjY5NS0uNTQzIDQuNjk1LTQuMTA3IDAtMS44MDEgMS4xOTItNC42MjUgMi4wMzktNi45ODIuMTU5LS4zNTQuMjkxLS43MzIuNDItMS4xMTcuMTE4IDEuMzA3LjE5MyAyLjcwNi4xOTMgNC4yMDYgMCAuNTUzLjQ0NyAxIDEgMXMxLS40NDcgMS0xYzAtNS4xNTMtLjc3MS05LjI0OC0xLjU0Ny0xMi4wNjh6Ii8+PHBhdGggZmlsbD0iIzY2NzU3RiIgZD0iTTE5LjM1IDUuMTI2UzIzIDEwLjY0MSAyMCAxNS42NDFjLTMgNS03LjgzOCA1LTExIDUtMiAwLTEgMiAwIDIgMS40MTQgMCA4LjM5NSAxLjIxMSAxMi02IDMtNi0xLjY1LTExLjUxNS0xLjY1LTExLjUxNXoiLz48Y2lyY2xlIGZpbGw9IiMyOTJGMzMiIGN4PSI2LjUiIGN5PSIxNC4xNDEiIHI9IjEuNSIvPjwvc3ZnPg=='],
  ['1f999', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iI0MxNjk0RiIgZD0iTTYuNzU1IDIuMjQ2Yy0uNDQzLS4zNjgtMS4wNS0uOTc2LTEuNjI5LTEuMjk5LS40OTctLjI3Ny0uMjQ3LjkxOC4xNzMgMS4zOTEuNDIxLjQ3MyAxLjgyNCAxLjM0MiAyLjQ1NSAxLjgxNS42MzEuNDczLjkzNi4zOTguMzE1LS40NzMtLjY0OS0uOTExLTEuMzE0LTEuNDM0LTEuMzE0LTEuNDM0eiIvPjxwYXRoIGZpbGw9IiNEOTlFODIiIGQ9Ik04LjE5MS43MzZjLjMyOC4zMzkuNzM1IDIuMzk0LjczNSAyLjM5NHMxLjI4Mi4wOTIgMi40MDcuNzg2YzQuNSAyLjc3NiAyLjU0MiA5LjU0MiAzLjk0NCAxMS4xMDIuNDMyLjQ4IDkuNjgxLTEuNjQzIDE0LjIyMi41NDQgMy44NDQgMS44NTIgMy4wODMgNC42NDYgNC4wODMgNS4yNzEuNzU4LjQ3NC0yIDEuMjUtMi41NzgtMi4zMTMtLjUwNiAxMS4xNDctMS4wNzIgMTMuODY3LTEuNjcyIDE2LjM1NC0uMzM5IDEuNDA2LTEuOTc5IDEuNjAxLTEuNzkyLS4zMzMuMS0xLjAyNy40NjMtNy4yMjMtLjU4My04Ljc5Mi0uNzUtMS4xMjUtNC43MDggMi40MTctMTEuNzA3IDEuNzczLS40ODUgNC4yNzYtMS4wOTcgNy4xMzYtMS4yNzIgNy41MTktLjU2MiAxLjIyOS0xLjg2MyAxLjIxOC0xLjY3Ni0uMDA5LjE4Ny0xLjIyOC40NDctNC45NDktLjg4NC05LjAxLTUuNjI2LTMuOTgtMS42MjYtMTQuMTg5LTMuMjUzLTE2LjE0Ni0uMzYyLS40MzUtMi42NDctLjk4MS0zLjMxNC0xLjA0OC0uNjY2LS4wNjctMS4yNjUtLjE3Mi0xLjY2NC0uMjM5LS40LS4wNjctLjk5NC0xLjc3Ni0uOTI3LTIuMjQycy4zOTQtLjYyMyAxLjI2LS45NTYuOTg4LS4yMjIuOTQyLS43MjhjLS4wOTctMS4wNTIgMi4xODMtMS43NzQgMy40ODEtMS42NDUtLjEzMy0uMTMzLTEuMDgtMS43ODYtMS4zNTQtMi4zOTMtLjM1LS43NzQgMS4wNjgtLjQ0MiAxLjYwMi4xMTF6Ii8+PHBhdGggZmlsbD0iI0MxNjk0RiIgZD0iTTIuOTAxIDYuMjQxYy4wNjguMzQyLS4zOTQuMzk0LS4zMTUuNjkuMDc5LjI5Ni41MzYgMS4yNTYuOTUgMS4xNTcuNDE0LS4wOTkuOTA5LS4wNy4yMjQuMjU5LS41MjIuMjUtLjg0Ny4wMTItLjg0Ny4wMTJzLS43NzItMS40NzMtLjY5My0xLjg5NGMuMDgtLjQxOS42NjEtLjMyMi42ODEtLjIyNHoiLz48cGF0aCBmaWxsPSIjMjkyRjMzIiBkPSJNNy41OCA0LjgwNWMwIC40MDUtLjMyOC43MzMtLjczMy43MzNzLS43MzItLjMyOC0uNzMyLS43MzNjMC0uNDA1LjM2Ny0uMzEuNzcyLS4zMXMuNjkzLS4wOTUuNjkzLjMxek0yLjIyIDYuMTQ2Yy4wNjItLjQ2MiAxLjU0LS4zMzUgMS4wMDUuMTM4LS4zMzUuMjk2LTEuMTA0LjU5MS0xLjAwNS0uMTM4eiIvPjxwYXRoIGZpbGw9IiNDMTY5NEYiIGQ9Ik03LjQ3My44NDZjLjQ5Ny4xMjkgMS4xMDUgMi4yODEuOTA5IDIuMzExLS4yNTYuMDQtMS41MTctMi40NjgtLjkwOS0yLjMxMXptMi40NzIgNS44NDZzMS4wMDkgMS4zMjQuMjUyIDIuMjY5Yy0uNzU2Ljk0Ni0yLjMzMy42My0yLjMzMy42M3MxLjUxMy0uNDQxIDEuODkxLTEuMTk4Yy4zNzktLjc1NS4xOS0xLjcwMS4xOS0xLjcwMXoiLz48L3N2Zz4='],
  ['2665', 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNiAzNiI+PHBhdGggZmlsbD0iI0JFMTkzMSIgZD0iTTIuMDY3IDExLjMxOUMyLjA2NyAyLjUyMSAxNC4yNTEtLjc0IDE4IDkuNDQ1IDIxLjc0OS0uNzQxIDMzLjkzMyAyLjUyIDMzLjkzMyAxMS4zMTkgMzMuOTMzIDIwLjg3OSAxOCAzMyAxOCAzM1MyLjA2NyAyMC44NzkgMi4wNjcgMTEuMzE5eiIvPjwvc3ZnPg=='],
]);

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
      callback: id => bundled.get(id) || `${TWEMOJI_ASSETS}svg/${id}.svg`,
      attributes: () => ({ draggable: 'false', loading: 'eager' }),
    });
  } catch (_) {
    return;
  }
  if (!holder.querySelector('img.twemoji')) return;

  for (const image of holder.querySelectorAll('img.twemoji')) {
    // The library's default error handler reinserts bare text, which the
    // mutation observer would otherwise parse again indefinitely.
    image.onerror = null;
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
script.onload = () => {
  if (window.twemoji && document.body) startTwemoji(window.twemoji);
};
// An unreachable script leaves the page's original emoji text untouched.
script.onerror = () => {};
document.head.append(script);
