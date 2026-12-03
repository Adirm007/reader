import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createReaderHost, makeRelation, makeStatData } from './helpers/reader-host.mjs';

// 共存（原版读者 + Reader-II）：Reader-II 在页面上放 globalThis.__ReaderIIKuromaku，原版核心在原位渲染新单人格黑幕。
// 单开读者（没有桥）时一切照旧，由 reader-core.test.mjs 的旧黑幕用例覆盖。

function fakeBridge(phase) {
  const calls = { view: [], claim: 0 };
  const sys = phase === 'masked' ? '温柔的少女' : '黑幕';
  const api = {
    version: 1,
    view(opts) {
      calls.view.push(opts);
      return {
        phase, sysName: sys,
        macros: { 系统名: sys, fp定义: 'FP定义-' + phase, 爆料风格: '爆料-' + phase, 登神长阶系统优势: '登神-' + phase, 技能获取系统优势: '# 技能-' + phase + '\n  - 一条' },
        revival: '核心: 复活-' + phase + '-' + opts.place,
        definition: sys + ':\n  定义: 定义-' + phase,
        persona: sys + ':\n  核心概念: 概念-' + phase + '\n  人设:\n    性格: 性格-' + phase + '__EXTRA_PERS__',
        letterStyle: '风格-' + phase + '-' + opts.address,
        cafeExamples: '「茶席-' + phase + '」',
        letterExample: '<dream=21>来信-' + phase + '</dream>',
        ifBlock: '<' + sys + '>\n    IF:\n      ' + sys + ':\n        核心概念: IF-' + phase + '\n</' + sys + '>'
      };
    },
    claim() { calls.claim += 1; return true; }
  };
  return { api, calls };
}

async function withBridge(bridge, fn) {
  globalThis.__ReaderIIKuromaku = bridge.api;
  try { return await fn(); } finally { delete globalThis.__ReaderIIKuromaku; }
}

test('有 Reader-II 的桥时，黑幕在原位换成新单人格：定义、人设、书信风格、范例、复活与宿主宏都取桥上的文案', async () => {
  const bridge = fakeBridge('masked');
  const host = createReaderHost({ statData: makeStatData({ relations: { 同伴: makeRelation() }, progress: 9, killedOnce: true }) });
  const prompt = await withBridge(bridge, () => host.render());
  for (const token of ['<温柔的少女>', '</温柔的少女>', '温柔的少女:\n  定义: 定义-masked', '核心概念: 概念-masked', '性格: 性格-masked', '书信风格: 风格-masked-"作家先生"或"作家小姐"',
    '<dream=21>来信-masked</dream>']) assert.ok(prompt.includes(token), token);
  assert.doesNotMatch(prompt, /黑之作家|哀怜的少女|本轮名单|无形恶意|诅咒尽头|读者资料未就绪|__EXTRA_PERS__/, '旧三人格黑幕整套不出现');
  assert.equal(host.local['系统名'], '温柔的少女');
  assert.equal(host.local['fp定义'], 'FP定义-masked');
  assert.equal(host.local['爆料风格'], '爆料-masked');
  assert.equal(host.local['登神长阶系统优势'], '登神-masked');
  assert.equal(host.local['技能获取系统优势'], '# 技能-masked\n  - 一条');
  assert.equal(host.local['复活机制'], '<复活机制>\n核心: 复活-masked-咖啡馆\n</复活机制>');
  assert.ok(!host.writes.some((w) => /黑幕已点杀|黑幕结局|祝福/.test(w.path)), '不写旧黑幕的事件变量，也不挂祝福');
  assert.ok(bridge.calls.claim >= 1, '告诉 Reader-II 这份核心认得桥');
  assert.deepEqual(Object.keys(bridge.calls.view[0]).sort(), ['address', 'exprOn', 'letterLimitOff', 'place']);
  assert.equal(host.requests.length, 0, '不再去取旧黑幕档案');
});

test('桥给的阶段决定系统名；多核心时非主核心不写宿主宏；附加性格接在新人设的性格行上', async () => {
  const bridge = fakeBridge('unmasked');
  const extra = [{ id: 'p1', name: '口癖', kind: 'personality', enabled: true, applyWhenSilent: false, content: '句尾爱加「哦」' }];
  const host = createReaderHost({ statData: makeStatData(), local: { dream_extra_settings: JSON.stringify(extra) } });
  const prompt = await withBridge(bridge, () => host.render());
  assert.ok(prompt.includes('<黑幕>') && prompt.includes('定义-unmasked'));
  assert.match(prompt, /性格: 性格-unmasked；口癖：句尾爱加「哦」/);
  assert.equal(host.local['系统名'], '黑幕');
  const secondary = createReaderHost({ statData: makeStatData(), local: { dream_core_manager: JSON.stringify({ enabled: true, primary: '别的核心', cores: {} }) } });
  await withBridge(fakeBridge('unmasked'), () => secondary.render());
  assert.equal(secondary.local['fp定义'], undefined, '多核心隔离：不是主核心就不写宿主宏');
  assert.equal(secondary.local['系统名'], undefined);
});

