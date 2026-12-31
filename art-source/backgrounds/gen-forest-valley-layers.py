"""Layers of the forest-valley background, for the drifting clouds.

Same drawing code and seed as gen-forest-valley.py, but saved in pieces so the
clouds can move between the sky and the trees:
  valley-sky-*.webp     the smooth sky, 2560x1440
  valley2-trees-*.png    mountains + trees, see-through sky, 512x288 (shown at 5x)
  glade-clouds-*.png   the 8 cloud shapes stacked top to bottom (shown at 5x)
It prints each cloud's place in its sheet; style-v3.css (.sky-cloud) holds those
numbers. It also restacks the pieces and compares them with the flat picture.

usage: python gen-forest-valley-layers.py OUTDIR 7 REPO_ROOT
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
    'cloud':   ((254, 206, 136), (253, 172, 108)),
    'cloudSh': ((226, 166, 102), (232, 124, 78)),
    'mtnFar':  ((66, 106, 58),   (152, 42, 33)),
    'mtnNear': ((54, 95, 51),    (138, 34, 29)),
    'far':     ((50, 90, 47),    (120, 28, 25)),
    'mid':     ((24, 56, 31),    (82, 13, 17)),
    'near':    ((12, 38, 21),    (60, 6, 11)),
    'front':   ((10, 34, 19),    (54, 5, 10)),
    'giant':   ((9, 35, 19),     (56, 5, 10)),
    'giantHi': ((60, 84, 34),    (134, 24, 20)),
    'midHi':   ((30, 66, 36),    (92, 16, 18)),
    'nearHi':  ((32, 62, 30),    (90, 16, 17)),
    'floor':   ((8, 33, 19),     (55, 4, 8)),
}
SKY = [  # (dy in CSS px from horizon, green, red)
    (-720, (20, 58, 34),   (84, 7, 14)),
    (-450, (28, 68, 38),   (98, 10, 16)),
    (-330, (48, 88, 48),   (118, 18, 20)),
    (-240, (88, 114, 62),  (145, 32, 26)),
    (-165, (146, 136, 74), (180, 54, 38)),
    (-100, (204, 162, 92), (218, 88, 56)),
    (-45,  (248, 192, 116),(250, 144, 88)),
    (0,    (255, 210, 140),(255, 176, 116)),
    (800,  (255, 210, 140),(255, 176, 116)),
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
    PAD = 64                         # room so edge clouds are drawn whole
    clouds = []
    def cloud(cx, base, w):
        cx += PAD
        mask = Image.new('L', (AW + PAD * 2, AH), 0)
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
            return C['cloud']        # one flat colour (no tan shadow band)
        box = mask.getbbox()
        piece = Image.new('RGBA', mask.size, (0, 0, 0, 0))
        piece.paste(C['cloud'] + (255,), (0, 0), mask.point(lambda v: 255 if v else 0))
        i = len(clouds)
        clouds.append((piece.crop(box), box[0] - PAD, box[1], box[2] - box[0], box[3] - box[1]))

    for cx, base, w in [(62, 104, 56), (140, 117, 72), (196, 95, 30), (26, 121, 30),
                        (330, 100, 44), (404, 115, 78), (474, 103, 48), (222, 126, 26)]:
        cloud(cx, base, w)

    # ---------- mountains ----------
    MB = 176                         # base row, hidden behind the trees
    def ridge(peaks, soft, seed, p=1.2, k=5, rough=1.2):
        """A skyline from (x, top row, reach left, reach right) peaks. Peaks are
        blended rather than cut together, so valleys come out rounded, and the
        noise stops at 8px so the line has no small teeth."""
        r2 = random.Random(seed)     # own generator: the trees don't change
        M = 40                       # drawn wider than the art, then trimmed
        N = AW + M * 2
        hs = []
        for i in range(N):
            x = i - M
            acc = 0
            for px, top, wl, wr in peaks:
                t = abs(x - px) / (wl if x < px else wr)
                acc += math.exp((MB - top) * max(0, 1 - t) ** p / k)
            hs.append(k * math.log(acc))
        step, amp = 40, rough
        while step >= 8:
            pts = [r2.uniform(-amp, amp) for _ in range(N // step + 2)]
            for i in range(N):
                q, f = divmod(i / step, 1)
                q = int(q)
                f = f * f * (3 - 2 * f)
                hs[i] += pts[q] * (1 - f) + pts[q + 1] * f
            step //= 2
            amp *= 0.55
        for _ in range(2):
            win = [hs[max(0, i - soft // 2):i + soft // 2 + 1] for i in range(N)]
            hs = [sum(w) / len(w) for w in win]
        ys = [round(MB - h) for h in hs]
        for w in (1, 2, 3):          # flatten nicks and bumps 1-3px wide
            for i in range(1, N - w - 1):
                l, r = ys[i - 1], ys[i + w]
                seg = ys[i:i + w]
                if all(v < min(l, r) for v in seg) or all(v > max(l, r) for v in seg):
                    ys[i:i + w] = [l] * w
        return ys[M:M + AW]

    # "Low valley": balanced around the middle, but not mirrored
    far = ridge([(78, 113, 190, 190), (192, 130, 90, 90), (324, 129, 90, 90),
                 (438, 115, 190, 170), (262, 137, 380, 380)], 7, 23)
    near = ridge([(10, 126, 120, 130), (140, 135, 100, 110), (376, 134, 115, 100),
                  (505, 125, 140, 110), (250, 151, 300, 300)], 5, 24)
    for x in range(AW):
        for y in range(max(0, far[x]), AH):
            apx[x, y] = C['mtnFar'] + (255,)
        for y in range(max(0, near[x]), AH):
            apx[x, y] = C['mtnNear'] + (255,)

    # ---------- trees ----------
    def pine(cx, top, base, maxw, col, hi=None, light=0, hi_w=1, sp=(0.08, 0.11), gap=0.0, draw=True):
        """A soft fir like forest-green's: rounded drooping tiers with a
        scalloped underside and slightly upturned tips, a pointed top.
        Mask value 1 = may catch light, 2 = stays in shadow."""
        mask = Image.new('L', (AW, AH), 0)
        d = ImageDraw.Draw(mask)
        H = base - top
        tw = max(1, round(H / 55))
        d.rectangle([cx - tw // 2, top + 2, cx + (tw - 1) // 2, base + 6], fill=2)
        d.line([(cx, top), (cx, top + max(3, H * 0.06))], fill=1)
        y = top + max(3, H * 0.05)
        while y < base:
            t = (y - top) / H
            h = max(3.0, H * rng.uniform(*sp) * (0.75 + 0.45 * t))
            wl = max(1.5, maxw * (0.08 + 0.92 * t ** 0.85) * rng.uniform(0.85, 1.1))
            wr = max(1.5, maxw * (0.08 + 0.92 * t ** 0.85) * rng.uniform(0.85, 1.1))
            v = 1
            y0 = y - h * 0.8
            yb = y + h * 0.34
            for s, w in ((-1, wl), (1, wr)):
                # mostly a straight cone tier (live site), with a slight sag and
                # a small upturned tip (fir version)
                # cone tier with a thick, blunt limb end that flicks up a little
                tipx, tipy = cx + s * w, yb + h * 0.08
                pts = [(cx, y0),
                       (cx + s * w * 0.55, y0 + (tipy - y0) * 0.58),
                       (tipx - s * 0.5, tipy - h * 0.2),
                       (tipx + s * 0.5, tipy - h * 0.3),
                       (tipx + s * 0.5, tipy)]
                n = max(2, int(w / 2.8))
                for k in range(1, n + 1):
                    f = 1 - k / n
                    bx = cx + s * w * f
                    by = yb - h * 0.06 * f + (0 if k % 2 else -h * 0.18) * (f > 0.1)
                    pts.append((bx, by))
                d.polygon(pts, fill=1 if rng.random() < 0.8 else 2)
            y += h * rng.uniform(0.6, 0.72)
        x0, x1 = int(cx - maxw * 1.3 - 4), int(cx + maxw * 1.3 + 4)

        def colfn(x, y, mp):
            if hi and mp[x, y] == 1 and (x - cx) * light >= -1:
                k = 1
                while k <= hi_w and y - k >= 0 and mp[x, y - k]:
                    k += 1
                if k <= hi_w:
                    return hi
            return col
        if not draw: return
        paint_mask(mask, (x0, top - 1, x1, min(AH - 1, base + 8)), colfn)

    def haze(col, dx, strength, target):
        f = max(0.0, 1 - abs(dx) / 200.0) ** 2 * strength
        return lerp(col, target, f)

    def row_of_trees(n, top_c, top_side, h_rng, w_ratio, colname, hiname, haze_s, fill_from,
                     xs_jit=0.35, hi_w=1):
        col0 = C[colname]
        # dense mass behind the trunks so the sky never shows through below
        fillc = haze(col0, 0, 0, C['mtnNear'])
        canopy = Image.new('L', (AW, AH), 0)
        dc = ImageDraw.Draw(canopy)
        dc.rectangle([0, fill_from + 3, AW, AH], fill=1)
        xx = -4
        while xx < AW + 4:
            r = rng.uniform(3, 7)
            yy = fill_from + rng.uniform(-1.5, 2.5)
            dc.ellipse([xx - r * 1.2, yy - r, xx + r * 1.2, yy + r + 4], fill=1)
            xx += r * rng.uniform(1.2, 1.8)
        cp = canopy.load()
        for x in range(AW):
            c = haze(col0, x - CX, haze_s, C['mtnNear']) + (255,)
            for y in range(max(0, fill_from - 10), AH):
                if cp[x, y]:
                    apx[x, y] = c
        xs = [(i + 0.5 + rng.uniform(-xs_jit, xs_jit)) * AW / n for i in range(n)]
        rng.shuffle(xs)
        for x in xs:
            x = round(x)
            dx = x - CX
            u = min(1, abs(dx) / 256) ** 1.3
            top = round(top_c - (top_c - top_side) * u + rng.uniform(-6, 6))
            H = rng.uniform(*h_rng) * (1 + 0.35 * u)
            col = haze(col0, dx, haze_s, C['mtnNear'])
            hi = haze(C[hiname], dx, haze_s, C['mtnNear']) if hiname else None
            pine(x, top, round(top + H), H * w_ratio, col, hi, light=-1 if dx > 0 else 1, hi_w=hi_w, sp=(0.095, 0.12),
                 draw=colname != 'far')

    #               n  top@ctr top@side  height    w     colour  highlight haze fill-from
    # the small hazy back row is planned (it uses up random numbers, so every other
    # tree stays put) but not drawn: the owner had it removed, 2026-12-30
    row_of_trees(48, 146, 136, (18, 36), .38, 'far', None, .45, 166)
    row_of_trees(34, 162, 140, (32, 60), .44, 'mid', 'midHi', .35, 190)
    row_of_trees(28, 182, 152, (50, 98), .5, 'near', 'nearHi', .16, 214)
    row_of_trees(40, 210, 194, (30, 72), .56, 'front', None, .1, 236, xs_jit=0.5)

    # giants: tallest at the edges, reaching well over the mountains
    GIANTS = {-1: [(96, 128, 44), (150, 110, 50), (174, 96, 56), (236, 44, 64)],
               1: [(128, 142, 50), (178, 94, 60), (240, 76, 52)]}
    for side in (-1, 1):
        for dist, top, w in GIANTS[side]:
            x = CX + side * dist + rng.randint(-1, 1)
            pine(x, top + rng.randint(-3, 3), AH + 10, w, C['giant'], C['giantHi'],
                 light=-side, hi_w=3, sp=(0.07, 0.09))

    # forest floor
    for x in range(AW):
        for y in range(262 + round(2 * math.sin(x / 11.0)), AH):
            apx[x, y] = C['floor'] + (255,)

    # ---------- smooth sky ----------
    SW, SH = CSS_W // 2, CSS_H // 2          # computed at half CSS res, then smoothed up
    sky = Image.new('RGB', (SW, SH))
    stops = [(dy, g if m == 0 else r) for dy, g, r in SKY]
    hz = HORIZON * P
    SUNX, SUNY = 1280, 660                     # centred over the valley
    SUN = (255, 238, 186) if m == 0 else (255, 214, 160)
    data = []
    nr = random.Random(1)
    for sy in range(SH):
        for sx in range(SW):
            x, y = sx * 2, sy * 2
            dx = x - CSS_W / 2
            dy = (y - hz) - 0.00006 * dx * dx      # glow arches: sides darker
            for i in range(len(stops) - 1):
                if dy <= stops[i + 1][0]:
                    break
            a, b = stops[i], stops[i + 1]
            t = min(1, max(0, (dy - a[0]) / (b[0] - a[0])))
            t = t * t * (3 - 2 * t)
            n = nr.random() - 0.5
            c = [a[1][k] + (b[1][k] - a[1][k]) * t + n for k in range(3)]
            dd = math.hypot((x - SUNX) / 1.25, y - SUNY)
            g = math.exp(-(dd / 150.0) ** 2) * 0.85 + math.exp(-(dd / 50.0) ** 2) * 0.6
            if g > 0.003:
                c = [c[k] + (SUN[k] - c[k]) * min(1, g) for k in range(3)]
            data.append(tuple(min(255, max(0, round(v))) for v in c))
    sky.putdata(data)
    full = sky.resize((CSS_W * DPR, CSS_H * DPR), Image.BICUBIC).convert('RGBA')
    full.convert('RGB').save(f'{OUT}/valley-sky-{mode}.webp', quality=90, method=6)
    art.save(f'{OUT}/valley2-trees-{mode}.png', optimize=True)
    sheet = Image.new('RGBA', (max(c[3] for c in clouds), sum(c[4] for c in clouds)), (0, 0, 0, 0))
    y = 0
    for i, c in enumerate(clouds):
        sheet.paste(c[0], (0, y))
        if mode == 'green': print(f'cloud {i}: row {y}, {c[3]} x {c[4]}')
        y += c[4]
    sheet.save(f'{OUT}/glade-clouds-{mode}.png', optimize=True)
    # proof: pieces stacked at their start places, against today's picture
    big = full.copy()
    layer = Image.new('RGBA', (AW, AH), (0, 0, 0, 0))
    for q, x, y, w, h in clouds:
        layer.paste(q, (x, y), q)
    layer.alpha_composite(art)
    big.alpha_composite(layer.resize((CSS_W, CSS_H), Image.NEAREST))
    from PIL import ImageChops, ImageStat
    live = Image.open(f'{sys.argv[3]}/assets/backgrounds/forest-valley2-{mode}.webp').convert('RGB')
    d = ImageChops.difference(big.convert('RGB'), live).convert('L')
    print(mode, 'mean diff', ImageStat.Stat(d).mean, 'share over 40:', sum(d.histogram()[40:]) / (CSS_W * CSS_H))


for mode in ('green', 'red'):
    build(mode)
print('ok')
