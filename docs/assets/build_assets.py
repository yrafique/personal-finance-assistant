# ruff: noqa: E501
"""Draws the README's hero, architecture and import-path pictures, each light and dark, wide and phone.

    python docs/assets/build_assets.py [contrast.json]      # from the repo root, with requirements.txt installed

The hero's lines, categories and totals come from a real import of the synthetic sample (engine/sample.py) made in a
temporary folder, not from numbers typed here. Text contrast is computed for every pair used and must be 4.5:1 or more.
"""
from __future__ import annotations

import json
import sys
import tempfile
from html import escape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from engine import sample  # noqa: E402
from engine.ingest.importer import run_import  # noqa: E402
from engine.intel import categorize  # noqa: E402
from engine.ledger import connect, queries  # noqa: E402

OUT = Path(__file__).resolve().parent
FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Helvetica, Arial, sans-serif"
MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"
EASE = "cubic-bezier(.22,1,.36,1)"
THEMES = {
    "light": dict(stage="#f1f1f9", stage2="#e4e4f4", card="#ffffff", inset="#f6f6fb", line="#d9d9e6", ink="#1f2328", muted="#59636e",
                  accent="#4f4dd0", soft="#e9e8fb", good="#0b7a63", goodsoft="#e0f3ee", warn="#9a4a08", warnsoft="#fdeee2",
                  bad="#b3262d", badsoft="#fce9e9", idle="#59636e", idlesoft="#eef0f3", shadow="#1c1a4a", sh=.16, back="#fafaff",
                  shop="#f2a600", home="#257de0", health="#ee7fac", wire="#8a8fa0"),
    "dark": dict(stage="#1c1e2b", stage2="#151722", card="#262936", inset="#1a1c27", line="#3b3f50", ink="#e6edf3", muted="#a3acb8",
                 accent="#a3a1ff", soft="#2c2c4d", good="#3ad6b0", goodsoft="#16352f", warn="#ff9a5c", warnsoft="#3b2618",
                 bad="#ff8a81", badsoft="#40201f", idle="#a3acb8", idlesoft="#2a2d38", shadow="#000000", sh=.55, back="#20222e",
                 shop="#d28e05", home="#338ced", health="#e24d8b", wire="#737a8c"),
}
PAIRS = [("ink", "card"), ("muted", "card"), ("ink", "stage"), ("muted", "stage"), ("ink", "stage2"), ("muted", "stage2"), ("ink", "inset"),
         ("muted", "inset"), ("accent", "soft"), ("accent", "card"), ("accent", "inset"), ("ink", "soft"), ("muted", "soft"), ("good", "goodsoft"),
         ("warn", "warnsoft"), ("bad", "badsoft"), ("idle", "idlesoft"), ("ink", "goodsoft"), ("ink", "warnsoft"), ("ink", "badsoft"),
         ("ink", "idlesoft"), ("good", "card")]
ICON = ('<g transform="translate({x} {y}) scale({s})"><rect width="512" height="512" rx="115" fill="url(#tile)"/><path d="M268 124H388M236 '
        '212H388M124 212H188M156 180V244M124 320H388M124 388H388" fill="none" stroke="#fff" stroke-width="28" stroke-linecap="round"/></g>')


def contrast(a: str, b: str) -> float:
    def lum(h):
        c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        r, g, b = (v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c)
        return .2126 * r + .7152 * g + .0722 * b
    x, y = sorted((lum(a), lum(b)), reverse=True)
    return round((x + .05) / (y + .05), 2)


def dollars(cents: int) -> str:
    return f"{'−' if cents < 0 else ''}{abs(cents) // 100:,}.{abs(cents) % 100:02d}"


