"""Combines what several models saw into one mask.

Where at least two of three agree, they decide. A piece that only one of them sees is kept if that model is sure of it,
it is attached to the character, and its outline follows a real edge in the picture. That is how a bow, a crown spike
or a sword survives, while a patch of sky or a dark corner does not. A flat piece in the very colors of the background
is background seen through a gap, such as the space between an arm and the hair, however sure that one model is.
"""
import cv2
import numpy as np

SURE, EDGE = 0.75, 15
FLAT, SAME = 6, 0.85


def straight(piece, core):
    """True if one side of a piece runs along a ruler: the edge of a picture panel, not of a character."""
    solid = piece | core
    ys, xs = np.nonzero(piece)
    high, wide = np.ptp(ys) + 1, np.ptp(xs) + 1
    sides = (
        (piece[:, 1:] & ~solid[:, :-1], high),
        (piece[:, :-1] & ~solid[:, 1:], high),
        ((piece[1:] & ~solid[:-1]).T, wide),
        ((piece[:-1] & ~solid[1:]).T, wide),
    )
    for edge, length in sides:
        line = np.convolve(edge.sum(0), np.ones(3), "same")
        line[:4] = line[-4:] = 0  # the edge of the picture itself does not count
        if line.max() >= max(60, 0.8 * length):
            return True
    return False


def lettering(shape):
    """Marks rows of four or more loose bits of like height, which is what text looks like."""
    n, label, stats, mid = cv2.connectedComponentsWithStats((shape > 0.2).astype("uint8"), connectivity=8)
    if n < 6:
        return None
    area = stats[:, 4]
    big = area[1:].max()
    bits = [i for i in range(1, n) if area[i] >= 4 and area[i] < 0.01 * big and 3 <= stats[i, 3] <= 60 and stats[i, 2] < 4 * stats[i, 3]]
    text, done = [], set()
    for i in sorted(bits, key=lambda i: stats[i, 0]):
        if i in done:
            continue
        row, last = [i], i
        for j in sorted(bits, key=lambda j: stats[j, 0]):
            h = max(stats[last, 3], stats[j, 3])
            gap = stats[j, 0] - stats[last, 0] - stats[last, 2]
            if j in row or stats[j, 0] <= stats[last, 0] or gap > 3 * h:
                continue
            if abs(mid[j][1] - mid[last][1]) < 0.4 * h and min(stats[last, 3], stats[j, 3]) > 0.5 * h:
                row.append(j)
                last = j
        if len(row) >= 4:
            text += row
            done.update(row)
    if not text:
        return None
    # Single letters and dots around a line of text belong to it.
    lines = np.zeros(shape.shape, "uint8")
    for i in text:
        x, y, w, h, _ = stats[i]
        lines[max(0, y - 4 * h) : y + 5 * h, max(0, x - 12 * h) : x + w + 12 * h] = 1
    near = np.zeros(n, bool)
    for i in range(1, n):
        if area[i] < 0.01 * big and lines[int(mid[i][1]), int(mid[i][0])]:
            near[i] = True
    return near[label]


def backdrop(lab, step, top):
    """Marks every point whose color also appears in what all models call background. The blur makes near colors count."""
    away = cv2.erode((top < 0.05).astype("uint8"), np.ones((7, 7), "uint8")) > 0
    away &= step < FLAT
    if away.sum() < 0.02 * away.size:
        return np.zeros(away.shape, bool)
    q = (lab / 4).astype("int32")
    seen = np.zeros((66, 66, 66), "uint8")
    seen[tuple((q[away] + 1).T)] = 1
    for axis in range(3):
        seen = np.maximum(seen, np.maximum(np.roll(seen, 1, axis), np.roll(seen, -1, axis)))
    return seen[tuple(np.moveaxis(q + 1, 2, 0))] > 0


def through(behind, step, where):
    """How much of a piece looks like background. Points next to a line are left out. Zero if little of it is flat."""
    flat = where & (step < FLAT)
    return float(behind[flat].mean()) if flat.sum() > 0.6 * where.sum() else 0.0


