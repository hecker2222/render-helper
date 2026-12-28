# LoRIII Cut

Cuts characters out of pictures. Made for [Render Helper](https://hecker2222.github.io/render-helper/).
Three full-size BiRefNet models look at the picture and a set of rules settles their differences (`loriii/fuse.py`). That is too heavy for a phone browser.

## Use

```
curl --data-binary @picture.png "https://YOUR-ADDRESS/v1/cut?out=render" -o render.png
```

`out=mask` gives a black and white mask, `out=render` a transparent PNG. PNG, JPEG and WebP, up to 12 MB and 25 megapixels.
Each visitor gets 6 cuts a minute and 60 a day. Pictures are never saved.

## Put it online (Modal)

1. Make an account at modal.com and set a workspace budget (see their docs on Budgets), so it stops instead of charging you.
2. Make an API token in your Modal settings. It has two parts, an ID and a secret. Treat the secret like a password.
3. In this GitHub repository, open Settings, Secrets and variables, Actions. Add `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`.
4. Open Actions, choose "Deploy LoRIII Cut", press Run workflow. The address is printed at the end.

## Run on your own computer

```
pip install -r requirements.txt
python run_local.py   # downloads 1.8 GB once; needs about 6 GB of free memory
```

## Credits

BiRefNet by ZhengPeng and others, MIT licence, see `LICENSE-BiRefNet`. https://github.com/ZhengPeng7/BiRefNet
