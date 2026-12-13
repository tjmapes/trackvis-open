import math, io, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'masks')
os.makedirs(OUT, exist_ok=True)

def fmt(n):
    return ('%.2f' % n).rstrip('0').rstrip('.')

def catmull_closed(points):
    """Closed Catmull-Rom through points -> cubic bezier path 'd'."""
    n = len(points)
    d = 'M%s %s' % (fmt(points[0][0]), fmt(points[0][1]))
    for i in range(n):
        p0 = points[(i - 1) % n]
        p1 = points[i]
        p2 = points[(i + 1) % n]
        p3 = points[(i + 2) % n]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6.0, p1[1] + (p2[1] - p0[1]) / 6.0)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6.0, p2[1] - (p3[1] - p1[1]) / 6.0)
        d += 'C%s %s %s %s %s %s' % (fmt(c1[0]), fmt(c1[1]), fmt(c2[0]), fmt(c2[1]), fmt(p2[0]), fmt(p2[1]))
    return d + 'Z'

def normalise(points, pad=0.0):
    xs = [p[0] for p in points]; ys = [p[1] for p in points]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    w = maxx - minx; h = maxy - miny
    span = 100.0 - pad * 2
    return [((p[0] - minx) / w * span + pad, (p[1] - miny) / h * span + pad) for p in points]

def blob(radii, squash=1.0, rotate=0.0):
    """radii: per-lobe radius multipliers around the circle."""
    n = len(radii)
    pts = []
    for i, r in enumerate(radii):
        a = rotate + (i / float(n)) * math.tau
        pts.append((50 + math.cos(a) * 50 * r, 50 + math.sin(a) * 50 * r * squash))
    # Sampled at the control points only; Catmull-Rom overshoots slightly, so
    # normalise from the control hull and accept a hair of bleed at the edges.
    return catmull_closed(normalise(pts, pad=1.0))

MASKS = {}

# ── Organic blobs ────────────────────────────────────────────────────────────
MASKS['blob-soft']    = blob([1.0, 0.92, 1.02, 0.9, 1.04, 0.94])
MASKS['blob-lobed']   = blob([1.0, 0.72, 1.0, 0.76, 1.0, 0.74, 1.0], rotate=0.3)
MASKS['blob-pebble']  = blob([1.0, 0.84, 1.06, 0.78, 1.0, 0.88, 1.02, 0.86], rotate=0.25)
MASKS['blob-splat']   = blob([1.0, 0.52, 0.92, 0.58, 1.0, 0.5, 0.88, 0.56, 1.0, 0.54], rotate=0.15)
MASKS['blob-cloud']   = blob([0.78, 1.0, 0.74, 1.0, 0.76, 1.0, 0.72, 1.0, 0.78, 1.0], rotate=0.1)

# ── Geometric ────────────────────────────────────────────────────────────────
MASKS['circle'] = 'M50 0A50 50 0 1 1 50 100A50 50 0 1 1 50 0Z'
MASKS['rounded-square'] = 'M18 0H82A18 18 0 0 1 100 18V82A18 18 0 0 1 82 100H18A18 18 0 0 1 0 82V18A18 18 0 0 1 18 0Z'
MASKS['squircle'] = 'M50 0C82 0 100 18 100 50C100 82 82 100 50 100C18 100 0 82 0 50C0 18 18 0 50 0Z'
MASKS['pill'] = 'M25 0H75A25 25 0 0 1 75 100H25A25 25 0 0 1 25 0Z'
# Arch: rounded top, flat bottom — the classic poster/portrait cut.
MASKS['arch'] = 'M0 50A50 50 0 0 1 100 50V100H0Z'
MASKS['arch-inverted'] = 'M0 0H100V50A50 50 0 0 1 0 50Z'
MASKS['diamond'] = 'M50 0L100 50L50 100L0 50Z'
MASKS['hexagon'] = 'M25 2H75L100 50L75 98H25L0 50Z'
# Leaf: two opposite corners fully rounded, two square.
MASKS['leaf'] = 'M0 50A50 50 0 0 1 50 0H100V50A50 50 0 0 1 50 100H0Z'
MASKS['triangle'] = 'M50 2L98 92A10 10 0 0 1 90 98H10A10 10 0 0 1 2 92Z'
MASKS['shield'] = 'M50 0L100 14V52C100 78 78 94 50 100C22 94 0 78 0 52V14Z'
MASKS['bubble'] = 'M14 0H86A14 14 0 0 1 100 14V64A14 14 0 0 1 86 78H46L20 100L26 78H14A14 14 0 0 1 0 64V14A14 14 0 0 1 14 0Z'
MASKS['slant'] = 'M22 0H100V78L78 100H0V22Z'
MASKS['star'] = 'M50 0L63 34L100 36L71 59L81 95L50 74L19 95L29 59L0 36L37 34Z'
MASKS['ticket'] = 'M0 0H100V38A12 12 0 0 0 100 62V100H0V62A12 12 0 0 0 0 38Z'

