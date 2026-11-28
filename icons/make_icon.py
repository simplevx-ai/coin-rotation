"""순환매 연습 앱 아이콘 — 남색→초록 그라데이션, 순환 화살표 안에 비트코인 ₿, 아래 '순환매 연습'.
사용: python make_icon.py OUT_DIR"""
import sys, math
from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1]
FONT = r'C:\Windows\Fonts\malgunbd.ttf'
SEG = r'C:\Windows\Fonts\seguisb.ttf'
C1, C2 = (11, 31, 75), (22, 140, 96)


def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw(S, maskable):
    g = Image.new('RGB', (64, 64))
    p = g.load()
    for y in range(64):
        for x in range(64):
            p[x, y] = lerp(C1, C2, (x + y) / 126)
    im = g.resize((S, S), Image.BICUBIC).convert('RGBA')
    d = ImageDraw.Draw(im, 'RGBA')
    k = 0.70 if maskable else 1.0
    u = S * k / 100; o = (S - S * k) / 2
    X = lambda v: o + v * u
    cx, cy, r = 50, 40, 25
    w = max(3, int(6 * u))
    # 두 개의 반원 화살표
    for a0, a1, col in [(200, 340, (255, 214, 92)), (20, 160, (255, 255, 255))]:
        d.arc([X(cx - r), X(cy - r), X(cx + r), X(cy + r)], a0, a1, fill=col, width=w)
        ang = math.radians(a1)
        tx, ty = cx + r * math.cos(ang), cy + r * math.sin(ang)
        tan = ang + math.pi / 2
        pts = []
        for da, rr in [(0, 0), (2.5, 8), (-2.5, 8)]:
            pass
        hx, hy = math.cos(tan), math.sin(tan)
        nx, ny = math.cos(ang), math.sin(ang)
        tip = (tx + hx * 7, ty + hy * 7)
        b1 = (tx + nx * 6, ty + ny * 6)
        b2 = (tx - nx * 6, ty - ny * 6)
        d.polygon([(X(tip[0]), X(tip[1])), (X(b1[0]), X(b1[1])), (X(b2[0]), X(b2[1]))], fill=col)
    try:
        fb = ImageFont.truetype(SEG, int(30 * u))
    except OSError:
        fb = ImageFont.truetype(FONT, int(30 * u))
    d.text((X(cx), X(cy + 1)), '₿', font=fb, fill=(255, 255, 255), anchor='mm')
    f = ImageFont.truetype(FONT, int(13 * u))
    d.text((S / 2, o + 84 * u), '순환매 연습', font=f, fill=(255, 255, 255), anchor='mm')
    if not maskable:
        m = Image.new('L', (S, S), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
        im.putalpha(m)
    return im


draw(192, False).save(OUT + '/icon-192.png')
draw(512, False).save(OUT + '/icon-512.png')
draw(512, True).save(OUT + '/icon-maskable-512.png')
print('ok')