def text(x, y, s, size, fill, weight=400, anchor="start", mono=False, cls="", spacing=None):
    track = spacing if spacing is not None else (-.022 * size if size >= 34 else -.012 * size if size >= 24 else 0)
    return (f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}"' + (f' font-weight="{weight}"' if weight != 400 else "")
            + (f' text-anchor="{anchor}"' if anchor != "start" else "") + (f' font-family="{MONO}"' if mono else "")
            + (f' letter-spacing="{track:.2f}"' if track else "") + (f' class="{cls}"' if cls else "") + f">{escape(s)}</text>")


def box(x, y, w, h, fill, r=16, stroke=None, extra=""):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"' + (f' stroke="{stroke}"' if stroke else "") + f" {extra}/>"


def svg(name, w, h, c, title, desc, body, css="", defs=""):
    (OUT / name).write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="t d" '
        f'font-family="{FONT}" style="font-variant-numeric:tabular-nums"><title id="t">{escape(title)}</title><desc id="d">{escape(desc)}</desc>'
        f'<defs><linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6E6CF0"/><stop offset="1" stop-color="#5250D4"/>'
        f'</linearGradient><linearGradient id="stage" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{c["stage"]}"/>'
        f'<stop offset="1" stop-color="{c["stage2"]}"/></linearGradient>'
        f'<filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="{c["shadow"]}" '
        f'flood-opacity="{c["sh"]}"/><feDropShadow dx="0" dy="1.5" stdDeviation="1.5" flood-color="{c["shadow"]}" flood-opacity="{c["sh"] * .6:.2f}"/></filter>'
        f'<filter id="low" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="{c["shadow"]}" '
        f'flood-opacity="{c["sh"] * .6:.2f}"/></filter>'
        f'<marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">'
        f'<path d="M1.5 1.5 8 5 1.5 8.5" fill="none" stroke="{c["wire"]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>{defs}</defs>'
        + (f"<style>{css}</style>" if css else "") + box(0, 0, w, h, "url(#stage)", 28) + "".join(body) + "</svg>\n", encoding="utf-8")


# ------------------------------------------------------------------------------------------------------------ hero
def may_card() -> dict:
    """The sample's May card statement after a real import: its rows in printed order, with the categories the rules gave."""
    with tempfile.TemporaryDirectory() as tmp:
        root, db = Path(tmp) / "Statements", Path(tmp) / "ledger.db"
        sample.write(root)
        run_import(db, root)
        with connect(db) as conn:
            categorize.run(conn, use_local=False, use_claude=False)
            file = "MBNA/card/2026-05-01_to_2026-05-31.pdf"
            rows = [dict(r) for r in conn.execute(
                "SELECT posted_date, description_raw AS name, -amount_cents AS cents, category, flow FROM transactions WHERE source_ref LIKE ?"
                " ORDER BY CAST(substr(source_ref, instr(source_ref, '#') + 1) AS INTEGER)", (file + "#%",))]
            check = next(r for r in queries.reconciliation(conn) if r["file"] == file)
    owed = [-check["opening_cents"]]
    for r in rows:
        owed.append(owed[-1] + r["cents"])
    assert check["status"] == "exact" and owed[-1] == -check["closing_cents"]
    return {"rows": rows, "opening": owed[0], "closing": owed[-1], "owed": owed}


HUE = {"Shopping": "shop", "Clothing": "shop", "Home": "home", "Fitness": "health"}
ORDER = ["Shopping", "Home", "Clothing", "Fitness"]
START, STEP = .5, .42


def hero_css(n: int) -> str:
    end = START + n * STEP + .35
    css = [f".rib{{transform-box:fill-box;animation:grow .8s {EASE} both}}", "@keyframes grow{from{transform:var(--from);opacity:0}30%{opacity:1}}",
           f".in{{animation:in .6s {EASE} both}}@keyframes in{{from{{opacity:0}}}}", ".hit{opacity:0;animation:hit .95s ease-out}@keyframes hit{25%{opacity:1}to{opacity:0}}",
           ".was{opacity:0;animation:was linear}@keyframes was{from{opacity:1}to{opacity:1}}",
           f".rule{{transform-box:fill-box;transform-origin:right;animation:rule .7s {EASE} both}}@keyframes rule{{from{{transform:scaleX(0)}}}}",
           f".done{{animation-delay:{end:.2f}s}}.done2{{animation-delay:{end + .15:.2f}s}}"]
    css.append("@media (prefers-reduced-motion:reduce){.rib,.in,.rule,.hit,.was{animation:none}}")
    return "".join(css)


