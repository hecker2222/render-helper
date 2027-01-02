# Render Helper

> **Under development.** Testing is paused while the cutter is being rebuilt. Please don't test this version or report problems for now.

Cuts out, cleans up and upscales character images in the browser. Pictures stay on the visitor's device. Unofficial, not made by VS Battles Wiki or Fandom.

## Put it online with GitHub Pages
1. Create a public repository and upload everything in this folder, with `index.html` at the top level and the `m` folder kept as a folder.
2. Settings > Pages > Deploy from a branch > `main`, `/ (root)` > Save.
3. After a few minutes it is at `https://YOUR-NAME.github.io/REPOSITORY/`.

## Credits
IS-Net / DIS (Xuebin Qin et al., Apache 2.0), anime-segmentation (SkyTNT, Apache 2.0), EfficientSAM (Yunyang Xiong et al., Apache 2.0), YOLOX (Megvii, Apache 2.0), BiRefNet (Peng Zheng et al., MIT; sampling steps rewritten to use less memory), Real-ESRGAN (Xintao Wang et al., BSD 3-Clause), ONNX Runtime Web (Microsoft, MIT). Model weights were converted to 8 bits.

On a computer with a graphics card (WebGPU), the models run there; otherwise they run on the processor. The unpacked plans for the card are in `g/`, the engine is ONNX Runtime Web (MIT) in `gpu/`.

Three modules are not part of this repository. When one is switched on, the visitor's browser downloads it from Hugging Face:
- LoRIII Cut: `ZhengPeng7/BiRefNet`, `BiRefNet_dynamic` and `BiRefNet_HR` by Peng Zheng et al. (MIT). `g/lor-*.bin` (the same network rewritten in slices), `loriii.js` and `loriii-fuse.js` (how the three answers are settled) are ours.
- SAM 3, `onnx-community/sam3-tracker-ONNX`, through Transformers.js (Apache 2.0). SAM 3 is made by Meta and comes with Meta's own SAM License.
- ToonOut by Matteo Muratori and Joel Seytre (MIT), as published in `sprited/birefnet-toonout-onnx`. Only `g/toon.bin`, a plan that runs the same steps in slices, is ours.
