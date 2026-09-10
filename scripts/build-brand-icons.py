# build-brand-icons.py — 从 app-icon-1024.png 重建全套品牌图标
# 1) 按亮度分割鲸鱼原画，切掉圆角方外渗出的暗色光晕；2) 用品牌色重建干净圆角方徽章；
# 3) 产出 Windows 全尺寸 PNG + ico、Android mipmap 多密度 + 自适应图标、mobile PWA 多尺寸。
# 徽章几何与配色见 client/build/brand/palette.txt；校验见 scripts/check-brand-assets.ps1。
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BRAND = ROOT / 'client/build/brand'
MOBILE_ASSETS = ROOT / 'mobile/assets'
ANDROID_RES = ROOT / 'android/app/src/main/res'
SRC = BRAND / 'app-icon-1024.png'

NAVY = (14, 30, 51)        # 0E1E33 Deep Ocean Navy
NAVY_LIGHT = (22, 48, 79)  # 16304F 深海顶点（渐变过渡用）

S = 1024
BADGEBox = (62, 62, S - 62, S - 62)   # 徽章方：画布 87.9%
BADGE_RADIUS = 210


def whale_rgba(src):
    """从原图中按亮度分割出鲸鱼原画（含水花），背景暗 navy 光晕全部剔除。"""
    a = np.asarray(src.convert('RGBA')).astype(np.int16)
    brightness = a[..., :3].mean(axis=2)
    dark = brightness < 96
    labels, _ = ndimage.label(dark)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    border = border[border != 0]
    bg = np.isin(labels, border)
    art = ~bg
    lab, n = ndimage.label(art)
    if n > 1:
        sizes = ndimage.sum(art, lab, range(1, n + 1))
        keep = np.zeros_like(art)
        for i, s in enumerate(sizes, start=1):
            if s >= 64:
                keep |= (lab == i)
        art = keep
    ys, xs = np.where(art)
    pad = 6
    box = (max(0, xs.min() - pad), max(0, ys.min() - pad),
           min(S, xs.max() + pad + 1), min(S, ys.max() + pad + 1))
    rgb = np.asarray(src.convert('RGB'))[box[1]:box[3], box[0]:box[2]]
    alpha = np.where(art[box[1]:box[3], box[0]:box[2]], 255, 0).astype(np.uint8)
    alpha = np.asarray(Image.fromarray(alpha, 'L').filter(ImageFilter.GaussianBlur(1.1)))
    out = np.dstack([rgb, alpha]).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def badge_base(full_bleed=False):
    """干净圆角方徽章：无外部光晕，品牌 navy 垂直渐变。full_bleed 用于 maskable。"""
    top = np.array(NAVY_LIGHT, float)
    bot = np.array(NAVY, float)
    t = np.linspace(0, 1, S)[:, None, None]
    rows = (top[None, None, :] * (1 - t) + bot[None, None, :] * t)
    grad = np.repeat(rows, S, axis=1).astype(np.uint8)
    img = np.dstack([grad, np.full((S, S), 255, np.uint8)])
    mask = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(mask)
    if full_bleed:
        d.rectangle((0, 0, S, S), fill=255)
    else:
        d.rounded_rectangle(BADGEBox, radius=BADGE_RADIUS, fill=255)
    out = Image.fromarray(img, 'RGBA')
    out.putalpha(mask)
    return out