def counter(x, y, size, owed, fill, muted):
    """The running total, one real step per line; only the last one stays."""
    out, before = [], 0.0
    for i, cents in enumerate(owed[:-1]):
        until = START + i * STEP + .35
        out.append(f'<g class="was" style="animation-duration:{until - before:.2f}s;animation-delay:{before:.2f}s">'
                   + text(x, y, dollars(cents), size, muted, 600, "end") + "</g>")
        before = until
    return "".join(out) + f'<g class="in" style="animation-duration:.01s;animation-delay:{before:.2f}s">' + text(x, y, dollars(owed[-1]), size, fill, 600, "end") + "</g>"


def paper(c, x, y, w, m, gap, size, edge):
    """The statement sheet on top of two older ones. Returns (svg, y of each row, bottom)."""
    h = 104 + gap * (len(m["rows"]) + 1) + 32
    out = [f'<g filter="url(#lift)">{box(x + 8, y + 6, w - 16, h - 8, c["back"], 10, c["line"], f"""transform="rotate(-2.4 {x + w / 2} {y + h})" """)}</g>',
           box(x + 6, y + 4, w - 12, h - 6, c["back"], 10, c["line"], f'transform="rotate(1.5 {x + w / 2} {y + h})"'),
           f'<g filter="url(#lift)">{box(x, y, w, h, c["card"], 10)}</g>', box(x + .5, y + .5, w - 1, h - 1, "none", 10, c["line"])]
    lx, r = x + 28, x + w - 28
    out += [text(lx, y + 42, "Card statement", size + 4, c["ink"], 700), text(r, y + 42, "May 2026", size, c["muted"], anchor="end"),
            f'<path d="M{lx} {y + 60}H{r}" stroke="{c["line"]}" stroke-width="1.5"/>',
            text(lx, y + 92, "Opening balance", size, c["ink"], 600), text(r, y + 92, dollars(m["opening"]), size, c["ink"], 600, "end")]
    ys = []
    for i, row in enumerate(m["rows"]):
        base = y + 92 + gap * (i + 1)
        mid, hue = base - size * .34, HUE.get(row["category"])
        ys.append(mid)
        delay = f"animation-delay:{START + i * STEP - .1:.2f}s"
        out.append(box(x + 12, mid - gap / 2 + 2, w - 24, gap - 4, c["soft"], 8, extra=f'class="hit" style="{delay}"'))
        out += [text(lx, base, row["name"], size, c["ink"]), text(r, base, dollars(row["cents"]), size, c["ink"], anchor="end")]
        if hue and edge:
            out.append(box(x + w - 5, mid - 11, 5, 22, c[hue], 2.5))
        elif hue:
            out.append(box(x + 12, mid - 11, 5, 22, c[hue], 2.5))
        else:
            cx = lx + 108 * size / 20
            out += [box(cx, mid - 15, 128 * size / 20, 30, c["idlesoft"], 15), text(cx + 64 * size / 20, base, "not spending", size - 1, c["idle"], anchor="middle")]
    base = y + 92 + gap * (len(m["rows"]) + 1) + 6
    out += [f'<path d="M{lx} {base - gap + 12}H{r}" stroke="{c["line"]}" stroke-width="1.5"/>', text(lx, base, "Closing balance", size + 1, c["ink"], 700),
            text(r, base, dollars(m["closing"]), size + 1, c["ink"], 700, "end")]
    return "".join(out), ys, y + h


