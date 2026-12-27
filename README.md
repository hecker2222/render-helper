# Render Helper

Cuts out, cleans up and upscales character images in the browser. Pictures stay on the visitor's device. Unofficial, not made by VS Battles Wiki or Fandom.

## Put it online with GitHub Pages
1. Create a public repository and upload everything in this folder, with `index.html` at the top level and the `m` folder kept as a folder.
2. Settings > Pages > Deploy from a branch > `main`, `/ (root)` > Save.
3. After a few minutes it is at `https://YOUR-NAME.github.io/REPOSITORY/`.

## Credits
IS-Net / DIS (Xuebin Qin et al., Apache 2.0), anime-segmentation (SkyTNT, Apache 2.0), EfficientSAM (Yunyang Xiong et al., Apache 2.0), YOLOX (Megvii, Apache 2.0), BiRefNet (Peng Zheng et al., MIT; sampling steps rewritten to use less memory), Real-ESRGAN (Xintao Wang et al., BSD 3-Clause), ONNX Runtime Web (Microsoft, MIT). Model weights were converted to 8 bits.

The optional SAM 3 test module is not part of this repository. When it is switched on, the visitor's browser loads Transformers.js (Apache 2.0) from jsDelivr and the model `onnx-community/sam3-tracker-ONNX` from Hugging Face. SAM 3 is made by Meta and comes with Meta's own SAM License.
