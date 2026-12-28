import numpy as np

from loriii.fuse import fuse, own_color


def scene():
    im = np.full((400, 400, 3), 30, "uint8")
    im[100:350, 150:250] = (220, 180, 160)  # the character
    im[190:200, 250:380] = (90, 200, 255)  # a sword
    body, sword, sky = (np.zeros((400, 400), "float32") for _ in range(3))
    body[100:350, 150:250] = 1
    sword[190:200, 250:380] = 1
    sky[20:98, 150:250] = 1
    return im, body, sword, sky


def test_keeps_a_sword_one_model_saw():
    im, body, sword, _ = scene()
    out = fuse(im, [body, body, np.maximum(body, sword)])
    assert out[195, 320] > 0.9 and out[200, 200] > 0.9 and out[50, 50] < 0.05


def test_drops_empty_background_one_model_saw():
    im, body, _, sky = scene()
    assert fuse(im, [body, body, np.maximum(body, sky)])[40, 200] < 0.05


def test_nothing_found():
    im, body, _, _ = scene()
    assert fuse(im, [body * 0] * 3).max() < 0.05


def test_own_color():
    im = np.full((60, 60, 3), 0, "uint8")
    im[:, 30:] = 200
    im[:, 29:31] = 100
    a = np.zeros((60, 60), "float32")
    a[:, 31:] = 1
    a[:, 29:31] = 0.5
    assert own_color(im, a)[30, 30].min() > 160