def trim(im, result, gap, scale):
    """Empties a gap. Its border is a mix of background and outline, so each point there keeps only the outline's share."""
    f, g = im.astype("float32"), gap.astype("float32")
    wide = (48 * scale + 1,) * 2
    seen = cv2.blur(g, wide)
    back = cv2.blur(f * g[..., None], wide) / (seen[..., None] + 1e-6)
    here = seen > 1e-4
    # The narrow ends of the gap, such as slits between strands, are too thin for the models.
    alike = ((np.abs(f - back).max(2) < 14) & here) | gap
    thin = alike & (cv2.morphologyEx(alike.astype("uint8"), cv2.MORPH_OPEN, np.ones((14 * scale + 1,) * 2, "uint8")) == 0) & ~gap
    grown = gap.astype("uint8")
    for _ in range(16 * scale):
        more = ((cv2.dilate(grown, np.ones((3, 3), "uint8")) > 0) & (thin | gap)).astype("uint8")
        if (more == grown).all():
            break
        grown = more
    gap = grown > 0
    size = np.ones((4 * scale + 1,) * 2, "uint8")
    ring = (cv2.dilate(gap.astype("uint8"), size) > 0) & ~gap
    away = np.where(here, np.sqrt(((f - back) ** 2).sum(2)), 1e3)
    share = np.clip((away / np.maximum(cv2.dilate(away, size), 40) - 0.08) / 0.8, 0, 1)
    result = np.where(gap, 0, np.where(ring, np.minimum(result, share), result)).astype("float32")
    # Crumbs left standing in the gap, such as bits of a signature.
    _, label, stats, _ = cv2.connectedComponentsWithStats((result > 0.1).astype("uint8"), connectivity=4)
    crumb = (stats[:, cv2.CC_STAT_AREA] < 60 * scale * scale)[label] & (cv2.dilate(gap.astype("uint8"), size) > 0)
    return np.where(crumb, 0, result).astype("float32")


