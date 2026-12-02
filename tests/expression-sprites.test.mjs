// Expression sprites (plan 7.2): catalog and regex, every renderer's capture order, the worldbook tables per
// persona and black-author stage, the 18 rewritten outfits, the asset tools, the lazy manifest loader's fallbacks,
// and in Chromium the per-letter avatars, float-reader paging, lobby portrait, swipe/delete and missing-art cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, copyFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from '../tools/build_core.mjs';
import { createReaderHost, makeStatData, makeRelation } from './helpers/reader-host.mjs';

const root = new URL('../', import.meta.url);
const rootPath = fileURLToPath(root);
const read = path => readFile(new URL(path, root), 'utf8');
const catalogSource = await read('source/expr-catalog.js');
const C = vm.runInNewContext(catalogSource + '\nReaderExprCatalog;');
const SPEC_REGEX = '/<dream(?:\\s*=\\s*(\\d{1,3}))?\\s*>「?((?:[^<]|<(?!\\/?dream\\b))*?)」?(?:<\\/dream>|<dream>)/gi';
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const ALL_IDS = range(1, 47);
const TALL = ['western_short', 'black_knit', 'white_mohair', 'cold_look', 'jacket_work'];
const IDS = ['default', 'classic', 'victoria1', 'western_short', 'black_knit', 'knit_linen', 'white_mohair', 'dino_pajama', 'cold_look', 'white_hoodie', 'jacket_work', 'nailong_pajama'];

// SillyTavern's regex engine: /body/flags, then "$n" becomes that capture or '' when it did not participate.
function regexFromString(input) {
  const m = /^\/([\s\S]+)\/([dgimsuvy]*)$/.exec(input);
  return m ? new RegExp(m[1], m[2]) : new RegExp(input);
}
function runRule(text, rule) {
  return text.replace(regexFromString(rule.findRegex), (...args) => rule.replaceString.replace(/\$(\d+)/g, (_, n) => args[Number(n)] || ''));
}
function captures(text, findRegex = SPEC_REGEX) {
  return [...text.matchAll(regexFromString(findRegex))].map(m => [m[1] ?? '', m[2]]);
}

