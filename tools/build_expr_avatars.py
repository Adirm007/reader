#!/usr/bin/env python3
"""由差分立绘合成同步的差分头像（plan 4.2：立绘驱动头像，立绘与头像同一张图裁出，不会穿帮）。

用法（在仓库根目录）：
    python tools/build_expr_avatars.py [--theme cafe] [--appearance default] [--size 384] [--force] [--dry-run]
然后运行 python tools/export_expr_assets.py 给新头像改成带哈希的文件名并写清单。

读  assets/ui/expr/{theme}/{appearance}/standing/NNN_key[.sha8].webp
写  assets/ui/expr/{theme}/{appearance}/avatar/NNN_key.webp（已有同序号头像时跳过，--force 重做）

裁切框（头肩区，正方形）：
  · 优先读同一形象目录里的 face.json：{"x": 左, "y": 上, "w": 宽, "h": 高}，单位是立绘像素，框住眉眼口鼻。同一套
    47 组差分共用画幅与站位（plan 2.2），框一次即可；可以人工标，也可以由人脸检测脚本写出。
  · 没有 face.json 时按透明通道估计：最上方的不透明行是头顶，取头顶往下约 13% 人物高度的头部带的左右边界，
    以头部中心为中心、头宽约 2.3 倍为边长（含肩），头顶上方留 8% 边长。
底板：对应主题的固定信件背景（ui/assets.json 的 {theme}/letter-scene：咖啡馆书架暖光、盛夏蓝天海景、水墨雨景江南），
按正方形铺满后轻微虚化并压暗边角；人物加一层柔和投影，并按底板平均色做少量色温协调。
需要 Pillow（pip install pillow）。没有差分立绘时直接跳过。
"""
import argparse, json, os, re, sys

THEMES = ('cafe', 'summer', 'ink')
NAME = re.compile(r'^(\d{3})_([a-z0-9_]+)(?:\.[0-9a-f]{8})?\.webp$')
# 主题底板缺失时的后备底色（与三套信件场景的主色接近）。
PLATE_COLORS = {'cafe': (58, 42, 32), 'summer': (143, 201, 232), 'ink': (232, 226, 210)}


def load_pillow():
    try:
        from PIL import Image, ImageFilter, ImageOps  # noqa: F401
        return Image, ImageFilter, ImageOps
    except ImportError:
        raise SystemExit('需要 Pillow：pip install pillow')


def scene_path(root, theme):
    try:
        files = json.load(open(os.path.join(root, 'ui', 'assets.json'), encoding='utf-8'))['files']
        path = os.path.join(root, files[f'{theme}/letter-scene']['path'])
        return path if os.path.isfile(path) else None
    except (OSError, ValueError, KeyError):
        return None


def face_box(standing, face_file):
    """(left, top, side) of the head-and-shoulders square in sprite pixels."""
    width, height = standing.size
    if face_file and os.path.isfile(face_file):
        box = json.load(open(face_file, encoding='utf-8'))
        x, y, w, h = (float(box[k]) for k in ('x', 'y', 'w', 'h'))
        side = max(w, h) * 2.4
        return x + w / 2 - side / 2, y + h * 0.45 - side * 0.42, side
    alpha = standing.getchannel('A').point(lambda v: 255 if v > 32 else 0)
    figure = alpha.getbbox()
    if not figure:
        side = min(width, height) * 0.5
        return (width - side) / 2, height * 0.04, side
    top, figure_height = figure[1], figure[3] - figure[1]
    band = alpha.crop((0, top, width, min(height, top + max(8, int(figure_height * 0.13)))))
    head = band.getbbox() or (figure[0], 0, figure[2], 1)
    head_width = max(1, head[2] - head[0])
    side = min(max(head_width * 2.3, width * 0.22), width * 0.7)
    center = (head[0] + head[2]) / 2
    return center - side / 2, top - side * 0.08, side


