#!/usr/bin/env python3
"""整理表情差分资产并生成每套形象的轻量清单 assets/ui/expr/{theme}/{appearance}/manifest.json。

用法（在仓库根目录）：
    python tools/export_expr_assets.py            整理文件名并写清单
    python tools/export_expr_assets.py --check    只检查，不改任何文件；需要改名或清单过期时退出码为 1（CI 用）
    python tools/export_expr_assets.py --prune    同一序号留下的旧哈希文件一并删除

目录约定（plan 4.1）：
    assets/ui/expr/{theme}/{appearance}/standing/NNN_key.webp   差分立绘（832×1216，透明底 WebP）
    assets/ui/expr/{theme}/{appearance}/avatar/NNN_key.webp     差分头像（256/384/512 正方形 WebP）
NNN 是三位序号（002–047），key 是 source/expr-catalog.js 里同一序号的资产 Key（例如 002_smile）。
没带哈希的文件按内容 SHA-256 前 8 位改名为 NNN_key.<sha8>.webp，清单只记带哈希的文件名。
1 号（neutral）就是 ui/assets.json 里的基准立绘与头像，不放在这里；002–047 全量 46 组对所有形象一视同仁导出。
差分图很大，不进 ui/assets.json 也不打包进 reader-ui.js；前端按需拉每套形象自己的清单，缺项一律显示 1 号基准图。
目录不存在或还没有差分图时直接跳过，不报错。
"""
import argparse, hashlib, json, os, re, struct, sys

THEMES = ('cafe', 'summer', 'ink')
KINDS = ('standing', 'avatar')
NAME = re.compile(r'^(\d{3})_([a-z0-9_]+)(?:\.([0-9a-f]{8}))?\.webp$')


def load_catalog(root):
    """Ids and keys from the shared catalog, so this tool never keeps its own copy."""
    text = open(os.path.join(root, 'source', 'expr-catalog.js'), encoding='utf-8').read()
    m = re.search(r'var KEYS = (\[.*?\]);', text, re.S)
    if not m:
        raise SystemExit('source/expr-catalog.js 里找不到 KEYS')
    keys = json.loads(m.group(1))
    if len(keys) != 47 or len(set(keys)) != 47:
        raise SystemExit('表情目录应有 47 个互不相同的 Key')
    return {i + 1: key for i, key in enumerate(keys)}


def outfits(root):
    """Known outfits per theme, from the base art in ui/assets.json (theme/standing/<id>)."""
    try:
        files = json.load(open(os.path.join(root, 'ui', 'assets.json'), encoding='utf-8'))['files']
    except (OSError, ValueError, KeyError):
        return {}
    known = {}
    for asset_id in files:
        parts = asset_id.split('/')
        if len(parts) == 3 and parts[0] in THEMES and parts[1] == 'standing':
            known.setdefault(parts[0], set()).add(parts[2])
    return known


def webp_size(data):
    """(width, height) of a WebP file, or None when it is not one."""
    if len(data) < 30 or data[:4] != b'RIFF' or data[8:12] != b'WEBP':
        return None
    chunk = data[12:16]
    if chunk == b'VP8X':
        return 1 + int.from_bytes(data[24:27], 'little'), 1 + int.from_bytes(data[27:30], 'little')
    if chunk == b'VP8L' and data[20] == 0x2F:
        bits = int.from_bytes(data[21:25], 'little')
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if chunk == b'VP8 ' and data[23:26] == b'\x9d\x01\x2a':
        width, height = struct.unpack('<HH', data[26:30])
        return width & 0x3FFF, height & 0x3FFF
    return (0, 0)