test('the catalog is the one table of ids 1–47 with keys, ranges and normalization', () => {
  assert.equal(C.max, 47);
  const keys = Object.values(C.EXPR_KEYS);
  assert.equal(keys.length, 47);
  assert.equal(new Set(keys).size, 47, 'keys are unique');
  assert.deepEqual([C.EXPR_KEYS[1], C.EXPR_KEYS[2], C.EXPR_KEYS[9], C.EXPR_KEYS[17], C.EXPR_KEYS[18], C.EXPR_KEYS[21], C.EXPR_KEYS[22], C.EXPR_KEYS[45], C.EXPR_KEYS[46], C.EXPR_KEYS[47]],
    ['neutral', 'smile', 'aroused', 'pout', 'deadpan', 'smirk', 'laugh', 'reading', 'book_peek', 'pocky']);
  const covered = Object.values(C.ranges).flatMap(([a, b]) => range(a, b)).sort((a, b) => a - b);
  assert.deepEqual(covered, range(1, 47), 'ranges tile 1–47 without gaps or overlaps');
  for (const [raw, want] of [[1, 1], [47, 47], ['5', 5], [' 7 ', 7], ['', 1], [0, 1], [48, 1], [999, 1], [-3, 1], [2.5, 1], ['abc', 1], ['0x10', 1], [null, 1], [undefined, 1]]) {
    assert.equal(C.normalizeExprId(raw), want, JSON.stringify(raw));
  }
  assert.equal(C.forAppearance(9, 'default'), 9, 'all outfits keep full 1–47 expression ids without remapping');
  assert.equal(C.forAppearance(27, 'victoria2'), 27);
  assert.equal(C.forAppearance(9, 'white_mohair'), 9);
  assert.equal(C.forAppearance(47, 'default'), 47);
  assert.equal(C.fileStem(2), '002_smile');
  assert.equal(C.fileStem(47), '047_pocky');
  assert.equal('/' + C.source + '/gi', SPEC_REGEX, 'the catalog builds exactly the specified regex');
  assert.doesNotMatch(catalogSource, /<\/?dream\b|\$\d|\{\{/, 'the catalog is safe inside a regex replacement');
});

test('the dream regex covers new, spaced, unclosed, legacy, multi-letter and out-of-range tags', () => {
  assert.deepEqual(captures('<dream=1>A</dream>'), [['1', 'A']]);
  assert.deepEqual(captures('<dream = 47>「A」</dream>'), [['47', 'A']]);
  assert.deepEqual(captures('<dream=5>A<dream>'), [['5', 'A']], 'a missing slash still closes the letter');
  assert.deepEqual(captures('<dream>旧信</dream>'), [['', '旧信']], 'old letters keep working with an empty id');
  assert.deepEqual(captures('<dream=2>甲</dream>旁白<dream=7>乙</dream>旁白<dream=47>丙</dream>'), [['2', '甲'], ['7', '乙'], ['47', '丙']]);
  assert.deepEqual(captures('<dream=999>错</dream>'), [['999', '错']]);
  assert.equal(C.normalizeExprId('999'), 1);
  assert.deepEqual(Array.from(C.extractExprIdsFromText('<dream=2>甲</dream>旁白<dream=7>乙</dream>旁白<dream=47>丙</dream>')), [2, 7, 47]);
  assert.equal(C.extractLastExprFromText('<dream=2>甲</dream>旁白<dream=7>乙</dream>'), 7);
  assert.equal(C.extractLastExprFromText('<dream>旧信</dream>'), 1);
  assert.equal(C.extractLastExprFromText('<dream=999>错</dream>'), 1);
  assert.equal(C.extractLastExprFromText('没有来信'), null);
  const chat = [
    { mes: '开场白' },
    { mes: '<dream=2>甲</dream><dream=14>乙</dream>' },
    { mes: '<dream=30>用户自己写的标签</dream>', is_user: true },
    { mes: '<dream=40>隐藏楼层</dream>', is_system: true },
    { mes: '没有来信的回复' },
  ];
  assert.equal(C.latestFromChat(chat), 14, 'user and hidden messages are skipped, letterless replies traced back');
  assert.equal(C.latestFromChat([{ mes: '开场白' }]), 1);
  assert.equal(C.latestFromChat(null), 1);
});

test('every renderer uses the same regex: $1 is the expression slot and $2 the letter body', async () => {
  const script = JSON.parse(await read('regex/读者对话渲染-脚本版.json'));
  const external = JSON.parse(await read('regex/读者对话渲染-外链版.json'));
  const full = JSON.parse(await read('source/读者对话渲染.json'));
  const release = await read('tools/build_release.py');
  for (const [name, rule] of [['script', script], ['external', external], ['full', full]]) assert.equal(rule.findRegex, SPEC_REGEX, name);
  assert.equal(/DREAM_FIND_REGEX = r'([^']+)'/.exec(release)?.[1], SPEC_REGEX, 'build_release.py uses the same regex');
  const { rules } = await build();
  assert.equal(rules[0].findRegex, SPEC_REGEX);
  const letter = rules[0].replaceString;
  assert.ok(letter.length < 200000, 'the old updater still accepts the light letter');
  assert.equal(letter.split('<template id="dream-letter-expr">$1</template>').length, 2, 'one inert expression slot before the letter');
  assert.equal(letter.split('data-dream-expr="$1"').length, 1, 'no capture inside an attribute: a one-group matcher would put the whole letter there');
  assert.equal(letter.split('<div class="text-body-royal">$2</div>').length, 2, 'one body slot');
  assert.doesNotMatch(letter, /<\/?dream\b/, 'the inserted letter contains no dream tag another regex could pick up');
  assert.ok(letter.includes('var ReaderExprCatalog'), 'the light letter carries the catalog');
  const html = runRule('前文<dream=14>「第二封」</dream>后文<dream>旧信</dream>', { ...rules[0], replaceString: rules[0].replaceString });
  const slots = [...html.matchAll(/<template id="dream-letter-expr">([^<]*)<\/template>/g)].map(m => m[1]);
  assert.deepEqual(slots, ['14', ''], 'ids land in each slot; an old letter gets an empty id (shown as 1)');
  assert.match(html, /<div class="text-body-royal">第二封<\/div>/);
  assert.match(html, /<div class="text-body-royal">旧信<\/div>/);
  assert.ok(html.startsWith('前文') && html.includes('后文'), 'narration between letters is kept');
  // Full / external / fixed: the full regex body has both slots; the published body keeps placeholders for the loaders.
  assert.equal(full.replaceString.split('data-dream-expr="$1"').length, 2);
  assert.equal(full.replaceString.split('<div class="text-body-royal">$2</div>').length, 2);
  const manifest = JSON.parse(await read('release-manifest.json'));
  const body = await read(manifest.files['reader-body.html'].path);
  assert.ok(body.includes('data-dream-expr="<!--DREAM_EXPR-->"') && body.includes('<!--DREAM_LETTER-->'));
  for (const loaderName of ['tools/loader.html', 'tools/fixed-loader.html']) {
    const loader = await read(loaderName);
    assert.ok(loader.includes('<template id="dream-letter-src">$2</template><template id="dream-letter-expr">$1</template>'), loaderName);
    assert.ok(loader.includes("split(EXPR_PLACEHOLDER).join(expr).split(PLACEHOLDER).join(letter)"), loaderName);
    assert.equal((loader.match(/\$\d/g) || []).length, 2, loaderName + ' has no other capture token');
  }
  assert.ok(external.replaceString.includes('<template id="dream-letter-src">$2</template>'), 'the published external regex uses the new loader');
  for (const file of ['source/letter-body.html', 'source/legacy-letter-body.html', 'source/legacy-body.html']) {
    const text = await read(file);
    assert.ok(text.startsWith('<div class="wrapper-v9-fix') && text.split('data-dream-expr="<!--DREAM_EXPR-->"').length === 2, file);
  }
});

/* ---------- worldbook ---------- */
const scriptRule = JSON.parse(await read('regex/读者对话渲染-脚本版.json'));
async function renderBook({ persona = 'reader', appearance = 'default', theme = 'cafe', statData = makeStatData(), local = {}, regex = [{ findRegex: scriptRule.findRegex, disabled: false }], contract = false } = {}) {
  const previous = globalThis.SillyTavern;
  globalThis.SillyTavern = { getContext: () => ({ extensionSettings: { regex }, characters: [], characterId: undefined }) };
  try {
    const host = createReaderHost({ local: { dream_persona: persona, dream_appearance: appearance, dream_visual_theme: theme, ...local }, statData });
    return await host.render(contract ? { extra: { matchChatMessages: pattern => String(pattern).includes('契约') } } : {});
  } finally {
    if (previous === undefined) delete globalThis.SillyTavern; else globalThis.SillyTavern = previous;
  }
}
function exprTable(prompt) {
  const lines = prompt.split(/\r?\n/), at = lines.findIndex(line => /^\s*表情表:\s*$/.test(line));
  if (at < 0) return null;
  const ids = [];
  for (let i = at + 1; i < lines.length && /^ {8}\S/.test(lines[i]); i++) for (const m of lines[i].matchAll(/(?:^|\s)(\d{1,2})(?=[^\d\s])/g)) ids.push(Number(m[1]));
  return ids;
}
function letterIds(prompt) { return [...prompt.matchAll(/<dream=(\d+)>/g)].map(m => Number(m[1])); }

test('all personas and black-author stages share the unified 1–47 expression table, and every example uses it', async () => {
  const blackTarget = { 同伴: makeRelation({ favor: 80, hp: 5 }) };
  const cases = [
    ['reader / petite look', { persona: 'reader' }, ALL_IDS],
    ['reader / tall voluptuous look', { persona: 'reader', appearance: 'white_mohair' }, ALL_IDS],
    ['shoujo', { persona: 'shoujo', appearance: 'classic' }, ALL_IDS],
    ['genki', { persona: 'genki', appearance: 'jacket_work' }, ALL_IDS],
    ['weirdo', { persona: 'weirdo' }, ALL_IDS],
    ['custom', { persona: 'custom', appearance: 'cold_look', local: { dream_custom_persona: JSON.stringify({ name: '测试人格', systemName: '测试人格', opening: '你好。' }) } }, ALL_IDS],
    ['kuromaku regular', { persona: 'kuromaku' }, ALL_IDS],
    ['kuromaku hidden-pen stage', { persona: 'kuromaku', statData: makeStatData({ relations: blackTarget }) }, ALL_IDS],
    ['kuromaku killed ending', { persona: 'kuromaku', statData: makeStatData({ progress: 9, killedOnce: true, ending: 'killed' }) }, ALL_IDS],
    ['kuromaku cursed', { persona: 'kuromaku', statData: makeStatData({ progress: 9, killedOnce: true }) }, ALL_IDS],
    ['kuromaku confessed', { persona: 'kuromaku', appearance: 'black_knit', statData: makeStatData({ progress: 9, killedOnce: true, ending: 'confessed' }) }, ALL_IDS],
  ];
  for (const [name, options, want] of cases) {
    for (const contract of [false, true]) {
      const prompt = await renderBook({ ...options, contract });
      const table = exprTable(prompt);
      assert.deepEqual(table, want, name);
      assert.match(prompt, /格式: <dream=序号>/, name);
      assert.doesNotMatch(prompt, /<dream>/, name + ': no unnumbered example is left');
      const used = letterIds(prompt);
      assert.ok(used.length > 0, name + ' shows numbered examples');
      for (const id of used) assert.ok(want.includes(id), `${name}: example <dream=${id}> is in its table`);
    }
  }
});

test('the numbered format waits for a renderer that understands it', async () => {
  for (const regex of [[], [{ findRegex: '/<dream>「?((?:[^<]|<(?!dream\\b|\\/dream>))*?)」?<\\/dream>/g', disabled: false }], [{ findRegex: scriptRule.findRegex, disabled: true }]]) {
    const prompt = await renderBook({ regex });
    assert.equal(exprTable(prompt), null);
    assert.doesNotMatch(prompt, /<dream=/, 'an old or disabled regex keeps unnumbered letters');
    assert.match(prompt, /格式: <dream>\$\{无任何符号包裹的对白\}<\/dream>/);
  }
  // In the cafe (in-person, 「」 format) there is no letter and therefore no table.
  const cafe = await renderBook({ statData: makeStatData({ location: '不明次元·某咖啡馆' }) });
  assert.equal(exprTable(cafe), null);
});

test('all 36 outfits: body-type descriptions only (five tall voluptuous, seven petite slender), no age wording, own hairstyles, the real nailong frog', async () => {
  const book = await read('worldbook/读者核心本体.txt');
  assert.match(book, /^<%_ \/\* DREAM_WORLDBOOK reader-core v2026\.12\.03\.1 \*\/ _%>/);
  const outfits = JSON.parse(book.replace(/\r\n/g, '\n').match(/let _dream_theme_outfits = (\{[\s\S]*?\n\});/)[1]);
  assert.deepEqual(Object.keys(outfits), ['cafe', 'summer', 'ink']);
  for (const [theme, table] of Object.entries(outfits)) {
    assert.deepEqual(Object.keys(table), IDS, theme);
    for (const [id, text] of Object.entries(table)) {
      const where = theme + '/' + id;
      assert.ok(text.includes('银灰') && text.includes('遮住耳朵') && text.includes('带高光的清透琉璃紫瞳'), where);
      assert.doesNotMatch(text, /岁|年龄|年纪|少女|大姐姐|青春|成熟|熟女|少妇|熟妇|御姐|风韵|幼|童/, where);
      if (TALL.includes(id)) {
        assert.match(text, /身材高挑修长、上围(?:极为)?丰满/, where);
        assert.doesNotMatch(text, /娇小/, where);
      } else assert.ok(text.endsWith('身材娇小纤细'), where);
    }
    assert.match(table.default, /及肩短发/, theme);
    assert.match(table.victoria1, /低马尾/, theme);
    if (theme === 'ink') assert.match(table.white_hoodie, /高侧马尾/, theme);
    else assert.match(table.white_hoodie, /双马尾/, theme);
    assert.match(table.jacket_work, /高马尾/, theme);
    assert.match(table.cold_look, /呆毛/, theme);
  }
  assert.match(outfits.cafe.white_mohair, /上围极为丰满/);
  assert.match(outfits.cafe.classic, /胸部大小恰到好处，是可以被手掌握住的程度/);
  assert.match(outfits.summer.classic, /宽檐编织草帽/);
  assert.match(outfits.ink.cold_look, /银色尖顶冰晶皇冠/);
  assert.match(outfits.ink.white_hoodie, /深邃星空蓝.*高侧马尾.*黑色空心三角形发夹/);
  for (const mark of ['鹅黄色（金黄色）', '淡绿底黑瞳圆眼', '一字', '奶白色椭圆形肚皮']) assert.ok(outfits.cafe.nailong_pajama.includes(mark), 'cafe nailong ' + mark);
  for (const mark of ['鹅黄色（金黄色）', '椭圆形镂空露出肚脐', '无袖齐肘白色抽绳短款奶蛙连帽披肩斗篷', '淡绿底黑瞳椭圆蛙眼']) assert.ok(outfits.summer.nailong_pajama.includes(mark), 'summer nailong ' + mark);
  assert.match(outfits.ink.nailong_pajama, /奶油鹅黄色立领无袖高开叉修身短旗袍/);
  assert.match(outfits.ink.nailong_pajama, /明黄色奶蛙小圆帽/);
  assert.doesNotMatch(book, /黑之作家/, 'the hidden persona stays out of the worldbook source');
  // The rendered main look and the IF look both come from the same table in every theme.
  for (const theme of ['cafe', 'summer', 'ink']) {
    for (const id of ['western_short', 'default', 'nailong_pajama']) {
      const prompt = await renderBook({ theme, appearance: id, local: { dream_sub_persona_map: JSON.stringify({ shoujo: { appearance: id, enabled: true } }) } });
      assert.ok(prompt.includes('此刻形象: ' + outfits[theme][id]), `${theme}/${id} main look`);
      assert.ok(prompt.includes('当前IF形象:\r\n      ' + outfits[theme][id]) || prompt.includes('当前IF形象:\n      ' + outfits[theme][id]), `${theme}/${id} IF look`);
    }
  }
  const manifest = JSON.parse(await read('worldbook/manifest.json'));
  assert.equal(manifest.entries[0].version, '2026.12.03.1');
  assert.match(manifest.notes, /^v2026\.12\.03\.1/);
});

test('the hidden profile has no separate black-author expression lists and keeps updated appearance names', async () => {
  const profile = JSON.parse(await read('source/black-author.prompt.json'));
  assert.ok(profile.revision >= 4, 'a newer revision replaces older chat caches');
  assert.equal(profile.exprCursed, undefined, 'black-author uses the unified 1–47 table');
  assert.equal(profile.exprConfessed, undefined, 'black-author uses the unified 1–47 table');
  const names = await read('source/legacy-reader.js');
  for (const name of ['绯红维多利亚', '格纹作家斗篷', '复古洋馆女侍', '雾紫海马毛', '怕冷毛领大衣', '奶蛙睡衣', '深蓝连体泳衣', '海盐荷叶泳衣', '海滨邮差衬衫', '海风白纱夏裙', '朝颜夏祭浴衣', '珊瑚度假泳装', '恐龙沙滩斗篷', '冰蓝镂空泳衣', '双马尾泳衣', '冲浪机能泳装', '天青宋制褙子', '织金云肩马面', '竹青民国学装', '烟墨轻纱长裙', '冰冠雪领鹤氅', '星纹侧马尾']) {
    assert.ok(names.includes("'" + name + "'"), name);
  }
  for (const stale of ['草帽连体泳衣', '汽水荷叶边', '刨冰镂空泳衣', '沙滩球双马尾', '天青宋制茶服', '织金马面执灯', '竹青书斋学装', '烟墨云肩纱裙', '雪领鹤氅暖炉', '星纹双马尾', '黑洋装', '黑针织开衫', '看上去怕冷', '奶龙装']) {
    assert.ok(!names.includes("'" + stale + "'"), 'stale label removed: ' + stale);
  }
});

/* ---------- asset tools ---------- */
const python = process.env.PYTHON || 'python';
const hasPython = spawnSync(python, ['--version']).status === 0;
// A valid 1×1 lossless WebP.
const WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

test('export_expr_assets.py hashes files, writes per-outfit manifests and skips what does not belong', { skip: !hasPython }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-expr-'));
  try {
    await mkdir(join(dir, 'source'), { recursive: true });
    await mkdir(join(dir, 'ui'), { recursive: true });
    await copyFile(new URL('source/expr-catalog.js', root), join(dir, 'source', 'expr-catalog.js'));
    await copyFile(new URL('ui/assets.json', root), join(dir, 'ui', 'assets.json'));
    const run = (...args) => spawnSync(python, ['tools/export_expr_assets.py', '--root', dir, ...args], { cwd: rootPath, encoding: 'utf8' });
    let result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /跳过/, 'no expression folder yet is not an error');
    const standing = join(dir, 'assets', 'ui', 'expr', 'cafe', 'default', 'standing');
    const avatar = join(dir, 'assets', 'ui', 'expr', 'cafe', 'default', 'avatar');
    await mkdir(standing, { recursive: true });
    await mkdir(avatar, { recursive: true });
    for (const name of ['002_smile.webp', '009_aroused.webp', '001_neutral.webp', '007_wrongkey.webp']) await writeFile(join(standing, name), WEBP);
    await writeFile(join(avatar, '007_shy.webp'), WEBP);
    result = run('--check');
    assert.equal(result.status, 1, 'check mode reports pending renames');
    result = run();
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(await readFile(join(dir, 'assets', 'ui', 'expr', 'cafe', 'default', 'manifest.json'), 'utf8'));
    const sha8 = (await import('node:crypto')).createHash('sha256').update(WEBP).digest('hex').slice(0, 8);
    assert.deepEqual(manifest, { schema: 1, theme: 'cafe', appearance: 'default', standing: { 2: `002_smile.${sha8}.webp`, 9: `009_aroused.${sha8}.webp` }, avatar: { 7: `007_shy.${sha8}.webp` } });
    assert.ok((await readdir(standing)).includes(`002_smile.${sha8}.webp`));
    assert.ok((await readdir(standing)).includes(`009_aroused.${sha8}.webp`));
    assert.match(result.stderr, /1 号复用基准图/);
    assert.match(result.stderr, /序号与 Key 不符/);
    assert.equal(run('--check').status, 0, 'a second pass finds nothing to do');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('build_expr_avatars.py crops the head and shoulders onto the theme backdrop', { skip: !hasPython || spawnSync(python, ['-c', 'import PIL']).status !== 0 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-avatar-'));
  try {
    await mkdir(join(dir, 'ui'), { recursive: true });
    await writeFile(join(dir, 'ui', 'assets.json'), JSON.stringify({ files: {} }));
    const standing = join(dir, 'assets', 'ui', 'expr', 'summer', 'white_mohair', 'standing');
    await mkdir(standing, { recursive: true });
    const draw = `from PIL import Image, ImageDraw\nim = Image.new('RGBA', (832, 1216), (0, 0, 0, 0))\nd = ImageDraw.Draw(im)\nd.ellipse((356, 80, 476, 210), fill=(240, 220, 210, 255))\nd.rectangle((300, 210, 532, 1150), fill=(90, 120, 200, 255))\nim.save(r'${join(standing, '002_smile.webp')}', 'WEBP')`;
    assert.equal(spawnSync(python, ['-c', draw]).status, 0);
    const result = spawnSync(python, ['tools/build_expr_avatars.py', '--root', dir, '--size', '256'], { cwd: rootPath, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).written, 1);
    const size = spawnSync(python, ['-c', `from PIL import Image; print(Image.open(r'${join(dir, 'assets', 'ui', 'expr', 'summer', 'white_mohair', 'avatar', '002_smile.webp')}').size)`], { encoding: 'utf8' });
    assert.equal(size.stdout.trim(), '(256, 256)');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('deploy_expr_pages.mjs prepares _headers, health.json and only manifest-listed files', async () => {
  const { prepareExprPages } = await import('../tools/deploy_expr_pages.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'reader-pages-'));
  try {
    const outfitDir = join(dir, 'assets', 'ui', 'expr', 'cafe', 'default');
    const standing = join(outfitDir, 'standing');
    const avatar = join(outfitDir, 'avatar');
    await mkdir(standing, { recursive: true });
    await mkdir(avatar, { recursive: true });
    await writeFile(join(standing, '002_smile.1111aaaa.webp'), WEBP);
    await writeFile(join(standing, '002_smile.oldhash0.webp'), WEBP);
    await writeFile(join(avatar, '002_smile.2222bbbb.webp'), WEBP);
    await writeFile(join(outfitDir, 'face.json'), JSON.stringify({ x: 0.5, y: 0.2 }));
    await writeFile(join(outfitDir, 'manifest.json'), JSON.stringify({
      schema: 1,
      theme: 'cafe',
      appearance: 'default',
      standing: { 2: '002_smile.1111aaaa.webp' },
      avatar: { 2: '002_smile.2222bbbb.webp' },
    }) + '\n');

    const { outDir, summary } = prepareExprPages({ root: dir, skipCheck: true });
    assert.equal(summary.outfits, 1);
    assert.equal(summary.standing, 1);
    assert.equal(summary.avatar, 1);
    assert.equal(summary.files, 6, '_headers + index.html + health.json + manifest + 1 standing + 1 avatar');
    const headers = await readFile(join(outDir, '_headers'), 'utf8');
    assert.match(headers, /Access-Control-Allow-Origin: \*/);
    assert.match(headers, /Cache-Control: public, max-age=31536000, immutable/);
    assert.match(headers, /Cache-Control: public, max-age=300, must-revalidate/);
    for (const line of headers.split(/\r?\n/)) {
      if (line.startsWith('/')) assert.ok((line.match(/\*/g) || []).length <= 1, 'Cloudflare Pages allows at most one splat per _headers rule: ' + line);
    }
    assert.ok(existsSync(join(outDir, 'assets', 'ui', 'expr', 'cafe', 'default', 'manifest.json')));
    assert.ok(existsSync(join(outDir, 'assets', 'ui', 'expr', 'cafe', 'default', 'standing', '002_smile.1111aaaa.webp')));
    assert.ok(existsSync(join(outDir, 'assets', 'ui', 'expr', 'cafe', 'default', 'avatar', '002_smile.2222bbbb.webp')));
    assert.ok(!existsSync(join(outDir, 'assets', 'ui', 'expr', 'cafe', 'default', 'standing', '002_smile.oldhash0.webp')), 'stale hash files are excluded');
    assert.ok(!existsSync(join(outDir, 'assets', 'ui', 'expr', 'cafe', 'default', 'face.json')), 'local face.json is excluded');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* ---------- lazy manifest loader (the built reader-ui.js, in a VM with stub fetch/Image) ---------- */
const uiAssets = JSON.parse(await read('ui/assets.json'));
const uiSource = await read('source/reader-ui.js');
function uiSandbox({ manifests = {}, images = new Set(), config = { exprAssetBase: 'https://expr.test/' } } = {}) {
  const fetched = [];
  const timer = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const sandbox = { console, Promise, AbortController, setTimeout: timer, clearTimeout, ReaderCoreConfig: config };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.fetch = async url => {
    fetched.push(url);
    const body = manifests[url];
    if (body === 'offline') throw new TypeError('Failed to fetch');
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body };
  };
  sandbox.Image = class {
    set src(url) { this._src = url; queueMicrotask(() => (images.has(url) ? this.onload : this.onerror)?.()); }
    get src() { return this._src; }
  };
  vm.createContext(sandbox);
  vm.runInContext(catalogSource, sandbox);
  vm.runInContext(uiSource, sandbox);
  return { ui: sandbox.ReaderUI, fetched };
}
const PAGES = 'https://adirm007.github.io/reader/';
const baseUrl = id => PAGES + uiAssets.files[id].path;
const manifestUrl = (base, theme, outfit) => `${base}assets/ui/expr/${theme}/${outfit}/manifest.json`;
const exprFile = (theme, outfit, kind, file) => `https://expr.test/assets/ui/expr/${theme}/${outfit}/${kind}/${file}`;

test('expression art loads from its own manifest and always falls back to the base art', async () => {
  const good = { schema: 1, theme: 'cafe', appearance: 'default', standing: { 4: '004_happy.0000aa04.webp', 9: '009_aroused.0000aa09.webp' }, avatar: { 4: '004_happy.0000bb04.webp' } };
  const base = baseUrl('cafe/standing/default');
  {
    const { ui } = uiSandbox({ config: {} });
    assert.deepEqual(Array.from(ui.exprBases()), [
      'https://reader-expr.pages.dev/',
      'https://adirm007.github.io/reader/',
      'https://raw.githubusercontent.com/Adirm007/reader/main/',
    ], 'default EXPR_BASES puts Cloudflare Pages first with GitHub Pages and raw as fallbacks');
  }
  {
    const { ui, fetched } = uiSandbox({ manifests: { [manifestUrl('https://expr.test/', 'cafe', 'default')]: good }, images: new Set([base, baseUrl('cafe/avatar/default'), exprFile('cafe', 'default', 'standing', '004_happy.0000aa04.webp'), exprFile('cafe', 'default', 'standing', '009_aroused.0000aa09.webp')]) });
    assert.ok(!ui.exprBases().some(item => item.includes('jsdelivr')), 'jsDelivr is never an expression source');
    assert.equal(ui.exprBases()[0], 'https://expr.test/', 'ReaderCoreConfig.exprAssetBase goes first');
    const [a, b] = await Promise.all([ui.loadExprAsset('cafe', 'default', 'standing', 4), ui.loadExprAsset('cafe', 'default', 'standing', 4)]);
    assert.equal(a, exprFile('cafe', 'default', 'standing', '004_happy.0000aa04.webp'));
    assert.equal(b, a);
    assert.equal(fetched.filter(url => url.endsWith('cafe/default/manifest.json')).length, 1, 'concurrent callers share one manifest fetch');
    assert.equal(await ui.loadExprAsset('cafe', 'default', 'standing', 9), exprFile('cafe', 'default', 'standing', '009_aroused.0000aa09.webp'), 'expression 9 loads directly for every outfit');
    assert.equal(await ui.loadExprAsset('cafe', 'default', 'standing', 33), base, 'an id missing from the manifest falls back to 1');
    assert.equal(await ui.loadExprAsset('cafe', 'default', 'standing', 1), base);
    assert.equal(await ui.loadExprAsset('cafe', 'default', 'avatar', 4), baseUrl('cafe/avatar/default'), 'an expression image that fails to load falls back to the base avatar');
    let refreshed = 0;
    assert.equal(ui.exprArt('cafe', 'default', 'standing', 4, () => refreshed++), exprFile('cafe', 'default', 'standing', '004_happy.0000aa04.webp'), 'loaded art is returned synchronously');
    assert.equal(ui.exprArt('cafe', 'default', 'standing', 33, () => refreshed++), '');
    assert.equal(ui.exprArt('cafe', 'default', 'standing', 1), '', 'expression 1 is the caller\'s own base art');
  }
  {
    const { ui } = uiSandbox({ manifests: { [manifestUrl('https://expr.test/', 'cafe', 'default')]: 'offline' }, images: new Set([base]) });
    assert.equal(await ui.loadExprAsset('cafe', 'default', 'standing', 4), base, 'a network failure keeps the base art');
  }
  {
    const wrong = { ...good, theme: 'ink' };
    const bad = { ...good, standing: { 4: '../../evil.webp', 6: '004_happy.0000aa04.webp' } };
    for (const manifest of [wrong, bad]) {
      const { ui } = uiSandbox({ manifests: { [manifestUrl('https://expr.test/', 'cafe', 'default')]: manifest }, images: new Set([base, exprFile('cafe', 'default', 'standing', '004_happy.0000aa04.webp')]) });
      assert.equal(await ui.loadExprAsset('cafe', 'default', 'standing', 4), base, 'an invalid or mismatched manifest entry is ignored');
    }
  }
  {
    let refreshed = 0;
    const { ui } = uiSandbox({ manifests: { [manifestUrl('https://expr.test/', 'cafe', 'default')]: good }, images: new Set([exprFile('cafe', 'default', 'standing', '004_happy.0000aa04.webp')]) });
    assert.equal(ui.exprArt('cafe', 'default', 'standing', 4, () => refreshed++), '', 'first use starts loading');
    await ui.loadExprAsset('cafe', 'default', 'standing', 4);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(refreshed, 1, 'the letter is refreshed once the art arrived');
  }
});

/* ---------- Chromium: letters, float reader, lobby, swipe/delete, missing art ---------- */
let chromium;
try { ({ chromium } = createRequire(new URL('../../_tools/shot/package.json', import.meta.url))('playwright-core')); } catch {}
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const fixture = `<!doctype html><html><body><div id="chat"></div><textarea id="send_textarea"></textarea><button id="send_but">发送</button><script>
window.__ctx={chatId:'a',characterId:0,characters:[{avatar:'reader.png'}],name1:'测试作家',name2:'夜梦',chatMetadata:{variables:{}},chat:[{mes:'开场白',is_user:false,swipe_id:0}],saveMetadata:()=>Promise.resolve()};
window.SillyTavern={getContext:()=>window.__ctx};window.__data={stat_data:{命运点数:10000,主角:{状态效果:{}}}};
window.TavernHelper={getVariables:o=>o?.type==='chat'?__ctx.chatMetadata.variables:__data,updateVariablesWith:async(f)=>{__data=f(__data)},insertOrAssignVariables:async()=>{},getLastMessageId:()=>__ctx.chat.length-1,getCharWorldbookNames:()=>({primary:null,additional:[]}),getWorldbook:()=>[]};
window.tavern_events=Object.fromEntries(['CHAT_CHANGED','MESSAGE_RECEIVED','MESSAGE_SENT','USER_MESSAGE_RENDERED','CHARACTER_MESSAGE_RENDERED','MESSAGE_UPDATED','MESSAGE_SWIPED','MESSAGE_DELETED','GENERATION_ENDED','GENERATION_AFTER_COMMANDS'].map(k=>[k,k]));
window.__events=new Map();window.eventOn=(name,fn)=>{const s=__events.get(name)||new Set();s.add(fn);__events.set(name,s);return{stop:()=>s.delete(fn)}};window.emit=name=>{for(const f of __events.get(name)||[])f()};
window.__ctx.eventTypes=window.tavern_events;window.__ctx.eventSource={makeFirst(name,fn){__events.set(name,new Set([fn,...(__events.get(name)||[])]));},removeListener(name,fn){__events.get(name)?.delete(fn);}};
window.ReaderCoreConfig={bookseaBase:location.origin+'/',uiAssetBase:location.origin+'/base/',exprAssetBase:location.origin+'/expr/'};
window.tagOf=l=>(l.expr===''?'<dream>':'<dream='+l.expr+'>')+l.text+'</dream>';
window.frameOf=l=>{const frame=document.createElement('iframe');frame.src='/letter?text='+encodeURIComponent(l.text)+'&expr='+encodeURIComponent(l.expr);frame.style.cssText='width:100%;height:520px;border:0';return frame;};
window.mountMessage=(letters=[],user=false,plain='普通回复')=>{const id=__ctx.chat.length;__ctx.chat.push({mes:letters.map(tagOf).join('旁白')||(user?'用户发言':plain),is_user:user,swipe_id:0});const mes=document.createElement('div');mes.className='mes';mes.setAttribute('mesid',id);for(const l of letters)mes.append(frameOf(l));document.getElementById('chat').append(mes);emit(user?'MESSAGE_SENT':'MESSAGE_RECEIVED');return id;};
window.swipeTo=(id,letters,swipe)=>{__ctx.chat[id].mes=letters.map(tagOf).join('旁白')||'换成无信件的候选';__ctx.chat[id].swipe_id=swipe;document.querySelector('.mes[mesid="'+id+'"]').replaceChildren(...letters.map(frameOf));emit('MESSAGE_SWIPED');};
window.deleteLast=()=>{const id=__ctx.chat.length-1;__ctx.chat.pop();document.querySelector('.mes[mesid="'+id+'"]').remove();emit('MESSAGE_DELETED');};
</script></body></html>`;
const ART = { 2: '002_smile.0000aa02.webp', 22: '022_laugh.0000aa22.webp', 7: '007_shy.0000aa07.webp', 13: '013_sad.0000aa13.webp' };

test('three letters in one reply: own avatars, float-reader paging, lobby follows the last letter through swipe and delete', { skip: !chromium || !existsSync(chrome), timeout: 120000 }, async () => {
  const { runtime, rules } = await build();
  const letter = rules[0].replaceString.replace(/^```html\n/, '').replace(/\n```$/, '');
  const image = await readFile(new URL(uiAssets.files['cafe/avatar/default'].path, root));
  const manifest = { schema: 1, theme: 'cafe', appearance: 'default',
    standing: Object.fromEntries(Object.entries(ART)), avatar: Object.fromEntries(Object.entries(ART).map(([id, file]) => [id, file.replace('0000aa', '0000bb')])) };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://reader.test');
    try {
      if (url.pathname === '/runtime.js') { response.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return response.end(runtime); }
      if (url.pathname === '/letter') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end(letter.replace('$2', url.searchParams.get('text') || '').replace('$1', url.searchParams.get('expr') || '')); }
      if (url.pathname === '/expr/assets/ui/expr/cafe/default/manifest.json') { response.setHeader('Content-Type', 'application/json'); return response.end(JSON.stringify(manifest)); }
      const expr = /^\/expr\/assets\/ui\/expr\/cafe\/default\/(standing|avatar)\/(\d{3}_[a-z_]+\.[0-9a-f]{8}\.webp)$/.exec(url.pathname);
      if (expr && Object.values(manifest[expr[1]]).includes(expr[2])) { response.setHeader('Content-Type', 'image/webp'); return response.end(image); }
      const base = /^\/base\/(assets\/ui\/[a-z0-9_./-]+)$/.exec(url.pathname);
      if (base && !base[1].includes('..')) { response.setHeader('Content-Type', base[1].endsWith('.woff2') ? 'font/woff2' : 'image/webp'); return response.end(await readFile(new URL(base[1], root))); }
      if (url.pathname === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end(fixture); }
      response.statusCode = 404; response.end();
    } catch { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/*', route => route.request().url().startsWith(origin) || route.request().url().startsWith('data:') ? route.continue() : route.abort());
  const faces = id => page.evaluate(id => [...document.querySelectorAll('.mes[mesid="' + id + '"] iframe')].map(frame => frame.contentDocument?.getElementById('char-face-img')?.getAttribute('src') || ''), id);
  const waitFaces = (id, parts) => page.waitForFunction(({ id, parts }) => {
    const list = [...document.querySelectorAll('.mes[mesid="' + id + '"] iframe')].map(frame => frame.contentDocument?.getElementById('char-face-img')?.getAttribute('src') || '');
    return list.length === parts.length && list.every((src, i) => src.includes(parts[i]));
  }, { id, parts });
  const her = () => page.evaluate(() => document.querySelector('#dlb-overlay [data-u4-her]')?.getAttribute('src') || '');
  const waitHer = part => page.waitForFunction(part => (document.querySelector('#dlb-overlay [data-u4-her]')?.getAttribute('src') || '').includes(part), part);
  try {
    await page.goto(origin);
    await page.evaluate(async () => { window.runtimeModule = await import('/runtime.js'); runtimeModule.start(); await ReaderCore.ready; });
    const reply = await page.evaluate(() => mountMessage([{ text: '第一封', expr: '2' }, { text: '第二封', expr: '7' }, { text: '第三封', expr: '22' }]));
    await page.waitForFunction(id => ReaderCore.getLetters(id).length === 3, reply);
    assert.deepEqual(await page.evaluate(id => ReaderCore.getLetters(id).map(l => l.expr), reply), [2, 7, 22], 'letters keep their own ids in document order');
    await waitFaces(reply, ['/avatar/002_smile.', '/avatar/007_shy.', '/avatar/022_laugh.']);
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 22);
    // Lobby: the third (last) letter's expression.
    await page.evaluate(() => ReaderCore.open('lobby'));
    await waitHer('/standing/022_laugh.');
    await page.evaluate(() => ReaderCore.close());
    await page.locator('#dlb-overlay').waitFor({ state: 'detached' });
    // Float reader: each page shows its own letter's portrait.
    await page.evaluate(() => { const c = document.getElementById('reader-core-controller').contentWindow; if (ReaderCore.settings().mode !== 'float') c.toggleDisplayMode(); });
    await page.waitForFunction(() => ReaderCore.settings().mode === 'float');
    await page.evaluate(id => ReaderCore.open({ page: 'letters', messageId: id }), reply);
    const floatFace = () => page.evaluate(() => document.querySelector('#dfo .dream-fp-face')?.getAttribute('src') || '');
    await page.waitForFunction(() => (document.querySelector('#dfo .dream-fp-face')?.getAttribute('src') || '').includes('/avatar/002_smile.'));
    for (const [text, part] of [['第二封', '/avatar/007_shy.'], ['第三封', '/avatar/022_laugh.']]) {
      await page.locator('#dfo .dream-fpa').click();
      await page.waitForFunction(text => document.querySelector('#dfo .text-body-royal')?.textContent === text, text);
      assert.ok((await floatFace()).includes(part), text);
    }
    await page.evaluate(() => { ReaderCore.close(); document.querySelector('#dfo .dream-fpx')?.click(); });
    await page.evaluate(() => { const c = document.getElementById('reader-core-controller').contentWindow; if (ReaderCore.settings().mode !== 'inline') c.toggleDisplayMode(); });
    await page.waitForFunction(() => ReaderCore.settings().mode === 'inline');
    // A user floor, then a reply without letters: the lobby traces back to the newest letter.
    await page.evaluate(() => ReaderCore.open('lobby'));
    await waitHer('/standing/022_laugh.');
    await page.evaluate(() => mountMessage([], true));
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 22);
    const plain = await page.evaluate(() => mountMessage([]));
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 22);
    assert.ok((await her()).includes('/standing/022_laugh.'));
    // Swiping that reply to a candidate with a letter switches the open lobby in place; deleting it goes back.
    await page.evaluate(id => swipeTo(id, [{ text: '新候选', expr: '13' }], 1), plain);
    await page.waitForFunction(id => ReaderCore.getLetters(id).length === 1, plain);
    await waitHer('/standing/013_sad.');
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 13);
    await page.evaluate(() => deleteLast());
    await waitHer('/standing/022_laugh.');
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 22);
    // Missing art (31), an old unnumbered letter and an out-of-range id all show the base portrait without a broken image.
    const missing = await page.evaluate(() => mountMessage([{ text: '祈祷', expr: '31' }, { text: '旧信', expr: '' }, { text: '越界', expr: '999' }]));
    await page.waitForFunction(id => ReaderCore.getLetters(id).length === 3, missing);
    assert.deepEqual(await page.evaluate(id => ReaderCore.getLetters(id).map(l => l.expr), missing), [31, 1, 1]);
    await waitFaces(missing, ['/base/assets/ui/cafe/avatar-default.', '/base/assets/ui/cafe/avatar-default.', '/base/assets/ui/cafe/avatar-default.']);
    await waitHer('/base/assets/ui/cafe/standing-default.');
    await page.waitForFunction(id => [...document.querySelectorAll('.mes[mesid="' + id + '"] iframe')].every(frame => { const img = frame.contentDocument?.getElementById('char-face-img'); return img && img.complete && img.naturalWidth > 0; }), missing);
    assert.ok(await page.evaluate(() => { const img = document.querySelector('#dlb-overlay [data-u4-her]'); return img.complete && img.naturalWidth > 0; }), 'the lobby portrait is a real image');
    await waitFaces(reply, ['/avatar/002_smile.', '/avatar/007_shy.', '/avatar/022_laugh.']);
    assert.equal((await faces(reply)).length, 3, 'older letters keep their own portraits');
    await page.evaluate(() => runtimeModule.stop());
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error('expression fixture state', await page.evaluate(() => ({ letters: window.ReaderCore?.getLetters().map(l => [l.html, l.expr]), latest: window.ReaderCore?.getLatestExpression?.(), her: document.querySelector('#dlb-overlay [data-u4-her]')?.getAttribute('src'), face: document.querySelector('#dfo .dream-fp-face')?.getAttribute('src'), chat: window.__ctx?.chat.map(m => m.mes) })).catch(() => null), errors);
    throw error;
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('legacy frontend (dream_ui_v4=off) keeps legacy static standing art and avatars across all themes without expression overrides', { skip: !chromium || !existsSync(chrome), timeout: 120000 }, async () => {
  const { runtime, rules } = await build();
  const letter = rules[0].replaceString.replace(/^```html\n/, '').replace(/\n```$/, '');
  const image = await readFile(new URL(uiAssets.files['cafe/avatar/default'].path, root));
  const exprRequests = [];
  const makeManifest = (theme, appearance) => ({
    schema: 1, theme, appearance,
    standing: Object.fromEntries(Object.entries(ART)),
    avatar: Object.fromEntries(Object.entries(ART).map(([id, file]) => [id, file.replace('0000aa', '0000bb')])),
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://reader.test');
    try {
      if (url.pathname === '/runtime.js') { response.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return response.end(runtime); }
      if (url.pathname === '/letter') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end(letter.replace('$2', url.searchParams.get('text') || '').replace('$1', url.searchParams.get('expr') || '')); }
      if (url.pathname.startsWith('/expr/')) exprRequests.push(url.pathname);
      const man = /^\/expr\/assets\/ui\/expr\/(cafe|summer|ink)\/([a-z0-9_]+)\/manifest\.json$/.exec(url.pathname);
      if (man) { response.setHeader('Content-Type', 'application/json'); return response.end(JSON.stringify(makeManifest(man[1], man[2]))); }
      const expr = /^\/expr\/assets\/ui\/expr\/(cafe|summer|ink)\/([a-z0-9_]+)\/(standing|avatar)\/(\d{3}_[a-z_]+\.[0-9a-f]{8}\.webp)$/.exec(url.pathname);
      if (expr) { response.setHeader('Content-Type', 'image/webp'); return response.end(image); }
      const base = /^\/base\/(assets\/ui\/[a-z0-9_./-]+)$/.exec(url.pathname);
      if (base && !base[1].includes('..')) { response.setHeader('Content-Type', base[1].endsWith('.woff2') ? 'font/woff2' : 'image/webp'); return response.end(await readFile(new URL(base[1], root))); }
      if (url.pathname === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end(fixture); }
      response.statusCode = 404; response.end();
    } catch { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/*', route => route.request().url().startsWith(origin) || route.request().url().startsWith('data:') ? route.continue()
    : route.request().resourceType() === 'image' ? route.fulfill({ contentType: 'image/webp', body: image }) : route.abort());
  const waitFaces = (id, parts) => page.waitForFunction(({ id, parts }) => {
    const list = [...document.querySelectorAll('.mes[mesid="' + id + '"] iframe')].map(frame => frame.contentDocument?.getElementById('char-face-img')?.getAttribute('src') || '');
    return list.length === parts.length && list.every((src, i) => src.includes(parts[i]));
  }, { id, parts });
  try {
    await page.goto(origin);
    await page.evaluate(() => {
      localStorage.setItem('dream_ui_v4', 'off');
      __ctx.chatMetadata.variables.dream_appearance = 'western_short';
    });
    await page.evaluate(async () => {
      window.runtimeModule = await import('/runtime.js');
      runtimeModule.start();
      await ReaderCore.ready;
      window.__controller = document.getElementById('reader-core-controller').contentWindow;
    });
    const reply = await page.evaluate(() => mountMessage([{ text: '第一封', expr: '2' }, { text: '第二封', expr: '7' }, { text: '第三封', expr: '22' }]));
    await page.waitForFunction(id => ReaderCore.getLetters(id).length === 3, reply);
    assert.equal(await page.evaluate(() => ReaderCore.getLatestExpression()), 22);

    const legacyAvatar = await page.evaluate(() => __controller.getAvatarUrl(1));
    assert.ok(legacyAvatar.includes('img.baibai.cv'), 'legacy avatar comes from the legacy map: ' + legacyAvatar);
    await waitFaces(reply, [legacyAvatar, legacyAvatar, legacyAvatar]);

    for (const theme of ['cafe', 'summer', 'ink']) {
      await page.evaluate(theme => { __controller.applyVisualTheme(theme, false); ReaderCore.refresh(); }, theme);
      const expectedStanding = await page.evaluate(() => __controller.sxArtFor('western_short'));
      assert.ok(expectedStanding.includes('img.baibai.cv'), `${theme}: legacy standing comes from legacy art map`);
      assert.equal(await page.evaluate(() => __controller.getStandingArtUrl()), expectedStanding, `${theme}: getStandingArtUrl ignores expressions in legacy frontend`);
      assert.equal(await page.evaluate(() => __controller.getStandingArtUrl(22)), expectedStanding, `${theme}: getStandingArtUrl(22) stays on legacy static art`);
      const gacha = await page.evaluate(() => __controller.dreamGachaArt());
      assert.equal(gacha.figure, expectedStanding, `${theme}: legacy gacha figure uses legacy static art`);
      assert.equal(gacha.backdrop, legacyAvatar, `${theme}: legacy gacha backdrop uses legacy static avatar`);
      await page.evaluate(() => ReaderCore.open('persona'));
      await page.waitForFunction(expected => document.querySelector('#dlb-overlay #dlb-art')?.getAttribute('src') === expected, expectedStanding);
      assert.equal(await page.locator('#dlb-overlay #u4r').count(), 0, `${theme}: legacy overlay is active`);
      const currentThumb = await page.evaluate(() => document.querySelector('#dlb-overlay .dlb-app.cur img')?.getAttribute('src') || '');
      if (currentThumb) assert.equal(currentThumb, expectedStanding, `${theme}: persona big standing matches the selected legacy card`);
      if (theme === 'cafe') {
        const topAvatar = await page.evaluate(() => document.querySelector('#dlb-overlay #dlb-avatar')?.getAttribute('src') || '');
        if (topAvatar) assert.equal(topAvatar, legacyAvatar, 'cafe legacy header avatar stays static');
      }
      await page.evaluate(() => ReaderCore.close());
    }

    // Float reader paging in legacy frontend stays on the legacy avatar.
    await page.evaluate(() => { __controller.applyVisualTheme('cafe', false); if (ReaderCore.settings().mode !== 'float') __controller.toggleDisplayMode(); });
    await page.waitForFunction(() => ReaderCore.settings().mode === 'float');
    await page.evaluate(id => ReaderCore.open({ page: 'letters', messageId: id }), reply);
    await page.waitForFunction(expected => document.querySelector('#dfo .dream-fp-face')?.getAttribute('src') === expected, legacyAvatar);
    for (const text of ['第二封', '第三封']) {
      await page.locator('#dfo .dream-fpa').click();
      await page.waitForFunction(text => document.querySelector('#dfo .text-body-royal')?.textContent === text, text);
      assert.equal(await page.evaluate(() => document.querySelector('#dfo .dream-fp-face')?.getAttribute('src')), legacyAvatar, text);
    }
    await page.evaluate(() => { ReaderCore.close(); document.querySelector('#dfo .dream-fpx')?.click(); __controller.toggleDisplayMode(); });
    await page.waitForFunction(() => ReaderCore.settings().mode === 'inline');
    assert.deepEqual(exprRequests, [], 'legacy frontend never fetches new expression manifests or sprites');

    // Switch to the new frontend: expression sprites load and show; switch back to legacy: cached expression art must not leak into legacy views.
    await page.evaluate(() => ReaderCore.open('eggs'));
    await page.locator('#dlb-overlay [data-dlb="egglegacyui"]').click();
    await page.waitForFunction(() => !!document.querySelector('#dlb-overlay #u4r'));
    await page.waitForFunction(() => (document.querySelector('#dlb-overlay [data-u4-her]')?.getAttribute('src') || '').includes('/cafe/western_short/standing/022_laugh.'));
    await waitFaces(reply, ['/avatar/002_smile.', '/avatar/007_shy.', '/avatar/022_laugh.']);

    await page.locator('#dlb-overlay [data-dlb="egglegacyui"]').click();
    await page.waitForFunction(() => !!document.querySelector('#dlb-overlay') && !document.querySelector('#dlb-overlay #u4r'));
    const cafeLegacyStanding = await page.evaluate(() => __controller.sxArtFor('western_short'));
    await page.evaluate(() => ReaderCore.open('persona'));
    await page.waitForFunction(expected => document.querySelector('#dlb-overlay #dlb-art')?.getAttribute('src') === expected, cafeLegacyStanding);
    await waitFaces(reply, [legacyAvatar, legacyAvatar, legacyAvatar]);

    // Changing the newest expression while legacy persona view is open still keeps the legacy static standing art.
    await page.evaluate(id => swipeTo(id, [{ text: '换一个表情', expr: '13' }], 1), reply);
    await page.waitForFunction(() => ReaderCore.getLatestExpression() === 13);
    assert.equal(await page.evaluate(() => document.querySelector('#dlb-overlay #dlb-art')?.getAttribute('src')), cafeLegacyStanding);
    assert.equal(await page.evaluate(() => __controller.getStandingArtUrl()), cafeLegacyStanding);
    assert.equal(await page.evaluate(() => __controller.getAvatarUrl(13)), legacyAvatar);

    await page.evaluate(() => runtimeModule.stop());
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
