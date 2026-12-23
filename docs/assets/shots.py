# ruff: noqa: E501
"""Takes the README's screenshots from the running app on the synthetic sample, and frames them.

    pip install playwright pillow && playwright install chromium
    python docs/assets/shots.py http://127.0.0.1:3000        # after "Try it" in the README

Before running it, add the loan and connect the pretend bank as web/tests/app.spec.ts does, with the engine started by
``python -m tests.fake_plaid``. Everything on screen is invented. Captured at 2x, light and dark, saved as WebP with a
transparent margin so the shadow works on either page colour.
"""
from __future__ import annotations

import base64
import io
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent
SHADOW = "0 0 0 1px rgba(127,127,127,.28), 0 2px 6px rgba(0,0,0,.16), 0 12px 28px rgba(0,0,0,.22)"
# name -> (address, window height, height on a phone or None)
SCREENS = {
    "money-flow": ("/flows?from=2026-01&to=2026-06", 1140, None),
    "overview": ("/", 1117, 844),
    "calendar": ("/calendar", 880, 844),
    "accounts": ("/accounts", 944, 844),
    "spending": ("/spending?month=2026-06", 0, 844),
}
NOTE = {"light": "#59636e", "dark": "#9ea7b3"}


def frame(browser, shots: list[bytes], width: int, name: str, radius: int, note: str = "", colour: str = "") -> None:
    """One or more captures side by side with rounded corners and a soft shadow."""
    imgs = "".join(f'<img src="data:image/png;base64,{base64.b64encode(s).decode()}" width="{width}" style="border-radius:{radius}px;box-shadow:{SHADOW}">' for s in shots)
    label = f'<p style="margin:26px 0 0;text-align:center;font:600 {"30" if len(shots) > 1 else "19"}px -apple-system,sans-serif;color:{colour}">{note}</p>' if note else ""
    page = browser.new_page(viewport={"width": (width + 44) * len(shots) + 60, "height": 1300}, device_scale_factor=2)
    page.set_content(f'<body style="margin:0;background:transparent"><div id="f" style="display:inline-block;padding:28px 28px 36px">'
                     f'<div style="display:flex;gap:44px">{imgs}</div>{label}</div>')
    png = page.locator("#f").screenshot(omit_background=True)
    page.close()
    path = OUT / f"{name}.webp"
    Image.open(io.BytesIO(png)).save(path, "WEBP", quality=88, method=6, alpha_quality=90)
    print(f"{path.name}: {path.stat().st_size // 1024} KB")
    assert path.stat().st_size < 500_000


def main(base: str) -> None:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for theme in ("light", "dark"):
            wide = browser.new_page(viewport={"width": 1280, "height": 900}, device_scale_factor=2, color_scheme=theme)
            phone = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, color_scheme=theme, has_touch=True, is_mobile=True)
            small: dict[str, bytes] = {}
            for name, (path, tall, short) in SCREENS.items():
                if tall:
                    wide.set_viewport_size({"width": 1280, "height": tall})
                    wide.goto(base + path, wait_until="networkidle")
                    wide.wait_for_timeout(2500)   # the entrance motion and the count-up finish
                    assert wide.get_by_text("Sample data").first.is_visible()
                    frame(browser, [wide.screenshot()], 1280, f"{name}-{theme}", 12)
                if short:
                    phone.goto(base + path, wait_until="networkidle")
                    phone.wait_for_timeout(2500)
                    small[name] = phone.screenshot()
            wide.goto(base + "/accounts", wait_until="networkidle")
            wide.set_viewport_size({"width": 1000, "height": 1400})
            card = wide.locator("section, article, div.card").filter(has=wide.get_by_role("heading", name="Statement check")).last
            card.scroll_into_view_if_needed()
            wide.wait_for_timeout(2500)
            at = card.bounding_box()
            clip = {"x": at["x"], "y": at["y"], "width": at["width"], "height": min(at["height"], 541)}
            frame(browser, [wide.screenshot(clip=clip)], round(at["width"]), f"statement-check-{theme}", 12)
            for name in ("overview", "calendar", "accounts", "spending"):
                frame(browser, [small[name]], 390, f"{name}-phone-{theme}", 34, "Sample data", NOTE[theme])
            frame(browser, [small[n] for n in ("overview", "spending", "calendar")], 390, f"phones-{theme}", 34, "Sample data", NOTE[theme])
        browser.close()


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3000")
