// A one-group letter matcher kept by an older updater. Before expression sprites the official matcher had one group
// (the letter); v2026.11.30.1 replacements read two (id, letter), but 检查更新 replaced only the replacement. SillyTavern
// then hands the replacement the whole letter as the first capture and the match position as the second, and players
// saw a bare number (238604) instead of their letter. The light letter and both loaders must still show the letter,
// every updater must carry an official matcher along, and the controller finishes updates already left half-done.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { build } from '../tools/build_core.mjs';

let chromium;
try { ({ chromium } = createRequire(new URL('../../_tools/shot/package.json', import.meta.url))('playwright-core')); } catch {}
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const catalogSource = await read('source/expr-catalog.js');
const C = vm.runInNewContext(catalogSource + '\nReaderExprCatalog;');
const LEGACY = '/<dream>「?((?:[^<]|<(?!dream\\b|\\/dream>))*?)」?<\\/dream>/g';
const LIGHT = 'b1c5a3f2-1007-4e0a-9d7e-5a1e0c0d1007', FIXED = 'cfc0375e-3c5c-4ea1-8b7b-2093c7df0a11', OLDER = '67cdbb11-48d4-4c04-80d3-8300d24935f7';

// SillyTavern's engine (extensions/regex/engine.js): "$n" is arguments[n] of the replace callback, '' when falsy.
// With one group the second argument after the match is the offset, so "$2" becomes a number.
function regexFromString(input) { const m = /^\/([\s\S]+)\/([dgimsuvy]*)$/.exec(input); return m ? new RegExp(m[1], m[2]) : new RegExp(input); }
function runRule(text, findRegex, replaceString) {
  return text.replace(regexFromString(findRegex), (...args) => replaceString.replace(/\$(\d+)/g, (_, n) => { const value = args[Number(n)]; return value ? String(value) : ''; }));
}

test('the catalog knows the official matchers, old and new, and what an id slot may hold', () => {
  assert.equal(C.findRegex, '/' + C.source + '/gi');
  assert.deepEqual([...C.legacyFindRegexes], [LEGACY]);
  assert.equal(C.isLegacyFind(LEGACY), true);
  assert.equal(C.isLegacyFind(C.findRegex), false);
  assert.equal(C.isOfficialFind(LEGACY), true);
  assert.equal(C.isOfficialFind(C.findRegex), true);
  for (const custom of ['/<dream>([\\s\\S]*?)<\\/dream>/g', LEGACY + 'i', '', null, undefined]) assert.equal(C.isOfficialFind(custom), false, String(custom));
  for (const [slot, want] of [['', true], ['7', true], [' 14 ', true], ['047', true], ['1234', false], ['亲爱的', false], ['12a', false], [null, false]]) assert.equal(C.isExprSlot(slot), want, String(slot));
});

test('the light letter keeps both captures out of attributes, under either matcher', async () => {
  const { rules } = await build();
  const replace = rules[0].replaceString;
  assert.equal((replace.match(/\$\d/g) || []).length, 2, 'the light letter reads exactly the two captures and nothing else');
  const legacy = runRule('前文<dream>亲爱的班的：\n咖啡还热着。</dream>', LEGACY, replace);
  assert.ok(legacy.includes('<template id="dream-letter-expr">亲爱的班的：\n咖啡还热着。</template>'), 'one group: the letter is the first capture');
  assert.ok(legacy.includes('<div class="text-body-royal">2</div>'), 'one group: the body slot gets the match offset');
  assert.ok(legacy.includes('data-dream-expr=""'), 'the root attribute holds no capture');
  const current = runRule('前文<dream=14>「第二封」</dream>', C.findRegex, replace);
  assert.ok(current.includes('<template id="dream-letter-expr">14</template>') && current.includes('<div class="text-body-royal">第二封</div>'));
});

