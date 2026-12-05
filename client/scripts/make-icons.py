"""Draws the placeholder Librete icon and splash, and exports the PWA icons.

Run: uv run --no-project --with pillow python scripts/make-icons.py
Then: npx @capacitor/assets generate --assetPath resources --android
To use a real logo instead, replace resources/icon.png (1024x1024) and resources/splash.png
(2732x2732) and skip the drawing step with --no-draw.
"""

import sys

from PIL import Image, ImageDraw

BLUE = (47, 89, 119)
WHITE = (255, 255, 255)
LINE = (190, 205, 216)
ACCENT = (224, 165, 38)


def draw_icon(size=1024):
    image = Image.new("RGB", (size, size), BLUE)
    d = ImageDraw.Draw(image)
    s = size / 1024
    # Page
    d.rounded_rectangle([262 * s, 196 * s, 762 * s, 828 * s], radius=56 * s, fill=WHITE)
    # Three checklist rows
    for i, y in enumerate((340, 500, 660)):
        box = [330 * s, (y - 44) * s, 418 * s, (y + 44) * s]
        if i == 0:
            d.rounded_rectangle(box, radius=16 * s, fill=ACCENT)
            d.line(
                [(348 * s, y * s), (370 * s, (y + 24) * s), (402 * s, (y - 26) * s)],
                fill=WHITE,
                width=int(16 * s),
                joint="curve",
            )
        else:
            d.rounded_rectangle(box, radius=16 * s, outline=LINE, width=int(12 * s))
        d.rounded_rectangle(
            [460 * s, (y - 14) * s, 694 * s, (y + 14) * s], radius=14 * s, fill=LINE
        )
    return image


def main():
    if "--no-draw" not in sys.argv:
        icon = draw_icon()
        icon.save("resources/icon.png")
        splash = Image.new("RGB", (2732, 2732), BLUE)
        splash.paste(icon.resize((800, 800), Image.LANCZOS), (966, 966))
        splash.save("resources/splash.png")
        splash.save("resources/splash-dark.png")

    icon = Image.open("resources/icon.png").convert("RGB")
    for size in (48, 72, 96, 128, 144, 192, 256, 384, 512):
        icon.resize((size, size), Image.LANCZOS).save(f"public/icons/icon-{size}x{size}.png")
    maskable = Image.new("RGB", (512, 512), BLUE)
    maskable.paste(icon.resize((410, 410), Image.LANCZOS), (51, 51))
    maskable.save("public/icons/maskable-512x512.png")
    icon.save("public/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])


if __name__ == "__main__":
    main()
