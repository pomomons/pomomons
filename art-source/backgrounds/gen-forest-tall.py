"""PomoMons forest background generator.

Pixel-art trees / mountains / clouds on a coarse art grid (one art pixel =
P CSS px), composited over a smooth (non-pixel) sky gradient. Output is a
fixed-size image meant to be shown at its natural CSS size, centred, so
smaller screens crop it instead of rescaling it.

usage: python gen.py OUTDIR [seed]
"""
import sys, math, random
from PIL import Image, ImageDraw

OUT = sys.argv[1]
SEED = int(sys.argv[2]) if len(sys.argv) > 2 else 7

P = 5                    # CSS px per art pixel (matches today's on-screen block size)
CSS_W, CSS_H = 2560, 1440
AW, AH = CSS_W // P, CSS_H // P          # 512 x 288 art grid
DPR = 1                  # shipped at 1x; CSS scales it with image-rendering: pixelated
CX = AW // 2
HORIZON = 136            # art row of the glow centre (y = 680 CSS)

PAL = {
    #            green              red
    'cloud':   ((254, 205, 136), (253, 170, 104)),
    'cloudSh': ((232, 168, 104), (236, 128, 80)),
    'mtnFar':  ((86, 116, 66),   (170, 54, 40)),
    'mtnNear': ((60, 98, 54),    (142, 38, 31)),
    'far':     ((47, 86, 46),    (118, 27, 25)),
    'mid':     ((32, 68, 37),    (94, 16, 18)),
    'near':    ((20, 50, 28),    (72, 9, 13)),
    'giant':   ((9, 35, 19),     (56, 5, 10)),
    'giantHi': ((76, 100, 40),   (150, 32, 24)),
    'midHi':   ((44, 82, 44),    (112, 24, 22)),
    'nearHi':  ((40, 70, 34),    (104, 20, 19)),
    'floor':   ((8, 33, 19),     (55, 4, 8)),
}
SKY = [  # (dy in CSS px from horizon, green, red)
    (-700, (15, 48, 28),   (74, 5, 11)),
    (-430, (19, 56, 32),   (83, 6, 13)),
    (-330, (28, 67, 37),   (102, 12, 16)),
    (-230, (47, 89, 50),   (128, 22, 22)),
    (-150, (90, 108, 61),  (156, 34, 29)),
    (-90,  (150, 130, 72), (196, 56, 38)),
    (-40,  (215, 162, 92), (236, 106, 62)),
    (0,    (252, 188, 110),(253, 146, 80)),
    (800,  (252, 188, 110),(253, 146, 80)),
]