def compose(badge, art, content=0.74):
    """把鲸鱼原画按比例放进徽章中心。"""
    bw = badge.width
    w, h = art.size
    scale = min(bw * content / w, bw * content / h)
    art2 = art.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.LANCZOS)
    badge = badge.copy()
    badge.alpha_composite(art2, ((bw - art2.width) // 2, (bw - art2.height) // 2))
    return badge


def save_png(img, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format='PNG')


def main():
    src = Image.open(SRC)
    art = whale_rgba(src)

    square = compose(badge_base(False), art)
    bleed = compose(badge_base(True), art)

    # Windows 全尺寸 PNG
    for size in (1024, 512, 256, 128, 64, 48, 32, 16):
        img = square if size == 1024 else square.resize((size, size), Image.LANCZOS)
        save_png(img, BRAND / f'app-icon-{size}.png')

    # Windows ico（多尺寸内嵌）
    ico_src = square.resize((256, 256), Image.LANCZOS)
    ico_src.save(ROOT / 'client/build/icon-v2.ico', format='ICO',
                 sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])

    # Android：传统 mipmap + 自适应前景（108dp 网格，内容缩至 66.7% 落入安全区）
    densities = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
    fg_ratio = 72.0 / 108.0
    for dpi, size in densities.items():
        d = ANDROID_RES / f'mipmap-{dpi}'
        save_png(square.resize((size, size), Image.LANCZOS), d / 'app_icon.png')
        grid = size * 108 // 48
        inner = int(grid * fg_ratio)
        fg = Image.new('RGBA', (grid, grid), (0, 0, 0, 0))
        fg.alpha_composite(square.resize((inner, inner), Image.LANCZOS),
                           ((grid - inner) // 2, (grid - inner) // 2))
        save_png(fg, d / 'app_icon_fg.png')

    # mobile PWA：与桌面 128 逐字节一致，另补 192/512 与 maskable
    save_png(square.resize((128, 128), Image.LANCZOS), MOBILE_ASSETS / 'app-icon-128.png')
    save_png(square.resize((192, 192), Image.LANCZOS), MOBILE_ASSETS / 'app-icon-192.png')
    save_png(square.resize((512, 512), Image.LANCZOS), MOBILE_ASSETS / 'app-icon-512.png')
    save_png(bleed.resize((512, 512), Image.LANCZOS), MOBILE_ASSETS / 'app-icon-512-maskable.png')

    # 验证拼图：小尺寸行 + 明暗底上的 128/256 + 自适应前景圆蒙版
    sheet = Image.new('RGB', (1180, 640), (247, 248, 245))
    dr = ImageDraw.Draw(sheet)
    x = 20
    for size in (16, 32, 48, 64):
        sheet.paste(square.resize((size, size), Image.LANCZOS), (x, 20), square.resize((size, size), Image.LANCZOS))
        x += size + 18
    dr.text((20, 96), f'16/32/48/64 on paper', fill=(20, 33, 46))
    dark_bg = Image.new('RGB', (300, 300), (11, 18, 32))
    for i, size in enumerate((128, 256)):
        img = square.resize((size, size), Image.LANCZOS) if size != 128 else square.resize((128, 128), Image.LANCZOS)
        pos = (20 if i == 0 else 160, 20 if i == 0 else 60)
    sheet.paste(dark_bg, (20, 130))
    s128 = square.resize((128, 128), Image.LANCZOS)
    sheet.paste(s128, (40, 150), s128)
    s256 = square.resize((256, 256), Image.LANCZOS)
    sheet.paste(s256, (330, 20), s256)
    # 自适应前景圆形蒙版预览（外圈=背景色安全区演示）
    grid = 432
    inner = int(grid * fg_ratio)
    fg = Image.new('RGBA', (grid, grid), (0, 0, 0, 0))
    fg.alpha_composite(square.resize((inner, inner), Image.LANCZOS), ((grid - inner) // 2, (grid - inner) // 2))
    circle = Image.new('L', (grid, grid), 0)
    ImageDraw.Draw(circle).ellipse((0, 0, grid, grid), fill=255)
    preview = Image.new('RGB', (grid, grid), (180, 190, 186))
    preview.paste(fg, (0, 0), fg)
    from PIL import ImageChops
    keep = Image.new('L', (grid, grid), 255)
    pm = Image.composite(keep, Image.new('L', (grid, grid), 0), circle)
    preview.putalpha(pm)
    sheet.paste(preview.resize((300, 300)), (660, 20), preview.resize((300, 300)))
    dr.text((660, 330), 'adaptive fg in circle mask', fill=(20, 33, 46))
    out = ROOT / 'output/verification/G1/20260910-brand-icons/contact-sheet.png'
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out)
    print('done ->', out)


if __name__ == '__main__':
    main()