test('the light letter shows the letter, not the match offset, in Chromium', { skip: !chromium || !existsSync(chrome), timeout: 60000 }, async () => {
  const { rules } = await build();
  const html = rules[0].replaceString.replace(/^```html\n/, '').replace(/\n```$/, '');
  const fill = (first, second) => html.replace('$2', () => second).replace('$1', () => first);
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const view = async (first, second) => {
      await page.setContent(fill(first, second), { waitUntil: 'load' });
      return page.evaluate(() => ({
        expr: document.querySelector('.wrapper-v9-fix')?.getAttribute('data-dream-expr'),
        text: document.querySelector('.text-body-royal')?.textContent,
        html: document.querySelector('.text-body-royal')?.innerHTML,
        slot: !!document.getElementById('dream-letter-expr')
      }));
    };
    let seen = await view('亲爱的班的：\n今晚的<b>咖啡</b>还热着，"别着凉"。', '238604');
    assert.equal(seen.text, '亲爱的班的：\n今晚的咖啡还热着，"别着凉"。', 'a one-group matcher still shows the letter');
    assert.ok(seen.html.includes('<b>咖啡</b>'), 'markup in the letter survives');
    assert.equal(seen.expr, '1');
    assert.equal(seen.slot, false, 'the slot is removed once read');
    seen = await view('14', '第二封');
    assert.deepEqual([seen.expr, seen.text, seen.slot], ['14', '第二封', false]);
    seen = await view('', '旧信');
    assert.deepEqual([seen.expr, seen.text], ['1', '旧信']);
    seen = await view('99', '越界的序号');
    assert.deepEqual([seen.expr, seen.text], ['1', '越界的序号'], 'an out-of-range id falls back to 1 and keeps the body');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('both loaders take the letter from the first capture when the matcher has one group', async () => {
  for (const name of ['tools/loader.html', 'tools/fixed-loader.html']) {
    const source = await read(name);
    const line = /^ const slots=.*$/m.exec(source)?.[0];
    assert.ok(line, name + ' defines slots()');
    const template = html => ({ innerHTML: html, content: { textContent: html } });
    const slots = nodes => new Function('$', line + '\nreturn slots;')(id => nodes[id] || null)();
    let got = slots({ 'dream-letter-expr': template('亲爱的<b>班的</b>：'), 'dream-letter-src': template('238604') });
    assert.deepEqual([got.src.innerHTML, got.expr], ['亲爱的<b>班的</b>：', ''], name + ': one group');
    got = slots({ 'dream-letter-expr': template(' 14 '), 'dream-letter-src': template('第二封') });
    assert.deepEqual([got.src.innerHTML, got.expr], ['第二封', '14'], name + ': numbered letter');
    got = slots({ 'dream-letter-expr': template(''), 'dream-letter-src': template('旧信') });
    assert.deepEqual([got.src.innerHTML, got.expr], ['旧信', ''], name + ': letter without an id');
    assert.ok(source.includes('{src,expr}=slots(),letter=src.innerHTML'), name + ' renders from slots()');
    assert.ok(source.includes('plain.textContent=slots().src.content.textContent.trim()'), name + ' falls back to the same letter');
  }
});

/* ---------- updaters ---------- */

const updateSources = await Promise.all(['fixed-release-client', 'regex-update-guard', 'release-updates'].map(name => read('source/' + name + '.js')));
const clone = value => JSON.parse(JSON.stringify(value));
function normalize(r) { return { id: r.id, script_name: r.scriptName, enabled: !r.disabled, run_on_edit: r.runOnEdit, find_regex: r.findRegex, trim_strings: r.trimStrings || [], replace_string: r.replaceString, source: { user_input: r.placement.includes(1), ai_output: r.placement.includes(2), slash_command: r.placement.includes(3), world_info: r.placement.includes(5), reasoning: r.placement.includes(6) }, destination: { display: r.markdownOnly, prompt: r.promptOnly }, min_depth: typeof r.minDepth === 'number' ? r.minDepth : null, max_depth: typeof r.maxDepth === 'number' ? r.maxDepth : null }; }
function denormalize(r) { return { id: r.id, scriptName: r.script_name, disabled: !r.enabled, runOnEdit: r.run_on_edit, findRegex: r.find_regex, trimStrings: r.trim_strings, replaceString: r.replace_string, placement: [['user_input', 1], ['ai_output', 2], ['slash_command', 3], ['world_info', 5], ['reasoning', 6]].filter(([name]) => r.source[name]).map(([, n]) => n), substituteRegex: 0, minDepth: r.min_depth, maxDepth: r.max_depth, markdownOnly: r.destination.display, promptOnly: r.destination.prompt }; }
const rule = (id, scriptName, findRegex, replaceString, extra = {}) => ({ id, scriptName, disabled: false, runOnEdit: true, findRegex, trimStrings: [], replaceString, placement: [2], substituteRegex: 0, minDepth: null, maxDepth: 10, markdownOnly: true, promptOnly: false, ...extra });
const TWO_GROUPS = '<!-- READER_LIGHT_VERSION:2026.11.30.1 --><template id="dream-letter-expr">$1</template><div class="text-body-royal">$2</div>ReaderLetter';
const ONE_GROUP = '<!-- READER_LIGHT_VERSION:2026.11.25.1 --><div class="text-body-royal">$1</div>ReaderLetter';

function tavern({ global = [], character = [], helperVersion = '4.9.3', catalog = true } = {}) {
  const ctx = { characterId: 0, characters: [{ avatar: 'test.png', data: { extensions: { regex_scripts: character } } }], extensionSettings: { regex: global }, chatCompletionSettings: { extensions: { regex_scripts: [] } }, getPresetManager: () => ({ getSelectedPresetName: () => 'test preset' }), mainApi: 'openai' };
  const state = { writes: [], ctx, store: new Map() };
  const list = option => option.type === 'global' ? ctx.extensionSettings.regex : option.type === 'character' ? ctx.characters[ctx.characterId].data.extensions.regex_scripts : ctx.chatCompletionSettings.extensions.regex_scripts;
  const helper = { getTavernHelperVersion: () => helperVersion, getTavernRegexes: option => clone(list(option)).map(normalize),
    replaceTavernRegexes: (array, option) => { state.writes.push({ array: clone(array), option: clone(option) }); list(option).splice(0, Infinity, ...array.map(denormalize)); return Promise.resolve(); } };
  const sandbox = { console, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, DataView, AbortController, setTimeout, clearTimeout, URL, Blob, Response, crypto: webcrypto, TavernHelper: helper, SillyTavern: { getContext: () => ctx },
    localStorage: { getItem: key => state.store.get(key) ?? null, setItem: (key, value) => state.store.set(key, value), removeItem: key => state.store.delete(key) } };
  sandbox.window = sandbox.parent = sandbox.top = sandbox;
  vm.createContext(sandbox);
  if (catalog) vm.runInContext(catalogSource, sandbox);
  vm.runInContext(updateSources[0], sandbox);
  sandbox.DreamFixedReleaseClient = { ...sandbox.DreamFixedReleaseClient, latest: async () => null };
  vm.runInContext(updateSources[1], sandbox);
  vm.runInContext(updateSources[2], sandbox);
  return Object.assign(state, { sandbox, updates: sandbox.DreamReleaseUpdates });
}

test('letterFind carries an official matcher, old or new, and leaves the player\'s own', () => {
  const { updates } = tavern();
  assert.deepEqual({ ...updates.letterFind({ find_regex: LEGACY }, C.findRegex) }, { find_regex: C.findRegex });
  assert.deepEqual({ ...updates.letterFind({ find_regex: C.findRegex }, '/<dream>(next)<\\/dream>/g') }, { find_regex: '/<dream>(next)<\\/dream>/g' }, 'a later release may change the official matcher again');
  for (const [old, incoming] of [['/<dream>([\\s\\S]*?)<\\/dream>/g', C.findRegex], [C.findRegex, C.findRegex], [LEGACY, undefined], [LEGACY, '']])
    assert.deepEqual({ ...updates.letterFind({ find_regex: old }, incoming) }, {}, String(old) + ' -> ' + String(incoming));
  const bare = tavern({ catalog: false }).updates;
  assert.deepEqual({ ...bare.letterFind({ find_regex: LEGACY }, C.findRegex) }, {}, 'without the catalog the matcher stays, as before');
});

test('a light-letter update rewrites an official one-group matcher together with the replacement', async () => {
  for (const [installed, want] of [[LEGACY, C.findRegex], ['/<dream>([\\s\\S]*?)<\\/dream>/g', '/<dream>([\\s\\S]*?)<\\/dream>/g']]) {
    const t = tavern({ global: [rule(LIGHT, '读者对话渲染-脚本版', installed, ONE_GROUP), rule('mine', 'my own', '/x/g', 'unchanged')] });
    const checked = await t.updates.check();
    await t.updates.apply(checked, [{ repository: 'Adirm007/reader', version: '2026.12.01.1', scope: { type: 'global' }, index: 0, id: LIGHT, scriptName: '读者对话渲染-脚本版', replaceString: TWO_GROUPS, findRegex: C.findRegex }]);
    const [letter, mine] = t.ctx.extensionSettings.regex;
    assert.equal(letter.replaceString, TWO_GROUPS);
    assert.equal(letter.findRegex, want, installed);
    assert.deepEqual([letter.disabled, letter.maxDepth, letter.placement], [false, 10, [2]], 'other settings stay');
    assert.deepEqual(mine, rule('mine', 'my own', '/x/g', 'unchanged'));
  }
});

test('the controller finishes a half-done letter update once per page and context', async () => {
  const t = tavern({
    global: [rule(LIGHT, '读者对话渲染-脚本版', LEGACY, TWO_GROUPS), rule('mine', 'my own', LEGACY, 'my $1 and $2')],
    character: [rule(FIXED, '读者对话渲染-固定版 v2026.11.25.1', LEGACY, ONE_GROUP), rule(OLDER, '读者对话渲染-外链版', '/<dream>([\\s\\S]*?)<\\/dream>/g', TWO_GROUPS)]
  });
  const before = clone(t.ctx);
  assert.equal(await t.updates.repairLetterRules(), 1, 'one scope needed the matcher');
  assert.equal(t.writes.length, 1);
  assert.deepEqual(t.writes[0].option, { type: 'global' });
  assert.equal(t.ctx.extensionSettings.regex[0].findRegex, C.findRegex, 'the half-updated light letter gets the two-group matcher');
  assert.deepEqual({ ...t.ctx.extensionSettings.regex[0], findRegex: LEGACY }, before.extensionSettings.regex[0], 'nothing else of that rule changes');
  assert.deepEqual(t.ctx.extensionSettings.regex[1], before.extensionSettings.regex[1], 'a rule that is not the reader\'s is left alone');
  assert.deepEqual(t.ctx.characters[0].data.extensions.regex_scripts, before.characters[0].data.extensions.regex_scripts, 'a consistent old pair and a custom matcher are left alone');
  t.ctx.extensionSettings.regex[0].findRegex = LEGACY;
  assert.equal(await t.updates.repairLetterRules(), 0, 'not again on this page and context');
  assert.equal(t.writes.length, 1);
});

test('the repair writes nothing when the helper cannot keep the scope intact', async () => {
  const old = tavern({ global: [rule(LIGHT, '读者对话渲染-脚本版', LEGACY, TWO_GROUPS)], helperVersion: '4.9.2' });
  assert.equal(await old.updates.repairLetterRules(), 0);
  const odd = tavern({ global: [rule(LIGHT, '读者对话渲染-脚本版', LEGACY, TWO_GROUPS, { extraSetting: true })] });
  assert.equal(await odd.updates.repairLetterRules(), 0, 'a setting the helper would drop blocks the write');
  assert.equal(old.writes.length + odd.writes.length, 0);
});
