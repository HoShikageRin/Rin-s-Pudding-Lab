// Run from any directory: node JS/window.reactions.test.mjs
// Data-URL import keeps this test independent of package.json / browser globals.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./window.reactions.js', import.meta.url), 'utf8');
const reactions = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const {
  windowReactionPool, WINDOW_REACTION_LANGUAGES: languages,
  WINDOW_REACTION_CATEGORIES: categories, WINDOW_REACTION_STYLES: styles,
  WINDOW_REACTION_KAOMOJI: faces, WINDOW_REACTION_PRESETS: presets,
  WINDOW_REACTION_LANGUAGE_FALLBACK: fallback,
} = reactions;
const normalized = text => text.replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
const relevance = {
  fireworks: [/烟花|光/, /煙花|光/, /firework|light/i],
  petals: [/花瓣/, /花瓣/, /petal/i],
  fireflies: [/萤|发光/, /螢|發光/, /firefl|glowing little visitors/i],
  lanterns: [/天灯/, /天燈/, /lantern/i],
  newyear: [/灯笼|金纸/, /燈籠|金紙/, /lantern|gold/i],
  christmas: [/雪|星/, /雪|星/, /snow|star/i],
  valentine: [/爱心|心形|花/, /愛心|心形|花/, /heart|petal/i],
  birthday: [/气球|彩纸/, /氣球|彩紙/, /balloon|confetti/i],
};

test('public keys exactly match all seven emotions, eight programs and three languages', () => {
  assert.deepEqual(categories, ['basic', 'happy', 'fun', 'love', 'sad', 'angry', 'shock']);
  assert.deepEqual(styles, ['fireworks', 'petals', 'fireflies', 'lanterns', 'newyear', 'christmas', 'valentine', 'birthday']);
  assert.deepEqual(languages, ['zh-CN', 'zh-TW', 'en']);
  assert.deepEqual(Object.keys(faces), categories);
  assert.deepEqual(Object.keys(presets), categories);
});

for (const [languageIndex, language] of languages.entries()) {
  for (const cat of categories) {
    test(`${language}/${cat}: 30 substantial unique lines per program, 240 across programs`, () => {
      const allTexts = [];
      for (const style of styles) {
        const pool = windowReactionPool(language, cat, style);
        assert.equal(pool.length, 30);
        assert.equal(new Set(pool.map(item => normalized(item.text))).size, 30);
        assert.equal(new Set(pool.map(item => item.kaomoji)).size, 12);
        for (const item of pool) {
          assert.deepEqual(Object.keys(item).sort(), ['kaomoji', 'text']);
          assert.equal(typeof item.text, 'string');
          assert.ok(item.text.length >= 15);
          assert.match(item.text, relevance[style][languageIndex]);
          assert.ok(faces[cat].includes(item.kaomoji));
          assert.doesNotMatch(item.text, /undefined|null|TODO|fallback/i);
          // Jelly has no limbs or heartbeat. Emotional idioms such as 心情 are fine.
          assert.doesNotMatch(item.text, /心跳|双手|雙手|双脚|雙腳|拍手|鼓掌|握拳|跺脚|跺腳|heartbeat|my hands|my feet|clap|fist/i);
          if (language === 'en') assert.doesNotMatch(item.text, /\p{Script=Han}/u);
        }
        allTexts.push(...pool.map(item => normalized(item.text)));
      }
      assert.equal(new Set(allTexts).size, 240);
    });
  }
}

test('all three authored languages cover every entry without cross-language fallback', () => {
  for (const cat of categories) for (const style of styles) {
    const pools = languages.map(lang => windowReactionPool(lang, cat, style));
    assert.deepEqual(pools.map(pool => pool.length), [30, 30, 30]);
    assert.notDeepEqual(pools[0], pools[1]);
    assert.notDeepEqual(pools[1], pools[2]);
  }
});

test('twelve unique faces per emotion; sadness never borrows a laughing face', () => {
  for (const cat of categories) {
    assert.equal(new Set(faces[cat]).size, 12);
    assert.ok(faces[cat].every(face => typeof face === 'string' && face.length >= 4 && !/[\r\n]/.test(face)));
    assert.ok(Object.isFrozen(faces[cat]));
  }
  for (const face of faces.sad) {
    assert.ok(!faces.happy.includes(face));
    assert.doesNotMatch(face, /▽|≧|♡|♥/);
  }
});

test('preset recommendations exist in emotion.js and belong to the requested category', async () => {
  const emotion = await readFile(new URL('./emotion.js', import.meta.url), 'utf8');
  const presetSection = emotion.slice(emotion.indexOf('export const EXPRESSION_PRESETS = ['));
  const valid = new Map();
  for (const match of presetSection.matchAll(/\{ id: '([^']+)'[^\n]*?cat: '([^']+)'/g)) valid.set(match[1], match[2]);
  assert.ok(valid.size > 30, 'must discover real presets, not eye/mouth option IDs');
  for (const cat of categories) {
    assert.deepEqual(Object.keys(presets[cat]), styles);
    for (const style of styles) {
      assert.ok(presets[cat][style].length > 0);
      for (const id of presets[cat][style]) assert.equal(valid.get(id), cat, `${cat}/${style}: ${id}`);
      assert.ok(Object.isFrozen(presets[cat][style]));
    }
    assert.ok(Object.isFrozen(presets[cat]));
  }
  assert.ok(Object.isFrozen(presets));
});

test('documented language aliases and explicit unknown-language fallback', () => {
  assert.equal(fallback, 'zh-CN');
  for (const lang of ['en-US', 'en_GB', 'EN']) assert.deepEqual(windowReactionPool(lang, 'basic', 'petals'), windowReactionPool('en', 'basic', 'petals'));
  for (const lang of ['zh-Hant', 'zh-HK', 'zh-Hant-TW', 'ZH_TW', 'zh-MO']) assert.deepEqual(windowReactionPool(lang, 'sad', 'lanterns'), windowReactionPool('zh-TW', 'sad', 'lanterns'));
  for (const lang of ['zh-Hans', 'zh-SG', 'fr', '', null, undefined, {}]) assert.deepEqual(windowReactionPool(lang, 'happy', 'fireflies'), windowReactionPool('zh-CN', 'happy', 'fireflies'));
});

test('invalid category or program never silently changes mood or returns inherited keys', () => {
  for (const value of ['', 'bogus', 'constructor', '__proto__', 'toString', null, undefined, {}, [], 1]) {
    assert.deepEqual(windowReactionPool('en', value, 'petals'), []);
    assert.deepEqual(windowReactionPool('en', 'basic', value), []);
  }
});

test('caller mutations cannot contaminate later pools', () => {
  const original = windowReactionPool('en', 'love', 'lanterns');
  const changed = windowReactionPool('en', 'love', 'lanterns');
  assert.notEqual(original, changed);
  assert.notEqual(original[0], changed[0]);
  changed[0].text = 'changed';
  changed[0].kaomoji = 'changed';
  changed.pop();
  assert.deepEqual(windowReactionPool('en', 'love', 'lanterns'), original);
});
