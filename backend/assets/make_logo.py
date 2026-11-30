"""Generate the demo organisation logo set with Pillow.

Outputs (all transparent PNG, sized to content):
  demo-logo.png        lock-up for light surfaces (dark wordmark)   -> PDF letterheads, white pages
  demo-logo-dark.png   lock-up for dark surfaces (white wordmark)   -> header bar, sign-in panel
  demo-logo-mark.png   square mark only                             -> favicon-style uses
Run: python assets/make_logo.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
BLUE = (15, 98, 254)
GREEN = (36, 161, 72)
INK = (22, 22, 22)
GOLD = (241, 194, 27)
WHITE = (255, 255, 255)
GREY = (111, 111, 111)
LIGHTGREY = (198, 198, 198)


def font(size: int, bold: bool = True):
    names = ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"] if bold else ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"]
    for name in names:
        for folder in (Path("C:/Windows/Fonts"), Path("/usr/share/fonts/truetype/dejavu")):
            p = folder / name
            if p.exists():
                return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def mark(size: int = 256) -> Image.Image:
    """Square mark: blue tile with three rising bars (branches) and a gold coin. Self-contained, works on any background."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=size // 8, fill=GREEN)
    pad = size * 0.18
    base = size - pad
    bw = size * 0.14
    gap = size * 0.08
    x = pad
    for h in (0.30, 0.46, 0.62):
        d.rounded_rectangle((x, base - size * h, x + bw, base), radius=bw * 0.18, fill=WHITE)
        x += bw + gap
    cx, cy, cr = size - pad - bw * 0.55, pad + bw * 0.75, size * 0.10
    d.ellipse((cx - cr, cy - cr, cx + cr, cy + cr), fill=GOLD)
    d.ellipse((cx - cr * 0.55, cy - cr * 0.55, cx + cr * 0.55, cy + cr * 0.55), outline=INK, width=max(2, size // 128))
    return img


def lockup(dark_surface: bool, height: int = 320) -> Image.Image:
    """Mark + 'Lifetime Stock Feeds' wordmark + descriptor, canvas sized to the text so nothing is cropped."""
    h = height
    f_bold = font(int(h * 0.40))
    f_reg = font(int(h * 0.40), bold=False)
    f_small = font(int(h * 0.125), bold=False)
    probe = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    w_zmb = probe.textlength("Lifetime", font=f_bold)
    w_hold = probe.textlength("Stock Feeds", font=f_reg)
    w_desc = probe.textlength("ZIMBABWE MULTI-BRANCH HOLDINGS (PVT) LTD", font=f_small)
    mark_size = int(h * 0.82)
    gap = int(h * 0.22)
    text_w = max(w_zmb + int(h * 0.09) + w_hold, w_desc)
    width = int(mark_size + gap + text_w + h * 0.12)
    img = Image.new("RGBA", (width, h), (0, 0, 0, 0))
    img.alpha_composite(mark(mark_size), (0, (h - mark_size) // 2))
    d = ImageDraw.Draw(img)
    x = mark_size + gap
    word = WHITE if dark_surface else INK
    accent = (120, 169, 255) if dark_surface else BLUE
    desc = LIGHTGREY if dark_surface else GREY
    y_word = int(h * 0.14)
    d.text((x, y_word), "Lifetime", font=f_bold, fill=word)
    d.text((x + w_zmb + int(h * 0.09), y_word), "Stock Feeds", font=f_reg, fill=accent)
    d.text((x + int(h * 0.01), int(h * 0.64)), "LIFETIME STOCK FEEDS (PVT) LTD  ·  FEED · MEDICINE · SUPPLY", font=f_small, fill=desc)
    return img


if __name__ == "__main__":
    lockup(False).save(HERE / "demo-logo.png", optimize=True)
    lockup(True).save(HERE / "demo-logo-dark.png", optimize=True)
    mark(512).save(HERE / "demo-logo-mark.png", optimize=True)
    print("written demo-logo.png", lockup(False).size, "demo-logo-dark.png", lockup(True).size)