def check_card(c, x, y, w, m, size):
    lx, r, gap = x + 24, x + w - 24, size * 1.75
    b = y + size * 1.95
    d = b + gap * 2 + 10
    rule = r - 88 * size / 20
    return "".join([
        f'<g filter="url(#lift)">{box(x, y, w, d - y + 34, c["card"], 16)}</g>', box(x + .5, y + .5, w - 1, d - y + 33, "none", 16, c["line"]),
        text(lx, b, "Statement says", size, c["muted"]), text(r, b, dollars(m["closing"]), size, c["ink"], 600, "end"),
        text(lx, b + gap, "Ledger adds up to", size, c["muted"]), counter(r, b + gap, size, m["owed"], c["ink"], c["muted"]),
        f'<path d="M{lx} {b + gap + 17}H{r}" stroke="{c["line"]}" stroke-width="1.5"/>',
        f'<g class="in done">{text(lx, d, "Difference", size + 4, c["ink"], 700)}{text(r, d, "0.00", size + 6, c["accent"], 700, "end")}</g>',
        f'<g stroke="{c["accent"]}" stroke-width="3" stroke-linecap="round"><path class="rule done" d="M{rule:.0f} {d + 11:.0f}H{r}"/>'
        f'<path class="rule done2" d="M{rule:.0f} {d + 18:.0f}H{r}"/></g>'])


def ribbons(c, m, ys, start, left, right, x0, x1, vertical=False):
    """One band per purchase, as wide as its amount at both ends (``left`` and ``right`` are units per dollar)."""
    total = {k: sum(r["cents"] for r in m["rows"] if r["category"] == k) for k in ORDER}
    pos, nodes, at = start, {}, {}
    for k in ORDER:
        nodes[k] = at[k] = pos
        pos += total[k] / 100 * right + 16
    out, defs = [], []
    for i, (row, y) in enumerate(zip(m["rows"], ys)):
        k = row["category"]
        if k not in nodes:
            continue
        a, b, mid = row["cents"] / 100 * left, row["cents"] / 100 * right, (x0 + x1) / 2
        s0, s1, e0, e1 = y - a / 2, y + a / 2, at[k], at[k] + b
        at[k] += b
        p = (lambda u, v: f"{v:.1f} {u:.1f}") if vertical else (lambda u, v: f"{u:.1f} {v:.1f}")
        d = (f"M{p(x0, s0)}C{p(mid, s0)} {p(mid, e0)} {p(x1, e0)}L{p(x1, e1)}C{p(mid, e1)} {p(mid, s1)} {p(x0, s1)}Z")
        axis = 'x1="0" y1="0" x2="0" y2="1"' if vertical else 'x1="0" y1="0" x2="1" y2="0"'
        defs.append(f'<linearGradient id="g{i}" {axis}><stop offset="0" stop-color="{c[HUE[k]]}" stop-opacity=".38"/>'
                    f'<stop offset="1" stop-color="{c[HUE[k]]}" stop-opacity=".82"/></linearGradient>')
        way = "transform-origin:top;--from:scaleY(0)" if vertical else "transform-origin:left;--from:scaleX(0)"
        out.append(f'<path class="rib" style="{way};animation-delay:{START + i * STEP:.2f}s" d="{d}" fill="url(#g{i})"/>')
    return "".join(out), "".join(defs), nodes, total


