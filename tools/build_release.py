#!/usr/bin/env python3
"""把完整版「读者对话渲染」正则拆成外链发布文件。

用法（在仓库根目录）：
    python tools/build_release.py <完整版读者对话渲染.json> [版本号]

会生成/更新：
    dist/reader.<hash>.css、dist/reader-body.<hash>.html、dist/reader.<hash>.js（内容寻址，旧文件可保留以兼容缓存）
    release-manifest.json（外链加载器读取的清单，含字节数与 SHA-256）
    regex/读者对话渲染-外链版.json（导入酒馆用的外链版正则）
然后 git add -A、commit、push 即可完成更新。
"""
import hashlib, json, os, re, sys, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASES = ['https://adirm007.github.io/reader/', 'https://raw.githubusercontent.com/Adirm007/reader/main/',
         'https://cdn.jsdelivr.net/gh/Adirm007/reader@main/']
PLACEHOLDER = '<!--DREAM_LETTER-->'
EXPR_PLACEHOLDER = '<!--DREAM_EXPR-->'
# 来信正则，与 source/expr-catalog.js（ReaderExprCatalog.source）和脚本版轻信相同：$1 是表情序号（旧信为空，按 1 显示），
# $2 是信件正文；兼容旧版无序号的 <dream>、= 两侧空格与漏写斜杠的闭合标签。tests/expression-sprites.test.mjs 核对几处一致。
DREAM_FIND_REGEX = r'/<dream(?:\s*=\s*(\d{1,3}))?\s*>「?((?:[^<]|<(?!\/?dream\b))*?)」?(?:<\/dream>|<dream>)/gi'


def install_profile_cache(src):
    """Ship pure prompt data inside the existing, hash-verified reader download."""
    profile = json.load(open(os.path.join(ROOT, 'source', 'black-author.prompt.json'), encoding='utf-8'))
    cache = open(os.path.join(ROOT, 'source', 'black-author-cache.js'), encoding='utf-8').read()
    payload = json.dumps(profile, ensure_ascii=False, separators=(',', ':'))
    # Keep full-regex imports and the external release behavior identical.
    cache = cache.replace('__DREAM_AUTHOR_PROFILE__', payload.replace('<', '\\u003c'))
    html = re.sub(r'\s*/\* DREAM_AUTHOR_CACHE_BEGIN \*/.*?/\* DREAM_AUTHOR_CACHE_END \*/\s*',
                  '', src['replaceString'], flags=re.S)
    html = re.sub(r'\s*/\* DREAM_READER_TRANSACTIONS_BEGIN \*/.*?/\* DREAM_READER_TRANSACTIONS_END \*/\s*',
                  '', html, flags=re.S)
    html = re.sub(r'\s*/\* DREAM_READER_GACHA_BEGIN \*/.*?/\* DREAM_READER_GACHA_END \*/\s*',
                  '', html, flags=re.S)
    html = re.sub(r'\s*/\* DREAM_READER_UI_BEGIN \*/.*?/\* DREAM_READER_UI_END \*/\s*',
                  '', html, flags=re.S)
    transactions_path = os.path.join(ROOT, 'source', 'reader-transactions.js')
    transactions = ''
    if os.path.isfile(transactions_path):
        transactions = '\n/* DREAM_READER_TRANSACTIONS_BEGIN */\n' + open(transactions_path, encoding='utf-8').read() + '\n/* DREAM_READER_TRANSACTIONS_END */\n'
    # 大厅「命运抽卡」（window.ReaderGacha，gacha/ 打包生成，自带 BEGIN/END 标记）：放在它用到的 ReaderTransactions 之后。
    # 整段 HTML 是酒馆正则的替换文本，"$" 加数字、$<名字>、{{match}} 会被换成捕获组，打包时已经排除，这里再核对一次。
    gacha_path = os.path.join(ROOT, 'source', 'reader-gacha.js')
    gacha = ''
    if os.path.isfile(gacha_path):
        gacha = open(gacha_path, encoding='utf-8').read().strip()
        if '</script' in gacha.lower() or re.search(r'\$(?:\d|<)|\{\{match\}\}', gacha, re.I):
            raise SystemExit('reader-gacha.js 含有脚本结束标签或正则替换记号，请在 gacha/ 里重新打包')
        gacha = '\n' + gacha + '\n'
    # 新表现层（window.ReaderUI，ui/ 打包生成，自带 BEGIN/END 标记）：和抽卡一样放在主脚本前面；
    # 切换点 reader-ui-switch.js 由 main() 接在 legacy-reader.js 与 template-system.js 之后。
    ui_path = os.path.join(ROOT, 'source', 'reader-ui.js')
    ui = ''
    if os.path.isfile(ui_path):
        ui = open(ui_path, encoding='utf-8').read().strip()
        if '</script' in ui.lower() or re.search(r'\$(?:\d|<)|\{\{match\}\}', ui, re.I):
            raise SystemExit('reader-ui.js 含有脚本结束标签或正则替换记号，请在 ui/ 里重新打包')
        ui = '\n' + ui + '\n'
    if html.count('<script>') != 1:
        raise SystemExit('需要唯一的主脚本来加入聊天资料初始化')
    src['replaceString'] = html.replace('<script>', '<script>\n' + cache + transactions + gacha + ui + '\n', 1)
    return src


