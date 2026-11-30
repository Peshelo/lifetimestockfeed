"""Flat SVG product pictures for the point of sale (feed bags, medicine bottle, supplement tub, equipment).
Run: python make_pos_icons.py  -> public/pos/*.svg
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent / "public" / "pos"
OUT.mkdir(parents=True, exist_ok=True)


def bag(colour: str, label: str, accent: str, motif: str) -> str:
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="160" height="120">
  <rect width="160" height="120" fill="#f4f4f4"/>
  <path d="M48 22 h64 l6 8 v70 a6 6 0 0 1 -6 6 h-64 a6 6 0 0 1 -6 -6 v-70 z" fill="{colour}"/>
  <path d="M48 22 h64 l-4 -8 h-56 z" fill="{accent}" opacity=".9"/>
  <rect x="50" y="46" width="60" height="30" rx="2" fill="#ffffff"/>
  <text x="80" y="58" font-family="IBM Plex Sans, Arial, sans-serif" font-size="9" font-weight="700" text-anchor="middle" fill="{colour}">{label}</text>
  <text x="80" y="70" font-family="IBM Plex Sans, Arial, sans-serif" font-size="7" text-anchor="middle" fill="#525252">LIFETIME STOCK FEEDS</text>
  {motif}
  <rect x="44" y="96" width="72" height="4" fill="{accent}" opacity=".8"/>
</svg>"""


ICONS = {
    "poultry": bag("#f1c21b", "BROILER · LAYERS", "#8e6a00", '<circle cx="128" cy="36" r="10" fill="#ffffff" stroke="#8e6a00" stroke-width="2"/><path d="M118 36 l-6 -4 v8 z" fill="#ff832b"/><circle cx="131" cy="33" r="1.6" fill="#161616"/>'),
    "cattle": bag("#198038", "DAIRY · BEEF", "#044317", '<rect x="116" y="28" width="24" height="16" rx="7" fill="#ffffff" stroke="#044317" stroke-width="2"/><path d="M118 28 q-6 -8 -2 -10 M138 28 q6 -8 2 -10" stroke="#044317" stroke-width="2" fill="none"/><circle cx="124" cy="36" r="1.6" fill="#161616"/><circle cx="132" cy="36" r="1.6" fill="#161616"/>'),
    "pig": bag("#ff7eb6", "PIG FEED", "#9f1853", '<ellipse cx="128" cy="36" rx="12" ry="9" fill="#ffffff" stroke="#9f1853" stroke-width="2"/><ellipse cx="134" cy="37" rx="4" ry="3" fill="#ff7eb6"/><circle cx="124" cy="33" r="1.5" fill="#161616"/>'),
    "goat": bag("#a56eff", "GOAT · SHEEP", "#491d8b", '<path d="M118 44 l10 -18 l10 18 z" fill="#ffffff" stroke="#491d8b" stroke-width="2"/><path d="M122 28 l-4 -8 M134 28 l4 -8" stroke="#491d8b" stroke-width="2"/>'),
    "dog": bag("#ba4e00", "PET FOOD", "#5e2a00", '<circle cx="128" cy="36" r="10" fill="#ffffff" stroke="#5e2a00" stroke-width="2"/><ellipse cx="119" cy="34" rx="3" ry="6" fill="#5e2a00"/><ellipse cx="137" cy="34" rx="3" ry="6" fill="#5e2a00"/><circle cx="128" cy="38" r="2" fill="#161616"/>'),
    "horse": bag("#6f6f6f", "HORSE CUBES", "#262626", '<path d="M116 46 q2 -18 14 -20 q10 -1 10 8 q-6 2 -8 10 z" fill="#ffffff" stroke="#262626" stroke-width="2"/><path d="M126 26 l-2 -7 l6 5" fill="#262626"/>'),
    "medicine": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="160" height="120">
  <rect width="160" height="120" fill="#f4f4f4"/>
  <rect x="60" y="30" width="40" height="72" rx="6" fill="#0f62fe"/>
  <rect x="66" y="18" width="28" height="14" rx="2" fill="#002d9c"/>
  <rect x="64" y="50" width="32" height="30" rx="2" fill="#ffffff"/>
  <path d="M80 56 v18 M71 65 h18" stroke="#da1e28" stroke-width="5"/>
  <text x="80" y="110" font-family="IBM Plex Sans, Arial, sans-serif" font-size="8" text-anchor="middle" fill="#525252">STOCK MEDICINE</text>
</svg>""",
    "supplement": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="160" height="120">
  <rect width="160" height="120" fill="#f4f4f4"/>
  <path d="M46 40 h68 l-6 60 h-56 z" fill="#009d9a"/>
  <ellipse cx="80" cy="40" rx="34" ry="8" fill="#005d5d"/>
  <rect x="56" y="56" width="48" height="24" rx="2" fill="#ffffff"/>
  <text x="80" y="66" font-family="IBM Plex Sans, Arial, sans-serif" font-size="8" font-weight="700" text-anchor="middle" fill="#005d5d">MINERAL</text>
  <text x="80" y="75" font-family="IBM Plex Sans, Arial, sans-serif" font-size="6.5" text-anchor="middle" fill="#525252">SUPPLEMENT</text>
</svg>""",
    "equipment": """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="160" height="120">
  <rect width="160" height="120" fill="#f4f4f4"/>
  <path d="M50 40 h60 l-8 50 h-44 z" fill="#da1e28"/>
  <ellipse cx="80" cy="40" rx="30" ry="7" fill="#a2191f"/>
  <rect x="76" y="20" width="8" height="22" fill="#525252"/>
  <path d="M40 92 h80 l-4 10 h-72 z" fill="#8d8d8d"/>
  <text x="80" y="112" font-family="IBM Plex Sans, Arial, sans-serif" font-size="8" text-anchor="middle" fill="#525252">FEEDERS · DRINKERS</text>
</svg>""",
}

for name, svg in ICONS.items():
    (OUT / f"{name}.svg").write_text(svg, encoding="utf-8")
print("written", ", ".join(ICONS))