def hero(theme, c, m):
    last = {r["category"]: i for i, r in enumerate(m["rows"])}
    title = "Personal Finance Assistant"
    desc = ("A sample card statement for May 2026. Each printed purchase flows out of the page as a band into its category: "
            "Shopping, Home, Clothing and Fitness. The ledger total and the statement's closing balance are both 338.12, a difference of 0.00.")
    sheet, ys, _ = paper(c, 72, 156, 436, m, 41, 20, True)
    bands, defs, nodes, total = ribbons(c, m, ys, 150, .25, .66, 508, 812)
    side = []
    for k in ORDER:
        h = total[k] / 100 * .66
        base, delay = nodes[k] + h / 2 + 7.5, f'class="in" style="animation-delay:{START + last[k] * STEP + .3:.2f}s"'
        side.append(f'<g {delay}>{box(812, round(nodes[k], 1), 12, round(h, 1), c[HUE[k]], 4)}{text(842, base, k, 22, c["ink"], 600)}'
                    f'{text(1112, base, dollars(total[k]), 22, c["ink"], anchor="end")}</g>')
    body = [ICON.format(x=72, y=44, s=.125), text(154, 74, title, 38, c["ink"], 700), text(154, 105, "Every line on the statement, accounted for to the cent.", 22, c["muted"]),
            box(1010, 56, 126, 34, c["soft"], 17), text(1073, 80, "Sample data", 19, c["accent"], 600, "middle"),
            bands, sheet, *side, check_card(c, 812, 446, 324, m, 20)]
    svg(f"hero-{theme}.svg", 1200, 640, c, title, desc, body, hero_css(len(m["rows"])), defs)

    sheet, ys, bottom = paper(c, 40, 186, 560, m, 46, 24, False)
    # On a phone the bands leave the foot of the page, in the order of the lines that made them.
    spend = [i for i, r in enumerate(m["rows"]) if r["category"] in HUE]
    left, right, x = .9, 1.5, 0
    xs, width = [0.0] * len(ys), sum(m["rows"][i]["cents"] for i in spend) / 100 * left + 8 * (len(spend) - 1)
    x = 320 - width / 2
    for i in spend:
        w = m["rows"][i]["cents"] / 100 * left
        xs[i], x = x + w / 2, x + w + 8
    top = bottom + 190
    bands, defs, nodes, total = ribbons(c, m, xs, 320 - (sum(r["cents"] for r in m["rows"] if r["category"] in HUE) / 100 * right + 48) / 2, left, right, bottom, top, True)
    side = []
    for k in ORDER:
        w = total[k] / 100 * right
        mid, delay = nodes[k] + w / 2, f'class="in" style="animation-delay:{START + last[k] * STEP + .3:.2f}s"'
        side.append(f'<g {delay}>{box(round(nodes[k], 1), top, round(w, 1), 10, c[HUE[k]], 4)}{text(round(mid, 1), top + 42, k, 21, c["ink"], 600, "middle")}'
                    f'{text(round(mid, 1), top + 70, dollars(total[k]), 21, c["ink"], anchor="middle")}</g>')
    body = [ICON.format(x=40, y=40, s=.125), text(122, 70, "Personal Finance", 34, c["ink"], 700), text(122, 104, "Assistant", 34, c["ink"], 700),
            text(40, 148, "Every line accounted for, to the cent.", 24, c["muted"]), box(462, 46, 138, 36, c["soft"], 18), text(531, 71, "Sample data", 21, c["accent"], 600, "middle"),
            bands, sheet, *side, check_card(c, 40, top + 100, 560, m, 24)]
    svg(f"hero-phone-{theme}.svg", 640, int(top + 304), c, title, desc, body, hero_css(len(m["rows"])), defs)


# ---------------------------------------------------------------------------------------------------- architecture
def wire(c, d, both=False, off=False):
    return (f'<path d="{d}" fill="none" stroke="{c["wire"]}" stroke-width="2.2" stroke-linecap="round" marker-end="url(#tip)"'
            + (' marker-start="url(#tip)"' if both else "") + (' stroke-dasharray="2 7"' if off else "") + "/>")


def card(c, x, y, w, h, title, lines, size=20, mono_title=True, fill=None, dashed=False):
    fill = fill or c["card"]
    step = size * 1.42
    dash = 'stroke-dasharray="6 6"' if dashed else ""
    out = [box(x, y, w, h, fill, 14, c["line"], dash + ("" if dashed else ' filter="url(#low)"')), text(x + 20, y + size * 1.75, title, size + 1, c["ink"], 700, mono=mono_title, spacing=-.4)]
    out += [text(x + 20, round(y + size * 1.8 + step * (i + 1), 1), s, size - 1, c["muted"]) for i, s in enumerate(lines)]
    return "".join(out)