def install_release_tools(src):
    """Keep fixed-version resource hooks and consented update helpers in full imports."""
    html = src['replaceString']
    scripts = []
    for name, marker in [('fixed-release-client.js', 'DREAM_FIXED_RELEASE_CLIENT'),
                         ('fixed-runtime.js', 'DREAM_FIXED_RUNTIME'),
                         ('regex-update-guard.js', 'DREAM_REGEX_UPDATE_GUARD'),
                         ('release-updates.js', 'DREAM_RELEASE_UPDATES'),
                         ('standalone-bootstrap.js', 'DREAM_STANDALONE_BOOTSTRAP'),
                         ('script-installer.js', 'DREAM_SCRIPT_INSTALLER'),
                         ('fixed-migration.js', 'DREAM_FIXED_MIGRATION'),
                         ('update-center.js', 'DREAM_UPDATE_CENTER')]:
        code = open(os.path.join(ROOT, 'source', name), encoding='utf-8').read().rstrip()
        code = code.replace(f'/* {marker}_BEGIN */', '').replace(f'/* {marker}_END */', '').strip()
        if '</script' in code.lower():
            raise SystemExit(f'{name} 包含不安全的 HTML 脚本结束标签')
        html = re.sub(r'\s*/\* ' + marker + r'_BEGIN \*/.*?/\* ' + marker + r'_END \*/\s*',
                      '\n', html, flags=re.S)
        scripts.append(f'/* {marker}_BEGIN */\n{code}\n/* {marker}_END */')
    src['replaceString'] = re.sub(r'\s*</script>', lambda match: '\n' + '\n'.join(scripts) + '\n</script>', html, count=1)
    return src


def split_render(html):
    if html.startswith('```html\n'):
        html = html[len('```html\n'):]
    html = html.rstrip()
    if html.endswith('```'):
        html = html[:-3].rstrip()
    m = re.fullmatch(r'<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>'
                     r'<style>(?P<css>.*?)</style></head><body>(?P<body>.*?)<script>(?P<js>.*)</script></body></html>', html, re.S)
    if not m:
        raise SystemExit('完整版结构与预期不符：需要 head 内唯一 <style> 与 body 末尾唯一 <script>')
    css, body, js = m.group('css'), m.group('body'), m.group('js')
    if '</script' in js or '<script' in body:
        raise SystemExit('出现额外 <script>，无法安全拆分')
    if body.count('$1') == 1 and body.count('$2') == 1:
        return css, body.replace('$2', PLACEHOLDER).replace('$1', EXPR_PLACEHOLDER), js
    if body.count('$1') == 1 and '$2' not in body:
        # 表情差分之前的完整版只有一个捕获组（正文）；外链正文没有表情插槽，信件按 1 号显示。
        return css, body.replace('$1', PLACEHOLDER), js
    raise SystemExit('正文中应恰好各有一个 $1（表情序号）与 $2（信件正文）占位')


