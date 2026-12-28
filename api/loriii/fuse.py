"""Combines what several models saw into one mask.

Where at least two of three agree, they decide. A piece that only one of them sees is kept if that model is sure of it,
it is attached to the character, and its outline follows a real edge in the picture. That is how a bow, a crown spike
or a sword survives, while a patch of sky or a dark corner does not.
"""
import cv2
import numpy as np

SURE, EDGE = 0.75, 15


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

    keep = np.zeros(core.shape, "uint8")
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 30:
            continue
        box = np.s_[max(0, y - 3) : y + h + 3, max(0, x - 3) : x + w + 3]
        piece = label[box] == i
        inside = cv2.erode(piece.astype("uint8"), k3) > 0
        inside = inside if inside.sum() > 10 else piece
        sure = float((top[box][inside] > 0.9).mean())
        rim = (cv2.dilate(piece.astype("uint8"), k3) > 0) & ~piece & ~core[box]
        edge = float(np.median(step[box][rim])) if rim.any() else 0.0
        good = sure >= SURE and edge >= EDGE and (piece & near[box]).any()
        if good:
            keep[box][piece] = 1
        if log is not None:
            log.append({"area": int(area), "at": (int(x + w // 2), int(y + h // 2)), "sure": round(sure, 2), "edge": round(edge), "kept": bool(good)})
    highest = np.max(np.stack(masks), 0)

    def blend(where, target, value):
        soft = cv2.resize(cv2.GaussianBlur(where.astype("float32"), (0, 0), 1), (W, H), interpolation=cv2.INTER_LINEAR)
        return target + (value - target) * np.clip(soft, 0, 1)

    if keep.any():
        result = blend(cv2.dilate(keep, k5), result, highest)
    # Hair and glow are thin where they are see-through. A wide see-through patch only means the models were unsure.
    # It becomes solid if it lies in the character or has real detail in it, and goes if it is a plain area outside.
    middle = np.median(small, 0)
    wide = cv2.morphologyEx(((middle > 0.06) & (middle < 0.9)).astype("uint8"), cv2.MORPH_OPEN, np.ones((7, 7), "uint8"))
    wide = ((cv2.dilate(wide, k5) > 0) & (keep == 0)).astype("uint8")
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