ARCH_DESC = ("Everything runs on one computer. The Next.js web app on port 3000 forwards /api requests to a FastAPI engine on port 8600. The engine's packages "
             "ingest, ledger, plaid and intel share one SQLite file. Statement files enter through ingest. Plaid, Claude and Hugging Face are outside, optional and off by default.")


def architecture(theme, c):
    tag = lambda x, y, s, bg="stage", a="start": text(x, y, s, 19, c["muted"], anchor=a)  # noqa: E731
    b = [box(28, 28, 838, 864, c["inset"], 22, c["line"]), text(56, 68, "Your computer", 22, c["ink"], 700), text(838, 68, "listens on 127.0.0.1 only", 19, c["muted"], anchor="end"),
         text(916, 68, "Outside, off by default", 21, c["ink"], 700),
         card(c, 56, 92, 782, 104, "web/", ["Next.js 16 and React 19 on port 3000. 11 screens, SWR for data,", "Motion for movement, Recharts and a hand-drawn Sankey."]),
         wire(c, "M300 200V278", True), tag(320, 234, "JSON over HTTP, money as whole cents"), tag(320, 260, "/api/* forwarded by next.config.ts"),
         card(c, 56, 284, 782, 78, "engine/api/", ["FastAPI on uvicorn, port 8600. Refuses any Host name but its own."]),
         wire(c, "M447 366V404", True), tag(467, 392, "Python calls"), text(838, 392, "engine/, Python 3.12", 19, c["muted"], anchor="end"),
         box(56, 412, 782, 300, "none", 18, c["accent"], 'stroke-width="1.6"'),
         card(c, 76, 432, 216, 260, "ingest/", ["parsers.py", "importer.py", "flows.py", "", "pdfplumber, pandas,", "openpyxl"]),
         card(c, 346, 432, 216, 260, "ledger/", ["settle.py", "queries.py", "moneyflow.py", "loans.py", "", "What counts, once"]),
         card(c, 616, 432, 202, 120, "plaid/", ["httpx, and Fernet", "for the tokens"]),
         card(c, 616, 572, 202, 120, "intel/", ["categorize.py", "ask.py, redact.py"]),
         wire(c, "M294 560H342"), wire(c, "M614 492H566"), wire(c, "M566 632H612", True),
         wire(c, "M184 784V696"), tag(200, 748, "read on import"), wire(c, "M454 696V784", True), tag(470, 748, "SQL, one transaction"),
         card(c, 76, 788, 216, 84, "Statements/", ["CSV, XLSX, PDF"]),
         card(c, 346, 788, 472, 84, ".ledger/ledger.db", ["SQLite in WAL mode, file mode 0600"], fill=c["soft"]),
         card(c, 916, 92, 256, 104, "Plaid Link", ["bank sign-in window,", "cdn.plaid.com"], mono_title=False, dashed=True),
         card(c, 916, 432, 256, 120, "Plaid", ["your own keys,", "sync when you press it"], mono_title=False, dashed=True),
         card(c, 916, 572, 256, 120, "Claude", ["redacted text only,", "after you switch it on"], mono_title=False, dashed=True),
         card(c, 916, 788, 256, 84, "Hugging Face", ["local model downloads"], mono_title=False, dashed=True),
         wire(c, "M842 144H912", True, True), wire(c, "M822 492H912", True, True), wire(c, "M822 632H912", True, True), wire(c, "M822 668C872 668 862 830 912 830", False, True)]
    svg(f"architecture-{theme}.svg", 1200, 920, c, "Architecture", ARCH_DESC, b)

    k = dict(size=22)
    b = [box(20, 20, 600, 1106, c["inset"], 22, c["line"]), text(44, 62, "Your computer", 26, c["ink"], 700), text(596, 62, "127.0.0.1 only", 21, c["muted"], anchor="end"),
         card(c, 44, 86, 552, 114, "web/", ["Next.js 16, React 19, port 3000", "11 screens, SWR, Motion, Recharts"], **k),
         wire(c, "M120 206V282", True), text(144, 238, "JSON over HTTP, whole cents", 21, c["muted"]), text(144, 266, "/api/* forwarded by next.config.ts", 21, c["muted"]),
         card(c, 44, 288, 552, 82, "engine/api/", ["FastAPI on uvicorn, port 8600"], **k), wire(c, "M120 376V418", True), text(144, 406, "Python calls", 21, c["muted"]),
         box(44, 426, 552, 470, "none", 18, c["accent"], 'stroke-width="1.8"'),
         card(c, 62, 444, 516, 84, "ingest/", ["parsers.py, importer.py, flows.py"], **k), wire(c, "M120 532V554"),
         card(c, 62, 560, 516, 84, "ledger/", ["settle.py, queries.py, moneyflow.py"], **k), wire(c, "M120 670V648"),
         card(c, 62, 676, 516, 84, "plaid/", ["httpx, Fernet for the tokens"], **k),
         card(c, 62, 792, 516, 84, "intel/", ["categorize.py, ask.py, redact.py"], **k),
         wire(c, "M120 900V968", True), text(144, 942, "SQL, one transaction per change", 21, c["muted"]),
         card(c, 44, 974, 552, 116, ".ledger/ledger.db", ["SQLite in WAL mode, file mode 0600", "Statements/ sits beside it: CSV, XLSX, PDF"], fill=c["soft"], **k),
         text(44, 1174, "Outside, off by default", 25, c["ink"], 700),
         card(c, 20, 1194, 600, 84, "Plaid", ["your own keys, sync when you press it"], mono_title=False, dashed=True, **k),
         card(c, 20, 1294, 600, 84, "Claude", ["redacted text only, after you switch it on"], mono_title=False, dashed=True, **k),
         card(c, 20, 1394, 600, 84, "Hugging Face", ["local model downloads"], mono_title=False, dashed=True, **k)]
    svg(f"architecture-phone-{theme}.svg", 640, 1500, c, "Architecture", ARCH_DESC, b)