def fuse(im, masks, log=None):
    """im: H x W x 3 bytes. masks: three H x W arrays from 0 to 1. Returns one such array."""
    H, W = im.shape[:2]
    k = min(1.0, 1024 / max(H, W))
    size = (max(8, round(W * k)), max(8, round(H * k)))
    shrink = lambda a: cv2.resize(a, size, interpolation=cv2.INTER_AREA)
    result = np.median(np.stack(masks), 0).astype("float32")
    small = np.stack([shrink(m) for m in masks])
    core = np.median(small, 0) > 0.5
    if not core.any():
        return result
    top = small.max(0)
    extra = ((top > 0.5) & ~core).astype("uint8")
    extra = cv2.morphologyEx(extra, cv2.MORPH_OPEN, np.ones((2, 2), "uint8"))
    n, label, stats, _ = cv2.connectedComponentsWithStats(extra, connectivity=8)

    lab = cv2.cvtColor(cv2.GaussianBlur(shrink(im), (0, 0), 1), cv2.COLOR_RGB2LAB).astype("float32")
    step = np.zeros(core.shape, "float32")
    step[:, 1:-1] = np.abs(lab[:, 2:] - lab[:, :-2]).sum(2)
    step[1:-1] = np.maximum(step[1:-1], np.abs(lab[2:] - lab[:-2]).sum(2))
    k3, k5 = np.ones((3, 3), "uint8"), np.ones((5, 5), "uint8")
    step, near = cv2.dilate(step, k3), cv2.dilate(core.astype("uint8"), k5) > 0

    behind = backdrop(lab, step, top)
    panel = [i for i in range(1, n) if stats[i][4] >= 1500 and straight(label == i, core)]
    keep = np.zeros(core.shape, "uint8")
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 30 or (panel and area >= 1500):  # a picture behind the character: only small things are saved
            continue
        box = np.s_[max(0, y - 3) : y + h + 3, max(0, x - 3) : x + w + 3]
        piece = label[box] == i
        inside = cv2.erode(piece.astype("uint8"), k3) > 0
        inside = inside if inside.sum() > 10 else piece
        sure = float((top[box][inside] > 0.9).mean())
        rim = (cv2.dilate(piece.astype("uint8"), k3) > 0) & ~piece & ~core[box]
        edge = float(np.median(step[box][rim])) if rim.any() else 0.0
        same = through(behind[box], step[box], inside)
        good = same < SAME and sure >= SURE and edge >= EDGE and (piece & near[box]).any()
        if good:
            keep[box][piece] = 1
        if log is not None:
            log.append({"area": int(area), "at": (int(x + w // 2), int(y + h // 2)), "sure": round(sure, 2), "edge": round(edge), "same": round(same, 2), "kept": bool(good)})
    # The same test, point by point, wherever the models disagree. The character's own lines at the border of such a gap stay.
    doubt = (top > 0.5) & (small.min(0) < 0.5)
    gap = cv2.morphologyEx((doubt & behind & (keep == 0)).astype("uint8"), cv2.MORPH_OPEN, k3)
    n, label, stats, _ = cv2.connectedComponentsWithStats(gap, connectivity=8)
    drop, line = np.zeros(core.shape, "uint8"), np.zeros(core.shape, "uint8")
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        box = np.s_[y : y + h, x : x + w]
        piece = label[box] == i
        if area >= 30 and through(behind[box], step[box], piece) >= SAME:
            drop[box][piece] = 1
    if drop.any():
        line = ((cv2.dilate(drop, np.ones((9, 9), "uint8")) > 0) & (top > 0.5) & ~behind).astype("uint8")
        _, label = cv2.connectedComponents((doubt & behind & (keep == 0)).astype("uint8"), connectivity=4)
        hit = np.unique(label[drop > 0])
        drop = np.isin(label, hit[hit > 0]).astype("uint8")
    highest = np.max(np.stack(masks), 0)

    def blend(where, target, value):
        soft = cv2.resize(cv2.GaussianBlur(where.astype("float32"), (0, 0), 1), (W, H), interpolation=cv2.INTER_LINEAR)
        return target + (value - target) * np.clip(soft, 0, 1)

    if keep.any():
        result = blend(cv2.dilate(keep, k5), result, highest)
    if drop.any():
        result = blend(line, result, highest)
        result = trim(im, result, cv2.resize(drop.astype("float32"), (W, H), interpolation=cv2.INTER_LINEAR) > 0.5, round(1 / k))
    # Hair and glow are thin where they are see-through. A wide see-through patch only means the models were unsure.
    # It becomes solid if it lies in the character or has real detail in it, and goes if it is a plain area outside.
    middle = np.median(small, 0)
    wide = cv2.morphologyEx(((middle > 0.06) & (middle < 0.9)).astype("uint8"), cv2.MORPH_OPEN, np.ones((7, 7), "uint8"))
    wide = ((cv2.dilate(wide, k5) > 0) & (keep == 0) & (drop == 0) & (line == 0)).astype("uint8")
    n, label, stats, _ = cv2.connectedComponentsWithStats(wide, connectivity=8)
    solid, gone = np.zeros(core.shape, "uint8"), np.zeros(core.shape, "uint8")
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        box = np.s_[y : y + h, x : x + w]
        piece = label[box] == i
        detail = float(np.median(step[box][piece])) >= EDGE
        (solid if detail or core[box][piece].mean() > 0.6 else gone)[box][piece] = 1
    if solid.any():
        result = blend(solid, result, highest)
    if gone.any():
        result = blend(gone, result, 0.0)
    # Faint marks that belong to nothing, such as a signature.
    shape = shrink(result)
    n, label, _, _ = cv2.connectedComponentsWithStats((shape > 0.04).astype("uint8"), connectivity=8)
    if n > 1:
        peak = np.zeros(n, "float32")
        np.maximum.at(peak, label.ravel(), shape.ravel())
        weak = (peak < 0.6)[label] & (label > 0)
        if weak.any():
            result = np.where(cv2.resize(cv2.dilate(weak.astype("uint8"), k3), (W, H), interpolation=cv2.INTER_NEAREST) > 0, 0, result)
    text = lettering(shrink(result))
    if text is not None:
        result = np.where(cv2.resize(cv2.dilate(text.astype("uint8"), k3), (W, H), interpolation=cv2.INTER_NEAREST) > 0, 0, result)
    return np.clip((result - 0.03) / 0.94, 0, 1)


def own_color(im, mask):
    """Edge pixels are a mix of character and background. Returns the picture with the background taken out of them."""
    f = im.astype("float32")
    a = mask[..., None].astype("float32")

    def once(front, size):
        blur = lambda v: cv2.blur(v, (size, size))
        wa = blur(a)[..., None]
        fg = blur(front * a) / (wa + 1e-5)
        bg = blur(f * (1 - a)) / (1 - wa + 1e-5)
        return np.clip(fg + a * (f - a * fg - (1 - a) * bg), 0, 255)

    clean = once(once(f, 91), 7)
    return np.where(a > 0.98, f, clean).round().astype("uint8")
