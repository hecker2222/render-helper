"""Black and white line art. The big models only keep the ink there and lose the white inside the character,
so a model made for drawn characters does these, and speech bubbles are taken out afterwards."""
import cv2
import numpy as np
from PIL import Image

SIZE = 1024


def line_art(im):
    """True for pictures that are nearly all grey and mostly paper white."""
    a = np.asarray(im.copy().resize([max(1, round(v * min(1, 800 / max(im.size)))) for v in im.size], Image.BILINEAR)).astype("int16")
    color = a.max(2) - a.min(2)
    return bool((color > 24).mean() < 0.02 and (a.min(2) > 235).mean() > 0.3)


def look(im, session, share=1.0):
    """share: how much of the model's view the picture fills. A smaller one shows it more of the whole."""
    k = SIZE * share / max(im.size)
    w, h = (max(1, round(v * k)) for v in im.size)
    x, y = (SIZE - w) // 2, (SIZE - h) // 2
    view = np.zeros((SIZE, SIZE, 3), "float32")
    view[y : y + h, x : x + w] = np.asarray(im.resize((w, h), Image.BICUBIC), "float32") / 255
    out = session.run(None, {session.get_inputs()[0].name: view.transpose(2, 0, 1)[None]})[0][0, 0]
    return np.clip(cv2.resize(out[y : y + h, x : x + w], im.size, interpolation=cv2.INTER_CUBIC), 0, 1)


def bubbles(a):
    """Marks speech bubbles: round white areas with letters in them."""
    h, w = a.shape[:2]
    n = h * w
    out = np.zeros((h, w), "uint8")
    count, label, stats, _ = cv2.connectedComponentsWithStats((a.min(2) > 225).astype("uint8"), connectivity=4)
    for i in range(1, count):
        x, y, bw, bh, area = stats[i]
        if not 0.006 * n <= area <= 0.3 * n:
            continue
        piece = np.pad((label[y : y + bh, x : x + bw] == i).astype("uint8"), 1)
        c, inner, s, _ = cv2.connectedComponentsWithStats(1 - piece, connectivity=4)
        holes = [j for j in range(1, c) if inner[0, 0] != j]
        sizes = [int(s[j][4]) for j in holes]
        full = area + sum(sizes)
        letters = [v for v in sizes if 5 < v < 0.03 * full]
        points = cv2.findNonZero(piece)
        round_ = full / max(1.0, cv2.contourArea(cv2.convexHull(points)) + cv2.arcLength(cv2.convexHull(points), True) / 2)
        ink = sum(letters) / full
        extra = sum(sizes) / full - ink
        if len(letters) >= 5 and ink < 0.4 and ((ink > 0.015 and extra < 0.25) if round_ > 0.93 else (round_ > 0.8 and ink > 0.045 and extra < 0.06)):
            whole = piece | np.isin(inner, holes)
            out[y : y + bh, x : x + bw] |= whole[1:-1, 1:-1].astype("uint8")
    if not out.any():
        return None
    r = max(2, round(max(w, h) * 0.007))
    return cv2.dilate(out, np.ones((2 * r + 1,) * 2, "uint8")) > 0


def cut(im, session):
    mask = look(im, session)
    if (mask > 0.5).mean() < 0.02:  # lost in the details: show it more of the whole
        mask = look(im, session, 0.6)
        mask = mask / max(0.4, float(np.quantile(mask, 0.98)))
    mask = np.clip((mask - 0.3) / 0.4, 0, 1)
    talk = bubbles(np.asarray(im))
    if talk is not None:
        mask = np.where(talk, 0, mask)
    # Crumbs that the bubbles leave behind.
    n, label, stats, _ = cv2.connectedComponentsWithStats((mask > 0.1).astype("uint8"), connectivity=8)
    if n > 2:
        small = stats[:, 4] < 0.01 * stats[1:, 4].max()
        small[0] = False
        mask = np.where(small[label], 0, mask)
    return mask.astype("float32")