# --------------------------------------------------------------------------------------------- the path of one PDF
# (kind, title, detail, [(branch label, tone, outcome, what happens)])
PATH = [
    ("step", "A statement PDF", "Statements/MBNA/card/", []),
    ("step", "Take out the text", "parse_mbna() with pdfplumber", [("cannot be opened", "bad", "Failed", "No rows used. Other files still import.")]),
    ("ask", "Is a statement period printed?", "_MBNA_PERIOD", [("no", "bad", "Failed", "Not a layout it knows, so no guessing.")]),
    ("step", "Read each line and the printed totals", "_MBNA_LINE and _MBNA_SUM", []),
    ("ask", "Do the lines add up to those totals?", "recon_status()", [("no", "warn", "Mismatch", "Marked. Its rows still go in.")]),
    ("step", "Whole cents, one id per row, no doubles", "to_cents() and dedup_overlapping()", []),
    ("ask", "Did the folder give any rows?", "_write()", [("none", "bad", "Refused", "An empty folder never hides a ledger.")]),
    ("step", "Write and settle in one transaction", "BEGIN IMMEDIATE, then settle()", [("any error", "bad", "Rolled back", "The ledger stays as it was.")]),
    ("ask", "Opening + rows = closing, in cents?", "reconciliation()", [("no", "warn", "Differs", "The app shows by how much.")]),
    ("end", "Exact", "Shown on the Accounts screen", []),
]
PATH_DESC = ("A PDF is opened, its period is found, its lines and printed totals are read and compared, amounts become whole cents, and everything is written in one "
             "transaction. Then opening balance plus rows must equal the closing balance. Unreadable files give no rows, a mismatch is kept but marked, "
             "an empty folder is refused, and an error rolls everything back.")


