"""Every tree of the forest-valley background as its own sprite.

Same drawing code, same seed and same order of random numbers as
art-source/backgrounds/gen-forest-valley-layers.py, but each tree is kept
separate (and whole, not cut at the picture's edge) so it can bend on its own.
Read by TreeSway in game.js. Change it together with the other two
gen-forest-valley scripts, and give redrawn output a new filename.
Writes valley-tree-sprites.png (black = empty, red = tree colour, yellow = lit bough) and
valley-tree-sprites.json, then restacks them and compares with the live valley2-trees-*.png.

usage: python gen-valley-tree-sprites.py REPO_ROOT/assets/backgrounds REPO_ROOT
"""
import sys, math, random, json
from PIL import Image, ImageDraw

OUT, REPO = sys.argv[1], sys.argv[2]
SEED, AW, AH, CX = 7, 512, 288, 256
PAD = 96                                  # room so edge trees are drawn whole
PW = AW + PAD * 2
PAL = {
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
lerp = lambda a, b, t: tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
rng = random.Random(SEED)
items = []        # drawn in order: {kind, img, x, y, ...}

# the clouds are not wanted here, but they use up random numbers first
for cx, base, w in [(62, 104, 56), (140, 117, 72), (196, 95, 30), (26, 121, 30),
                    (330, 100, 44), (404, 115, 78), (474, 103, 48), (222, 126, 26)]:
    rng.uniform(0, 1)
    for j in range(max(3, w // 9 + 2)):
        rng.uniform(0, 1); rng.uniform(0, 1)
    for k in range(rng.randint(1, 3)):
        rng.choice((-1, 1)); rng.uniform(0, 1); rng.uniform(0, 1)

MB = 176
def ridge(peaks, soft, seed, p=1.2, k=5, rough=1.2):
    r2 = random.Random(seed)
    M = 40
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
    for w in (1, 2, 3):
        for i in range(1, N - w - 1):
            l, r = ys[i - 1], ys[i + w]
            seg = ys[i:i + w]
            if all(v < min(l, r) for v in seg) or all(v > max(l, r) for v in seg):
                ys[i:i + w] = [l] * w
    return ys[M:M + AW]

far = ridge([(78, 113, 190, 190), (192, 130, 90, 90), (324, 129, 90, 90),
             (438, 115, 190, 170), (262, 137, 380, 380)], 7, 23)
near = ridge([(10, 126, 120, 130), (140, 135, 100, 110), (376, 134, 115, 100),
              (505, 125, 140, 110), (250, 151, 300, 300)], 5, 24)
m = Image.new('RGB', (AW, AH)); mp = m.load()
for x in range(AW):
    for y in range(far[x], AH): mp[x, y] = (255, 0, 0)
    for y in range(near[x], AH): mp[x, y] = (255, 255, 0)
y0 = min(far)
items.append(dict(kind=0, img=m.crop((0, y0, AW, 200)), x=0, y=y0, end=AH, haze=0,
                  c=[PAL['mtnFar'], PAL['mtnNear']]))

def pine(cx, top, base, maxw, cols, his, light, hi_w, sp, row):
    ox = cx + PAD
    mask = Image.new('L', (PW, AH), 0)
    d = ImageDraw.Draw(mask)
    H = base - top
    tw = max(1, round(H / 55))
    d.rectangle([ox - tw // 2, top + 2, ox + (tw - 1) // 2, base + 6], fill=2)
    d.line([(ox, top), (ox, top + max(3, H * 0.06))], fill=1)
    y = top + max(3, H * 0.05)
    while y < base:
        t = (y - top) / H
        h = max(3.0, H * rng.uniform(*sp) * (0.75 + 0.45 * t))
        wl = max(1.5, maxw * (0.08 + 0.92 * t ** 0.85) * rng.uniform(0.85, 1.1))
        wr = max(1.5, maxw * (0.08 + 0.92 * t ** 0.85) * rng.uniform(0.85, 1.1))
        y0 = y - h * 0.8
        yb = y + h * 0.34
        for s, w in ((-1, wl), (1, wr)):
            tipx, tipy = ox + s * w, yb + h * 0.08
            pts = [(ox, y0), (ox + s * w * 0.55, y0 + (tipy - y0) * 0.58),
                   (tipx - s * 0.5, tipy - h * 0.2), (tipx + s * 0.5, tipy - h * 0.3),
                   (tipx + s * 0.5, tipy)]
            n = max(2, int(w / 2.8))
            for k in range(1, n + 1):
                f = 1 - k / n
                pts.append((ox + s * w * f, yb - h * 0.06 * f + (0 if k % 2 else -h * 0.18) * (f > 0.1)))
            d.polygon(pts, fill=1 if rng.random() < 0.8 else 2)
        y += h * rng.uniform(0.6, 0.72)
    if row == 0: return          # the hazy back row: planned, not drawn (see gen-forest-valley.py)
    mp = mask.load()
    x0, x1 = max(0, int(ox - maxw * 1.3 - 4)), min(PW - 1, int(ox + maxw * 1.3 + 4))
    Y0, Y1 = max(0, top - 1), min(AH - 1, base + 8)
    img = Image.new('RGB', (PW, AH)); ip = img.load()
    for y in range(Y0, Y1 + 1):
        for x in range(x0, x1 + 1):
            if not mp[x, y]: continue
            hi = False
            if his and mp[x, y] == 1 and (x - ox) * light >= -1:
                k = 1
                while k <= hi_w and y - k >= 0 and mp[x, y - k]: k += 1
                hi = k <= hi_w
            ip[x, y] = (255, 255, 0) if hi else (255, 0, 0)
    b = img.getbbox()
    items.append(dict(kind=1, img=img.crop(b), x=b[0] - PAD, y=b[1], cx=cx, top=top, base=base,
                      maxw=maxw, row=row, c=[cols, his or cols]))

def haze(name, dx, s):
    f = max(0.0, 1 - abs(dx) / 200.0) ** 2 * s
    return tuple(lerp(PAL[name][m], PAL['mtnNear'][m], f) for m in (0, 1))

def row_of_trees(n, top_c, top_side, h_rng, w_ratio, colname, hiname, haze_s, fill_from, row,
                 xs_jit=0.35, hi_w=1):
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
    img = Image.new('RGB', (AW, AH)); ip = img.load()
    for x in range(AW):
        for y in range(fill_from - 10, AH):
            if cp[x, y]: ip[x, y] = (255, 0, 0)
    y0 = img.getbbox()[1]
    items.append(dict(kind=0, img=img.crop((0, y0, AW, fill_from + 6)), x=0, y=y0, end=AH, haze=haze_s,
                      solid=fill_from + 3, c=[PAL[colname], PAL[colname]]))
    xs = [(i + 0.5 + rng.uniform(-xs_jit, xs_jit)) * AW / n for i in range(n)]
    rng.shuffle(xs)
    for x in xs:
        x = round(x)
        dx = x - CX
        u = min(1, abs(dx) / 256) ** 1.3
        top = round(top_c - (top_c - top_side) * u + rng.uniform(-6, 6))
        H = rng.uniform(*h_rng) * (1 + 0.35 * u)
        pine(x, top, round(top + H), H * w_ratio, haze(colname, dx, haze_s),
             haze(hiname, dx, haze_s) if hiname else None, -1 if dx > 0 else 1, hi_w, (0.095, 0.12), row)

row_of_trees(48, 146, 136, (18, 36), .38, 'far', None, .45, 166, 0)
row_of_trees(34, 162, 140, (32, 60), .44, 'mid', 'midHi', .35, 190, 1)
row_of_trees(28, 182, 152, (50, 98), .5, 'near', 'nearHi', .16, 214, 2)
row_of_trees(40, 210, 194, (30, 72), .56, 'front', None, .1, 236, 3, xs_jit=0.5)
GIANTS = {-1: [(96, 128, 44), (150, 110, 50), (174, 96, 56), (236, 44, 64)],
           1: [(128, 142, 50), (178, 94, 60), (240, 76, 52)]}
for side in (-1, 1):
    for dist, top, w in GIANTS[side]:
        x = CX + side * dist + rng.randint(-1, 1)
        pine(x, top + rng.randint(-3, 3), AH + 10, w, PAL['giant'], PAL['giantHi'], -side, 3, (0.07, 0.09), 4)

img = Image.new('RGB', (AW, AH)); ip = img.load()
for x in range(AW):
    for y in range(262 + round(2 * math.sin(x / 11.0)), AH): ip[x, y] = (255, 0, 0)
items.append(dict(kind=0, img=img.crop((0, 260, AW, 268)), x=0, y=260, end=AH, haze=0, solid=264,
                  c=[PAL['floor'], PAL['floor']]))

# a tree is hidden below the next solid fill in front of it: note where it can stop
solids = [i for i in items if i['kind'] == 0 and 'solid' in i]
for i, it in enumerate(items):
    if it['kind']:
        later = [s['solid'] for s in items[i + 1:] if s['kind'] == 0]
        it['clip'] = min(later) + 1
        w, h = it['img'].size
        it['img'] = it['img'].crop((0, 0, w, min(h, it['clip'] + 4 - it['y'])))

# likewise for the still pieces; the forest floor runs to the bottom
still = [i for i in items if i['kind'] == 0]
for it, nxt in zip(still, still[1:]):
    it['stop'] = nxt['solid'] + 2

# proof: restacked at rest, against the live layer
for m, mode in enumerate(('green', 'red')):
    art = Image.new('RGBA', (AW, AH), (0, 0, 0, 0)); ap = art.load()
    for it in items:
        w, h = it['img'].size; ip = it['img'].load()
        for y in range(it['y'], min(AH, it.get('end') or min(it['clip'], it['y'] + h))):
            sy = min(h - 1, y - it['y'])
            for x in range(w):
                X = it['x'] + x
                if 0 <= X < AW and ip[x, sy][0]:
                    c = it['c'][1 if ip[x, sy][1] else 0][m]
                    if it['kind'] == 0 and it['haze']:
                        c = lerp(c, PAL['mtnNear'][m], max(0.0, 1 - abs(X - CX) / 200.0) ** 2 * it['haze'])
                    ap[X, y] = c + (255,)
    live = Image.open(f'{REPO}/assets/backgrounds/valley2-trees-{mode}.png').convert('RGBA')
    bad = sum(1 for a, b in zip(art.get_flattened_data(), live.get_flattened_data()) if a != b)
    print(mode, 'pixels that differ from the live picture:', bad)

# pack: tallest first, on shelves, 2 empty pixels round each
SHEET = 1024
order = sorted(range(len(items)), key=lambda i: -items[i]['img'].size[1])
x = y = 2; shelf = 0
for i in order:
    w, h = items[i]['img'].size
    if x + w + 2 > SHEET: x, y, shelf = 2, y + shelf + 2, 0
    items[i]['at'] = (x, y); x += w + 2; shelf = max(shelf, h)
sheet = Image.new('RGB', (SHEET, y + shelf + 2))
for it in items: sheet.paste(it['img'], it['at'])
pal = Image.new('P', sheet.size); pal.putpalette([0, 0, 0, 255, 0, 0, 255, 255, 0])
pal.putdata([0 if not r else 2 if g else 1 for r, g, b in sheet.get_flattened_data()])
pal.save(f'{OUT}/valley-tree-sprites.png', optimize=True, bits=2)
hexc = lambda c: '%02x%02x%02x' % tuple(c)
rows = []
for it in items:
    w, h = it['img'].size
    cols = [hexc(it['c'][0][0]), hexc(it['c'][1][0]), hexc(it['c'][0][1]), hexc(it['c'][1][1])]
    if it['kind']: rows.append([1, *it['at'], w, h, it['x'], it['y'], it['clip'], it['cx'], it['top'], it['base'], round(it['maxw'], 1), it['row'], *cols])
    else: rows.append([0, *it['at'], w, h, it['x'], it['y'], it.get('stop', it['end']), it['haze'], 0, 0, 0, 0, *cols])
json.dump(rows, open(f'{OUT}/valley-tree-sprites.json', 'w'), separators=(',', ':'))
print(len(items), 'pieces, sheet', sheet.size)