def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def build(mode):
    m = 0 if mode == 'green' else 1
    C = {k: v[m] for k, v in PAL.items()}
    rng = random.Random(SEED)          # same composition in both modes

    art = Image.new('RGBA', (AW, AH), (0, 0, 0, 0))
    apx = art.load()

    def paint_mask(mask, bbox, colfn):
        mp = mask.load()
        x0, y0, x1, y1 = bbox
        for y in range(max(0, y0), min(AH, y1 + 1)):
            for x in range(max(0, x0), min(AW, x1 + 1)):
                if mp[x, y]:
                    c = colfn(x, y, mp)
                    if c:
                        apx[x, y] = c + (255,)

    # ---------- clouds ----------
    def cloud(cx, base, w):
        mask = Image.new('L', (AW, AH), 0)
        d = ImageDraw.Draw(mask)
        d.rectangle([cx - w * 0.55, base - 1, cx + w * 0.55, base], fill=1)
        n = max(3, w // 9 + 2)
        peak = rng.uniform(-0.2, 0.2)
        rmax = max(3.5, w * 0.17)
        for j in range(n):
            t = (j + rng.uniform(0.2, 0.8)) / n - 0.5
            px = cx + t * w * 0.9
            r = max(1.5, rmax * (1 - 1.3 * abs(t - peak)) * rng.uniform(0.6, 1.0) * (1.0 if j % 2 else 0.72))
            d.ellipse([px - r * 1.15, base - r * 2, px + r * 1.15, base + 1], fill=1)
        d.rectangle([cx - w, base + 1, cx + w, base + 12], fill=0)    # flat bottom
        # a few stray wisps along the base line
        for k in range(rng.randint(1, 3)):
            wx = cx + rng.choice((-1, 1)) * (w * 0.55 + rng.uniform(2, 9))
            ww = rng.uniform(3, 8)
            d.rectangle([wx - ww, base, wx + ww, base], fill=1)
        def sh(x, y, mp):
            if y >= base - 1 and y > base - 2: return C['cloudSh']
            return C['cloud']
        paint_mask(mask, (int(cx - w * 1.2), base - 40, int(cx + w * 1.2), base), sh)

    for cx, base, w in [(62, 104, 56), (140, 117, 72), (196, 95, 30), (26, 121, 30),
                        (330, 100, 44), (404, 115, 78), (474, 103, 48), (222, 126, 26)]:
        cloud(cx, base, w)

    # ---------- mountains ----------
    def ridge(peaks, rough, seed_off):
        r2 = random.Random(SEED + seed_off)
        hts = [min(py + abs(x - px) * sl for px, py, sl in peaks) for x in range(AW)]
        noise = [0.0] * AW
        step, amp = 64, rough
        while step >= 1:
            pts = [r2.uniform(-amp, amp) for _ in range(AW // step + 2)]
            for x in range(AW):
                i, f = divmod(x / step, 1)
                i = int(i)
                noise[x] += pts[i] * (1 - f) + pts[i + 1] * f
            step //= 2
            amp *= 0.52
        return [round(h + n) for h, n in zip(hts, noise)]

    far = ridge([(30, 114, .5), (118, 104, .42), (196, 118, .55), (256, 130, .7),
                 (320, 116, .55), (402, 102, .42), (488, 112, .5)], 5.0, 11)
    near = ridge([(64, 126, .5), (160, 130, .55), (256, 144, .6), (352, 128, .5),
                  (446, 122, .5)], 4.0, 23)
    for x in range(AW):
        for y in range(max(0, far[x]), AH):
            apx[x, y] = C['mtnFar'] + (255,)
        for y in range(max(0, near[x]), AH):
            apx[x, y] = C['mtnNear'] + (255,)

    # ---------- trees ----------
    def pine(cx, top, base, maxw, col, hi=None, light=0, hi_w=1, sp=(0.05, 0.08), gap=0.1):
        """A pine whose branches reach out: limbs alternate sides at their
        own heights and end in bushy, drooping needle clumps.
        Mask value 1 = may catch light, 2 = stays in shadow."""
        mask = Image.new('L', (AW, AH), 0)
        d = ImageDraw.Draw(mask)
        H = base - top
        tw = max(1, round(H / 48))
        d.rectangle([cx - tw // 2, top + 2, cx + (tw - 1) // 2, base + 6], fill=2)
        d.line([(cx, top), (cx, top + 4)], fill=1)
        for s in (-1, 1):
            y = top + 2 + (rng.uniform(0.3, 0.7) * H * sp[0] if s > 0 else 0)
            while y < base:
                t = (y - top) / H
                spacing = max(2.5, H * rng.uniform(*sp) * (0.6 + 0.8 * t))
                if t > 0.1 and rng.random() < gap * (1 + 3.5 * max(0, t - 0.55)):
                    y += spacing
                    continue
                L = max(2.0, maxw * (0.07 + 0.93 * t ** 0.75) * rng.uniform(0.45, 1.2))
                dr = L * (rng.uniform(0.08, 0.3) * min(1, t * 2) - 0.45 * max(0, 0.3 - t))
                if H > 100:
                    d.line([(cx, y), (cx + s * L * 0.9, y + dr * 0.8)], fill=2, width=1)
                fs = rng.uniform(0.05, 0.35) if L > 10 else 0.0
                npf = max(1, int(L * (1 - fs) / 3.2))
                v = 1 if rng.random() < 0.85 else 2
                for k in range(npf):
                    f = fs + (1 - fs) * (k + 0.5) / npf
                    px = cx + s * L * f
                    py = y + dr * f ** 1.5
                    ry = max(1.2, spacing * rng.uniform(0.36, 0.52) * (1 - 0.3 * f))
                    rx = ry * rng.uniform(1.3, 1.9)
                    d.ellipse([px - rx, py - ry * 0.6, px + rx, py + ry * 0.8], fill=v)
                    # bumpy needle tops: small puffs riding on the clump
                    for q in range(rng.randint(1, 3)):
                        qx = px + rng.uniform(-rx * 0.7, rx * 0.7)
                        qr = ry * rng.uniform(0.45, 0.75)
                        qy = py - ry * 0.45 + rng.uniform(-0.5, 0.8)
                        d.ellipse([qx - qr * 1.2, qy - qr, qx + qr * 1.2, qy + qr], fill=v)
                    # needles hanging under the clump, attached to it
                    for q in range(int(rx)):
                        if rng.random() < 0.35:
                            qx = round(px - rx * 0.85 + 1.7 * rx * rng.random())
                            d.line([(qx, round(py + ry * 0.5)), (qx, round(py + ry * 0.8 + 0.6))], fill=v)
                if fs > 0:   # foliage hugging the trunk end of the limb
                    d.ellipse([cx - 2 - L * fs * 0.6, y - spacing * 0.35, cx + 2 + L * fs * 0.6, y + spacing * 0.3], fill=v)
                y += spacing
        x0, x1 = int(cx - maxw * 1.3 - 4), int(cx + maxw * 1.3 + 4)

        def colfn(x, y, mp):
            if hi and mp[x, y] == 1 and (x - cx) * light >= -1:
                k = 1
                while k <= hi_w and y - k >= 0 and mp[x, y - k]:
                    k += 1
                if k <= hi_w:
                    return hi
            return col
        paint_mask(mask, (x0, top - 1, x1, min(AH - 1, base + 8)), colfn)

    def haze(col, dx, strength, target):
        f = max(0.0, 1 - abs(dx) / 200.0) ** 2 * strength
        return lerp(col, target, f)

    def row_of_trees(n, top_c, top_side, h_rng, w_ratio, colname, hiname, haze_s, fill_from,
                     xs_jit=0.35, hi_w=1):
        col0 = C[colname]
        # dense mass behind the trunks so the sky never shows through below
        for x in range(AW):
            bump = 1.6 * math.sin(x / 5.3 + n) + 1.2 * math.sin(x / 2.1 + 2 * n) + 2 * math.sin(x / 17.0 + n)
            for y in range(fill_from + round(bump), AH):
                apx[x, y] = haze(col0, x - CX, haze_s, C['mtnNear']) + (255,)
        xs = [(i + 0.5 + rng.uniform(-xs_jit, xs_jit)) * AW / n for i in range(n)]
        rng.shuffle(xs)
        for x in xs:
            x = round(x)
            dx = x - CX
            u = min(1, abs(dx) / 256) ** 1.3
            top = round(top_c - (top_c - top_side) * u + rng.uniform(-3, 3))
            H = rng.uniform(*h_rng) * (1 + 0.35 * u)
            col = haze(col0, dx, haze_s, C['mtnNear'])
            hi = haze(C[hiname], dx, haze_s, C['mtnNear']) if hiname else None
            pine(x, top, round(top + H), H * w_ratio, col, hi, light=-1 if dx > 0 else 1, hi_w=hi_w, sp=(0.045, 0.07), gap=0.04)

    #               n  top@ctr top@side  height    w     colour  highlight haze fill-from
    row_of_trees(14, 146, 134, (26, 34), .38, 'far', None, .45, 168)
    row_of_trees(10, 162, 138, (44, 56), .40, 'mid', 'midHi', .35, 194)
    row_of_trees(7, 184, 148, (70, 90), .42, 'near', 'nearHi', .25, 226)

    # giants: tallest at the edges, reaching well over the mountains
    for side in (-1, 1):
        for dist, top, w in [(112, 92, 46), (174, 68, 56), (238, 44, 66)]:
            x = CX + side * (dist + rng.randint(-6, 6))
            pine(x, top + rng.randint(-4, 4), AH + 10, w, C['giant'], C['giantHi'],
                 light=-side, hi_w=2, sp=(0.05, 0.08), gap=0.14)

    # forest floor
    for x in range(AW):
        for y in range(244 + round(2 * math.sin(x / 11.0)), AH):
            apx[x, y] = C['floor'] + (255,)

    # ---------- smooth sky ----------
    SW, SH = CSS_W // 2, CSS_H // 2          # computed at half CSS res, then smoothed up
    sky = Image.new('RGB', (SW, SH))
    stops = [(dy, g if m == 0 else r) for dy, g, r in SKY]
    hz = HORIZON * P
    data = []
    nr = random.Random(1)
    for sy in range(SH):
        for sx in range(SW):
            x, y = sx * 2, sy * 2
            dx = x - CSS_W / 2
            dy = (y - hz) - 0.00007 * dx * dx      # glow arches: sides darker
            for i in range(len(stops) - 1):
                if dy <= stops[i + 1][0]:
                    break
            a, b = stops[i], stops[i + 1]
            t = min(1, max(0, (dy - a[0]) / (b[0] - a[0])))
            t = t * t * (3 - 2 * t)
            n = nr.random() - 0.5
            data.append(tuple(min(255, max(0, round(a[1][k] + (b[1][k] - a[1][k]) * t + n))) for k in range(3)))
    sky.putdata(data)
    full = sky.resize((CSS_W * DPR, CSS_H * DPR), Image.BICUBIC).convert('RGBA')
    big = art.resize((CSS_W * DPR, CSS_H * DPR), Image.NEAREST)
    full.alpha_composite(big)
    full = full.convert('RGB')
    art.save(f'{OUT}/art-{mode}.png')
    full.save(f'{OUT}/forest-tall-{mode}.png')
    full.save(f'{OUT}/forest-tall-{mode}.webp', quality=90, method=6)
    full.resize((CSS_W // 2, CSS_H // 2), Image.LANCZOS).save(f'{OUT}/preview-{mode}.png')
    one = full.resize((CSS_W, CSS_H), Image.NEAREST)
    for vw, vh in [(1440, 900), (390, 844), (1920, 1080)]:
        x0, y0 = (CSS_W - vw) // 2, (CSS_H - vh) // 2
        one.crop((x0, y0, x0 + vw, y0 + vh)).save(f'{OUT}/vp-{mode}-{vw}.png')


for mode in ('green', 'red'):
    build(mode)
print('ok')