def write_asset(name, ext, text):
    data = text.encode('utf-8')
    sha = hashlib.sha256(data).hexdigest()
    rel = f'dist/{name}.{sha[:12]}.{ext}'
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        with open(path, 'wb') as f:
            f.write(data)
    return {'path': rel, 'bytes': len(data), 'sha256': sha}


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    src = json.load(open(sys.argv[1], encoding='utf-8'))
    # The extracted editable sources also generate the optional full-regex compatibility release.
    canonical = os.path.join(ROOT, 'source', '读者对话渲染.json')
    if os.path.normcase(os.path.abspath(sys.argv[1])) == os.path.normcase(canonical) and os.path.isfile(os.path.join(ROOT, 'source', 'legacy-reader.js')):
        def source(name):
            return open(os.path.join(ROOT, 'source', name), encoding='utf-8').read()
        body = source('legacy-body.html')
        if body.count(PLACEHOLDER) != 1 or body.count(EXPR_PLACEHOLDER) != 1:
            raise SystemExit('legacy-body.html 需要恰好一个正文插槽与一个表情插槽')
        catalog = source('expr-catalog.js').strip()
        if '</script' in catalog.lower() or re.search(r'\$(?:\d|<)|\{\{|<user>|<(?:bot|char)>', catalog, re.I):
            raise SystemExit('expr-catalog.js 含有脚本结束标签、正则替换记号或酒馆宏')
        # 完整版与外链版用同一条来信正则：$1 表情序号写到根节点 data-dream-expr，$2 正文。
        src['findRegex'] = DREAM_FIND_REGEX
        src['replaceString'] = ('```html\n<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><style>'
                                + source('legacy-reader.css') + '</style></head><body>' + body.replace(PLACEHOLDER, '$2').replace(EXPR_PLACEHOLDER, '$1')
                                + '<script>' + catalog + '\n;' + source('booksea-album.js')
                                + ('\n;' + source('core-manager.js') if os.path.isfile(os.path.join(ROOT, 'source', 'core-manager.js')) else '')
                                + ('\n;' + source('extra-settings.js') if os.path.isfile(os.path.join(ROOT, 'source', 'extra-settings.js')) else '')
                                + '\n;' + source('legacy-reader.js')
                                + ('\n;' + source('template-system.js') if os.path.isfile(os.path.join(ROOT, 'source', 'template-system.js')) else '')
                                + ('\n;' + source('reader-ui-switch.js') if os.path.isfile(os.path.join(ROOT, 'source', 'reader-ui-switch.js')) else '')
                                + '</script></body></html>\n```')
    src = install_release_tools(install_profile_cache(src))
    with open(sys.argv[1], 'w', encoding='utf-8', newline='\n') as f:
        json.dump(src, f, ensure_ascii=False, indent=2)
        f.write('\n')
    current_manifest = os.path.join(ROOT, 'release-manifest.json')
    version = sys.argv[2] if len(sys.argv) > 2 else json.load(open(current_manifest, encoding='utf-8'))['version']
    css, body, js = split_render(src['replaceString'])
    files = {'reader.css': write_asset('reader', 'css', css), 'reader-body.html': write_asset('reader-body', 'html', body),
             'reader.js': write_asset('reader', 'js', js)}
    for name, path in [('reader-runtime.js', 'dist/reader-runtime.js'), ('reader-letter.json', 'regex/读者对话渲染-脚本版.json')]:
        if os.path.isfile(os.path.join(ROOT, path)):
            data = open(os.path.join(ROOT, path), 'rb').read()
            files[name] = {'path': path, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
    manifest = {'schema': 1, 'name': 'dream-reader-render', 'version': version, 'license': 'LICENSE', 'files': files}
    with open(os.path.join(ROOT, 'release-manifest.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')
    loader = open(os.path.join(ROOT, 'tools', 'loader.html'), encoding='utf-8').read().rstrip('\n')
    loader = loader.replace('__BASES__', json.dumps(BASES))
    regex = dict(src)
    regex['id'] = 'b1c5a3f2-1007-4e0a-9d7e-5a1e0c0d1007'
    regex['scriptName'] = '读者对话渲染-外链版'
    # 加载器固定按 $1 表情序号、$2 正文取值（tools/loader.html），与输入的完整版用哪一版正则无关。
    regex['findRegex'] = DREAM_FIND_REGEX
    regex['replaceString'] = '```html\n' + loader + '\n```'
    os.makedirs(os.path.join(ROOT, 'regex'), exist_ok=True)
    with open(os.path.join(ROOT, 'regex', '读者对话渲染-外链版.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(regex, f, ensure_ascii=False, indent=2)
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