def compose(Image, ImageFilter, standing, plate, box, size):
    left, top, side = box
    crop = standing.crop((int(round(left)), int(round(top)), int(round(left + side)), int(round(top + side))))
    figure = crop.resize((size, size), Image.LANCZOS)
    if plate is None:
        backdrop = Image.new('RGBA', (size, size), (128, 128, 128, 255))
    else:
        backdrop = plate.copy()
    # Soft focus on the backdrop and a light vignette keep the face the brightest, sharpest part.
    backdrop = backdrop.filter(ImageFilter.GaussianBlur(radius=max(1, size // 160)))
    vignette = Image.radial_gradient('L').resize((size, size)).point(lambda v: int(v * 0.35))
    backdrop = Image.composite(Image.new('RGBA', (size, size), (0, 0, 0, 255)), backdrop, vignette)
    mean = backdrop.resize((1, 1), Image.BOX).getpixel((0, 0))
    # Light harmony: a 6% pull of the figure's colour towards the backdrop's mean colour.
    tint = Image.new('RGBA', (size, size), (mean[0], mean[1], mean[2], 255))
    rgb = Image.blend(figure.convert('RGB'), tint.convert('RGB'), 0.06).convert('RGBA')
    rgb.putalpha(figure.getchannel('A'))
    shadow_alpha = figure.getchannel('A').filter(ImageFilter.GaussianBlur(radius=max(2, size // 48))).point(lambda v: int(v * 0.38))
    shadow = Image.new('RGBA', (size, size), (12, 8, 6, 0))
    shadow.putalpha(shadow_alpha)
    out = backdrop.copy()
    out.alpha_composite(shadow, (0, max(1, size // 96)))
    out.alpha_composite(rgb)
    return out.convert('RGB')


def plate_for(Image, ImageOps, root, theme, size, cache):
    if theme in cache:
        return cache[theme]
    path = scene_path(root, theme)
    if path:
        plate = ImageOps.fit(Image.open(path).convert('RGBA'), (size, size), Image.LANCZOS)
    else:
        plate = Image.new('RGBA', (size, size), PLATE_COLORS[theme] + (255,))
    cache[theme] = plate
    return plate


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--theme', choices=THEMES)
    parser.add_argument('--appearance')
    parser.add_argument('--size', type=int, default=384, choices=(256, 384, 512))
    parser.add_argument('--force', action='store_true', help='重做已有的头像')
    parser.add_argument('--dry-run', action='store_true', help='只打印裁切框')
    parser.add_argument('--root', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))), help=argparse.SUPPRESS)
    args = parser.parse_args()
    root = os.path.abspath(args.root)
    base = os.path.join(root, 'assets', 'ui', 'expr')
    jobs = []
    if os.path.isdir(base):
        for theme in THEMES:
            if args.theme and theme != args.theme or not os.path.isdir(os.path.join(base, theme)):
                continue
            for outfit in sorted(os.listdir(os.path.join(base, theme))):
                if args.appearance and outfit != args.appearance:
                    continue
                standing_dir = os.path.join(base, theme, outfit, 'standing')
                if not os.path.isdir(standing_dir):
                    continue
                for name in sorted(os.listdir(standing_dir)):
                    m = NAME.match(name)
                    if m and int(m.group(1)) > 1:
                        jobs.append((theme, outfit, name, f'{m.group(1)}_{m.group(2)}'))
    if not jobs:
        print('没有找到差分立绘（assets/ui/expr/{theme}/{appearance}/standing/NNN_key.webp），跳过', file=sys.stderr)
        print(json.dumps({'written': 0}))
        return
    Image, ImageFilter, ImageOps = load_pillow()
    plates, written, skipped = {}, [], []
    for theme, outfit, name, stem in jobs:
        outfit_dir = os.path.join(base, theme, outfit)
        avatar_dir = os.path.join(outfit_dir, 'avatar')
        existing = [item for item in (os.listdir(avatar_dir) if os.path.isdir(avatar_dir) else []) if item.startswith(stem + '.')]
        if existing and not args.force:
            skipped.append(f'{theme}/{outfit}/{stem}')
            continue
        standing = Image.open(os.path.join(outfit_dir, 'standing', name)).convert('RGBA')
        box = face_box(standing, os.path.join(outfit_dir, 'face.json'))
        if args.dry_run:
            print(f'{theme}/{outfit}/{stem}: left={box[0]:.0f} top={box[1]:.0f} side={box[2]:.0f}')
            continue
        avatar = compose(Image, ImageFilter, standing, plate_for(Image, ImageOps, root, theme, args.size, plates), box, args.size)
        os.makedirs(avatar_dir, exist_ok=True)
        for old in existing:
            os.remove(os.path.join(avatar_dir, old))
        avatar.save(os.path.join(avatar_dir, stem + '.webp'), 'WEBP', quality=88, method=6)
        written.append(f'{theme}/{outfit}/avatar/{stem}.webp')
    print(json.dumps({'written': len(written), 'skipped': len(skipped), 'files': written}, ensure_ascii=False, indent=2))
    if written:
        print('下一步：python tools/export_expr_assets.py（改成带哈希的文件名并写清单）', file=sys.stderr)


if __name__ == '__main__':
    main()