def export(root, check=False, prune=False, log=print):
    base = os.path.join(root, 'assets', 'ui', 'expr')
    report = {'outfits': 0, 'standing': 0, 'avatar': 0, 'renamed': [], 'written': [], 'removed': [], 'warnings': [], 'stale': []}
    if not os.path.isdir(base):
        log('assets/ui/expr 还不存在：暂无表情差分，跳过（显示端一律使用 1 号基准图）')
        return report
    keys = load_catalog(root)
    known = outfits(root)

    def warn(text):
        report['warnings'].append(text)
        log('警告：' + text)

    for theme in sorted(os.listdir(base)):
        theme_dir = os.path.join(base, theme)
        if not os.path.isdir(theme_dir) or theme.startswith('.'):
            continue
        if theme not in THEMES:
            warn(f'未知主题目录 {theme}，跳过')
            continue
        for outfit in sorted(os.listdir(theme_dir)):
            outfit_dir = os.path.join(theme_dir, outfit)
            if not os.path.isdir(outfit_dir) or outfit.startswith('.'):
                continue
            if known and outfit not in known.get(theme, set()):
                warn(f'{theme}/{outfit} 不是 ui/assets.json 里的形象，跳过')
                continue
            entries = {}
            for kind in KINDS:
                entries[kind] = {}
                kind_dir = os.path.join(outfit_dir, kind)
                if not os.path.isdir(kind_dir):
                    continue
                chosen = {}
                for name in sorted(os.listdir(kind_dir)):
                    path = os.path.join(kind_dir, name)
                    if name.startswith('.') or not os.path.isfile(path):
                        continue
                    m = NAME.match(name)
                    where = f'{theme}/{outfit}/{kind}/{name}'
                    if not m:
                        warn(f'{where} 不是 NNN_key.webp 的命名（或不是 WebP），跳过')
                        continue
                    expr, key, sha8 = int(m.group(1)), m.group(2), m.group(3)
                    if expr == 1:
                        warn(f'{where}：1 号复用基准图（ui/assets.json），这里不收')
                        continue
                    if expr not in keys or keys[expr] != key:
                        warn(f'{where}：序号与 Key 不符，应为 {expr:03d}_{keys.get(expr, "?")}')
                        continue
                    data = open(path, 'rb').read()
                    size = webp_size(data)
                    if size is None:
                        warn(f'{where} 不是有效的 WebP，跳过')
                        continue
                    if kind == 'standing' and size != (0, 0) and size != (832, 1216):
                        warn(f'{where} 尺寸 {size[0]}×{size[1]}，立绘应为 832×1216')
                    if kind == 'avatar' and size != (0, 0) and (size[0] != size[1] or size[0] not in (256, 384, 512)):
                        warn(f'{where} 尺寸 {size[0]}×{size[1]}，头像应为 256/384/512 正方形')
                    digest = hashlib.sha256(data).hexdigest()
                    target = f'{expr:03d}_{key}.{digest[:8]}.webp'
                    if name != target:
                        target_path = os.path.join(kind_dir, target)
                        if check:
                            report['stale'].append(f'{where} 需要改名为 {target}')
                        elif os.path.exists(target_path) and open(target_path, 'rb').read() == data:
                            os.remove(path)
                            report['removed'].append(where)
                        else:
                            os.replace(path, target_path)
                            report['renamed'].append(f'{where} -> {target}')
                    previous = chosen.get(expr)
                    mtime = os.path.getmtime(path if check else os.path.join(kind_dir, target))
                    if previous and previous[0] != target:
                        older, newer = sorted([previous, (target, mtime)], key=lambda item: item[1])
                        warn(f'{theme}/{outfit}/{kind} 的 {expr:03d} 有多个版本，使用较新的 {newer[0]}')
                        if prune and not check:
                            os.remove(os.path.join(kind_dir, older[0]))
                            report['removed'].append(f'{theme}/{outfit}/{kind}/{older[0]}')
                        chosen[expr] = newer
                    else:
                        chosen[expr] = (target, mtime)
                entries[kind] = {str(expr): chosen[expr][0] for expr in sorted(chosen)}
                report[kind] += len(chosen)
            manifest_path = os.path.join(outfit_dir, 'manifest.json')
            exists = os.path.exists(manifest_path)
            old = open(manifest_path, encoding='utf-8').read() if exists else None
            if not entries['standing'] and not entries['avatar']:
                if exists:
                    if check:
                        report['stale'].append(f'{theme}/{outfit}/manifest.json 已经没有对应的差分图')
                    else:
                        os.remove(manifest_path)
                        report['removed'].append(f'{theme}/{outfit}/manifest.json')
                continue
            report['outfits'] += 1
            text = json.dumps({'schema': 1, 'theme': theme, 'appearance': outfit,
                               'standing': entries['standing'], 'avatar': entries['avatar']},
                              ensure_ascii=False, separators=(',', ':')) + '\n'
            if old != text:
                if check:
                    report['stale'].append(f'{theme}/{outfit}/manifest.json 需要重新生成')
                else:
                    with open(manifest_path, 'w', encoding='utf-8', newline='\n') as f:
                        f.write(text)
                    report['written'].append(f'{theme}/{outfit}/manifest.json')
    if not report['outfits'] and not report['stale']:
        log('assets/ui/expr 里还没有表情差分图：跳过（显示端一律使用 1 号基准图）')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--check', action='store_true', help='只检查清单与文件名，不写文件')
    parser.add_argument('--prune', action='store_true', help='删除同一序号的旧哈希文件')
    parser.add_argument('--root', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))), help=argparse.SUPPRESS)
    args = parser.parse_args()
    report = export(os.path.abspath(args.root), check=args.check, prune=args.prune, log=lambda text: print(text, file=sys.stderr))
    print(json.dumps({key: value for key, value in report.items() if value}, ensure_ascii=False, indent=2))
    if args.check and report['stale']:
        sys.exit(1)


if __name__ == '__main__':
    main()
