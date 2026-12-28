"""The BiRefNet network, reduced to what is needed to run it (not to train it).

Taken from https://github.com/ZhengPeng7/BiRefNet (MIT, (c) 2024 ZhengPeng, see LICENSE-BiRefNet).
Layer names are unchanged, so the published weights load as they are.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision.ops import deform_conv2d

from .swin import swin_v1_l


def fit(x, like):
    return F.interpolate(x, size=like.shape[2:], mode="bilinear", align_corners=True)


class DeformConv(nn.Module):
    def __init__(self, cin, cout, k):
        super().__init__()
        self.padding = k // 2
        self.offset_conv = nn.Conv2d(cin, 2 * k * k, k, padding=k // 2)
        self.modulator_conv = nn.Conv2d(cin, k * k, k, padding=k // 2)
        self.regular_conv = nn.Conv2d(cin, cout, k, padding=k // 2, bias=False)

    def forward(self, x):
        mask, offset = 2.0 * torch.sigmoid(self.modulator_conv(x)), self.offset_conv(x)
        with torch.autocast(x.device.type, enabled=False):  # this step has no half precision version everywhere
            return deform_conv2d(x.float(), offset.float(), self.regular_conv.weight, padding=self.padding, mask=mask.float())


class DeformBlock(nn.Module):
    def __init__(self, cin, cout, k):
        super().__init__()
        self.atrous_conv = DeformConv(cin, cout, k)
        self.bn = nn.BatchNorm2d(cout)

    def forward(self, x):
        return F.relu(self.bn(self.atrous_conv(x)))


class ASPPDeformable(nn.Module):
    def __init__(self, c, mid=256):
        super().__init__()
        self.aspp1 = DeformBlock(c, mid, 1)
        self.aspp_deforms = nn.ModuleList([DeformBlock(c, mid, k) for k in (1, 3, 7)])
        self.global_avg_pool = nn.Sequential(nn.AdaptiveAvgPool2d(1), nn.Conv2d(c, mid, 1, bias=False), nn.BatchNorm2d(mid), nn.ReLU())
        self.conv1 = nn.Conv2d(mid * 5, c, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(c)

    def forward(self, x):
        a = self.aspp1(x)
        parts = [a, *[d(x) for d in self.aspp_deforms], fit(self.global_avg_pool(x), a)]
        return F.relu(self.bn1(self.conv1(torch.cat(parts, 1))))


class DecBlock(nn.Module):
    def __init__(self, cin, cout, mid=64):
        super().__init__()
        self.conv_in = nn.Conv2d(cin, mid, 3, padding=1)
        self.bn_in = nn.BatchNorm2d(mid)
        self.dec_att = ASPPDeformable(mid)
        self.conv_out = nn.Conv2d(mid, cout, 3, padding=1)
        self.bn_out = nn.BatchNorm2d(cout)

    def forward(self, x):
        return self.bn_out(self.conv_out(self.dec_att(F.relu(self.bn_in(self.conv_in(x))))))


class Lateral(nn.Module):
    def __init__(self, cin, cout):
        super().__init__()
        self.conv = nn.Conv2d(cin, cout, 1)

    def forward(self, x):
        return self.conv(x)


class TwoConvs(nn.Module):
    def __init__(self, cin, cout, mid=64):
        super().__init__()
        self.conv1 = nn.Conv2d(cin, mid, 3, padding=1)
        self.conv_out = nn.Conv2d(mid, cout, 3, padding=1)

    def forward(self, x):
        return self.conv_out(self.conv1(x))


def tiles(x, like):
    """Cut the picture into a grid and stack the pieces, so no detail is lost at a small size."""
    b, c, H, W = x.shape
    gh, gw = H // like.shape[2], W // like.shape[3]
    h, w = H // gh, W // gw
    return x.reshape(b, c, gh, h, gw, w).permute(0, 1, 2, 4, 3, 5).reshape(b, c * gh * gw, h, w)


class Decoder(nn.Module):
    def __init__(self, c):
        super().__init__()
        ipt = [ci // 8 for ci in c]
        for name, cin, cout in (("5", 3 * 1024, ipt[0]), ("4", 3 * 256, ipt[0]), ("3", 3 * 64, ipt[1]), ("2", 3 * 16, ipt[2]), ("1", 3, ipt[3])):
            setattr(self, "ipt_blk" + name, TwoConvs(cin, cout))
        out = [c[1], c[2], c[3], c[3] // 2]
        self.decoder_block4 = DecBlock(c[0] + ipt[0], out[0])
        self.decoder_block3 = DecBlock(c[1] + ipt[0], out[1])
        self.decoder_block2 = DecBlock(c[2] + ipt[1], out[2])
        self.decoder_block1 = DecBlock(c[3] + ipt[2], out[3])
        self.conv_out1 = nn.Sequential(nn.Conv2d(out[3] + ipt[3], 1, 1))
        self.lateral_block4 = Lateral(c[1], out[0])
        self.lateral_block3 = Lateral(c[2], out[1])
        self.lateral_block2 = Lateral(c[3], out[2])
        for i, ch in ((4, out[0]), (3, out[1]), (2, out[2])):
            setattr(self, f"gdt_convs_{i}", nn.Sequential(nn.Conv2d(ch, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU()))
            setattr(self, f"gdt_convs_attn_{i}", nn.Sequential(nn.Conv2d(16, 1, 1)))

    def gate(self, p, i):
        return p * getattr(self, f"gdt_convs_attn_{i}")(getattr(self, f"gdt_convs_{i}")(p)).sigmoid()

    def forward(self, x, x1, x2, x3, x4):
        add = lambda p, blk, like: torch.cat((p, blk(fit(tiles(x, p), like))), 1)
        p4 = self.gate(self.decoder_block4(add(x4, self.ipt_blk5, x4)), 4)
        p3 = self.gate(self.decoder_block3(add(fit(p4, x3) + self.lateral_block4(x3), self.ipt_blk4, x3)), 3)
        p2 = self.gate(self.decoder_block2(add(fit(p3, x2) + self.lateral_block3(x2), self.ipt_blk3, x2)), 2)
        p1 = self.decoder_block1(add(fit(p2, x1) + self.lateral_block2(x1), self.ipt_blk2, x1))
        return self.conv_out1(add(fit(p1, x), self.ipt_blk1, x))


class BiRefNet(nn.Module):
    def __init__(self):
        super().__init__()
        c = [3072, 1536, 768, 384]
        self.bb = swin_v1_l()
        self.squeeze_module = nn.Sequential(DecBlock(c[0] + c[1] + c[2] + c[3], c[0]))
        self.decoder = Decoder(c)

    def forward(self, x):
        """x: (1, 3, 1024, 1024), normalized. Returns how sure it is that each pixel belongs to the subject, 0 to 1."""
        whole = self.bb(x)
        half = self.bb(F.interpolate(x, scale_factor=0.5, mode="bilinear", align_corners=True, recompute_scale_factor=True))
        x1, x2, x3, x4 = [torch.cat((a, fit(b, a)), 1) for a, b in zip(whole, half)]
        x4 = self.squeeze_module(torch.cat((fit(x1, x4), fit(x2, x4), fit(x3, x4), x4), 1))
        return self.decoder(x, x1, x2, x3, x4).sigmoid()


def load(path):
    raw = torch.load(path, map_location="cpu", weights_only=True, mmap=True)
    clean = {}
    for k, v in raw.items():
        for p in ("module.", "_orig_mod.", "module."):
            k = k.removeprefix(p)
        if "gdt_convs_pred_" in k or "conv_ms_spvn_" in k:
            continue  # only used while training
        clean[k] = v.float() if v.is_floating_point() else v
    net = BiRefNet()
    net.load_state_dict(clean, strict=True)
    return net.eval()