test('IF 存在解耦：主人格是读者、开着黑幕 IF 时，IF 块按桥上的阶段输出', async () => {
  const host = createReaderHost({ statData: makeStatData(), local: { dream_persona: 'reader', dream_sub_persona_map: JSON.stringify({ kuromaku: { enabled: true, appearance: 'default' } }) } });
  const prompt = await withBridge(fakeBridge('submitted'), () => host.render());
  assert.ok(prompt.includes('<黑幕>\n    IF:\n      黑幕:\n        核心概念: IF-submitted\n</黑幕>'));
  assert.doesNotMatch(prompt, /哀怜的少女/);
  assert.match(prompt, /<读者>/);
});

test('旧档里的「少女的祝福」被摘掉；别的来源的祝福不动', async () => {
  const bless = { 类型: '特殊', 效果: '造成的最终伤害+45%', 层数: 1, 剩余时间: '永久', 来源: '少女的祝福' };
  const host = createReaderHost({ statData: makeStatData({ heroStatuses: { 祝福: bless, 灵感: { 来源: '别处' } } }) });
  await withBridge(fakeBridge('masked'), () => host.render());
  const write = host.writes.find((w) => w.path === 'stat_data.主角.状态效果');
  assert.ok(write, '写回了状态效果');
  assert.equal(write.value.祝福, undefined);
  assert.ok(write.value.灵感);
  const other = createReaderHost({ statData: makeStatData({ heroStatuses: { 祝福: { ...bless, 来源: '神殿' } } }) });
  await withBridge(fakeBridge('masked'), () => other.render());
  assert.ok(!other.writes.some((w) => w.path === 'stat_data.主角.状态效果'));
});

test('桥抛错或给的不像视图时，退回原来的三人格黑幕（不报错、不漏渲染）', async () => {
  const broken = { api: { view() { throw new Error('boom'); } }, calls: {} };
  const prompt = await withBridge(broken, () => createReaderHost({ statData: makeStatData() }).render());
  assert.match(prompt, /哀怜的少女/);
  const odd = { api: { view() { return { phase: 'masked' }; } }, calls: {} };
  assert.match(await withBridge(odd, () => createReaderHost({ statData: makeStatData() }).render()), /哀怜的少女/);
});

test('大厅：切到黑幕之后（三步确认完成或早已确认过）才接第 4 步 API 引导，只在检测到 Reader-II 时弹', async () => {
  const src = await readFile(new URL('../source/legacy-reader.js', import.meta.url), 'utf8');
  assert.match(src, /function setPersona\(type,toastFn,opts\)\{var fn=toastFn\|\|showToast;var prevPersona=getCurrentPersona\(\);/);
  assert.match(src, /nAll\('updatePortrait'\);if\(type==='kuromaku'&&prevPersona!=='kuromaku'\)\{try\{dreamKuromakuApiGuide\(\);\}catch\(eg\)\{\}\}return true;\}/);
  assert.match(src, /function dreamReaderIIKuromaku\(\)\{try\{var p=window\.parent;if\(p&&p\.ReaderII&&p\.ReaderII\.kuromaku\)return p\.ReaderII\.kuromaku;/);
  assert.match(src, /function dreamKuromakuApiGuide\(\)\{var k=dreamReaderIIKuromaku\(\);if\(!k\|\|typeof k\.apiGuide!=='function'\)return false;/);
  assert.match(src, /if\(btn\.getAttribute\('data-dkw'\)==='go'\)\{try\{closeDreamLobby\(\);\}catch\(e1\)\{\}try\{k\.openModels\(\);\}/);
  /* 三步原文一字不改，且共用同一套三主题浮层样式。 */
  assert.ok(src.includes("var KUROMAKU_CONFIRM_STEPS=['这并非必须体验的内容，前面没有美好和纯真，只有痛苦和后悔。若是真的对她感到好奇想全收集，更建议在人格解耦中令其以IF形式显现','同伴几乎可以预见的会死，会出现无论多强都没办法阻止的惨剧，即使如此也要选择吗？','您完全理解自己在做什么对吗？'];"));
  assert.equal((src.match(/dkwEnsureStyle\(doc\);/g) || []).length, 2);
  assert.equal((src.match(/var stId='dream-kuro-warn-style';/g) || []).length, 1);
});