def node(c, kind, x, y, w, h, title, detail, size):
    mid = y + h / 2
    fill, stroke, ink = {"step": (c["card"], c["line"], c["ink"]), "ask": (c["soft"], c["accent"], c["ink"]), "end": (c["goodsoft"], c["good"], c["ink"])}[kind]
    out = box(x, y, w, h, fill, h / 2 if kind == "ask" else 14, stroke, ('stroke-width="1.6"' if kind != "step" else 'filter="url(#low)"'))
    pad = x + (34 if kind == "ask" else 22)
    if kind == "end":
        out += f'<circle cx="{x + 40}" cy="{mid}" r="17" fill="{c["good"]}"/><path d="M{x + 32} {mid}l6 6 10-11" fill="none" stroke="{c["goodsoft"]}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>'
        pad = x + 72
    return out + text(pad, round(mid - 5, 1), title, size, ink, 600) + text(pad, round(mid + size, 1), detail, size - 2, c["muted"], mono="(" in detail or "/" in detail or "_" in detail, spacing=-.2)


def import_path(theme, c):
    b, x, w, h, gap, ex = [], 40, 520, 68, 26, 760
    for i, (kind, title, detail, exits) in enumerate(PATH):
        y = 40 + i * (h + gap)
        if i:
            b.append(wire(c, f"M{x + 60} {y - gap + 2}V{y - 5}"))
            if PATH[i - 1][0] == "ask":
                b.append(text(x + 80, y - 6, "yes", 19, c["accent"], 600))
        b.append(node(c, kind, x, y, w, h, title, detail, 21))
        for label, tone, name, what in exits:
            b += [wire(c, f"M{x + w + 6} {y + h / 2}H{ex - 8}"), text((x + w + ex) / 2, y + h / 2 - 10, label, 19, c["muted"], anchor="middle"),
                  box(ex, y, 400, h, c[tone + "soft"], 14), text(ex + 22, y + 29, name, 21, c[tone], 700), text(ex + 22, y + 54, what, 19, c["ink"])]
    svg(f"import-path-{theme}.svg", 1200, 40 + len(PATH) * (h + gap) + 14, c, "The path of one PDF statement", PATH_DESC, b)

    b, y, h = [], 30, 84
    for i, (kind, title, detail, exits) in enumerate(PATH):
        if i:
            b.append(wire(c, f"M64 {y - 26}V{y - 5}"))
            if PATH[i - 1][0] == "ask":
                b.append(text(84, y - 7, "yes", 21, c["accent"], 600))
        b.append(node(c, kind, 24, y, 592, h, title, detail, 25))
        y += h
        for label, tone, name, what in exits:
            b += [f'<path d="M64 {y + 2}V{y + 100 + 14}" stroke="{c["wire"]}" stroke-width="2.2"/>', wire(c, f"M64 {y + 60}H110"),
                  box(118, y + 12, 498, 96, c[tone + "soft"], 14), text(138, y + 44, name, 24, c[tone], 700),
                  text(596, y + 44, label, 21, c["ink"], anchor="end"), text(138, y + 80, what, 23, c["ink"])]
            y += 110
        y += 32
    svg(f"import-path-phone-{theme}.svg", 640, y, c, "The path of one PDF statement", PATH_DESC, b)


if __name__ == "__main__":
    may, ratios = may_card(), {}
    for theme, c in THEMES.items():
        ratios[theme] = {f"{a} on {b}": contrast(c[a], c[b]) for a, b in PAIRS}
        low = {k: v for k, v in ratios[theme].items() if v < 4.5}
        assert not low, (theme, low)
        hero(theme, c, may)
        architecture(theme, c)
        import_path(theme, c)
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(ratios, indent=1))
    print("lowest contrast:", {t: min(r.items(), key=lambda kv: kv[1]) for t, r in ratios.items()})