def wave_bottom(amp=9.0, cycles=2.0):
    d = 'M0 0H100V%s' % fmt(100 - amp * 2)
    steps = 24
    for i in range(steps + 1):
        t = 1 - i / float(steps)
        x = t * 100
        y = 100 - amp - math.sin(t * math.tau * cycles) * amp
        d += ('L%s %s' if i else 'L%s %s') % (fmt(x), fmt(y))
    return d + 'Z'
MASKS['wave-bottom'] = wave_bottom()
def brush_stroke():
    """A wide painted swipe: flat-ish long edges, ragged rounded ends."""
    top, bot = [], []
    steps = 26
    for i in range(steps + 1):
        t = i / float(steps)
        x = t * 100
        top.append((x, 16 + math.sin(t * math.pi * 2.3 + 0.6) * 7 + math.sin(t * math.pi * 5.1) * 3))
        bot.append((100 - x, 84 + math.sin((1 - t) * math.pi * 1.9 + 2.1) * 7 + math.sin((1 - t) * math.pi * 4.4) * 3))
    pts = top + bot
    return catmull_closed(normalise(pts, pad=0.5))
MASKS['ripple'] = brush_stroke()

def torn_bottom(seed=7, teeth=14, depth=13.0):
    import random
    rnd = random.Random(seed)
    d = 'M0 0H100V%s' % fmt(100 - depth)
    for i in range(teeth + 1):
        x = 100 - (i / float(teeth)) * 100
        y = 100 - rnd.uniform(0, depth)
        d += 'L%s %s' % (fmt(x), fmt(y))
    return d + 'Z'
MASKS['torn-bottom'] = torn_bottom()

def burst(points=10, inner=0.62):
    pts = []
    for i in range(points * 2):
        r = 1.0 if i % 2 == 0 else inner
        a = -math.pi / 2 + (i / float(points * 2)) * math.tau
        pts.append((50 + math.cos(a) * 50 * r, 50 + math.sin(a) * 50 * r))
    d = 'M%s %s' % (fmt(pts[0][0]), fmt(pts[0][1]))
    for p in pts[1:]:
        d += 'L%s %s' % (fmt(p[0]), fmt(p[1]))
    return d + 'Z'
MASKS['burst'] = burst()

def flower(petals=6):
    pts = []
    n = petals * 12
    for i in range(n):
        a = (i / float(n)) * math.tau
        r = 0.78 + 0.22 * math.cos(a * petals)
        pts.append((50 + math.cos(a) * 50 * r, 50 + math.sin(a) * 50 * r))
    return catmull_closed(normalise(pts, pad=0.5))
MASKS['flower'] = flower()

TEMPLATE = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" '
            'width="100" height="100"><path d="%s"/></svg>\n')

for name, d in MASKS.items():
    io.open(os.path.join(OUT, name + '.svg'), 'w', encoding='utf8').write(TEMPLATE % d)
print(len(MASKS), 'masks:', ', '.join(sorted(MASKS)))
