# icons/vm/powersuit: the powersuit control unit. hand-drawn in the RD hardsuit palette (the suit it deploys):
# purple top plates, tan armoured casing, a cyan power core and a big red deploy button
import json, sys
from PIL import Image
A = "/home/matt/Desktop/vmstation/client/public/assets/icons/"
PAL = {"k": (34, 30, 40), "d": (72, 68, 84), "p": (104, 56, 146), "P": (150, 96, 192), "t": (190, 174, 122),
       "T": (226, 214, 166), "b": (140, 124, 84), "c": (52, 190, 226), "C": (176, 242, 255), "r": (204, 36, 36), "R": (255, 112, 112), "s": (54, 50, 62)}
def sym(left):  # mirror a left half into a full row
    return [l + l[::-1] for l in left]
def draw(rows, ox, oy, img=None):
    img = img or Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in PAL: img.putpixel((ox + x, oy + y), (*PAL[ch], 255))
    return img
ITEM = sym([
    "..kkk...",
    ".kPPpk..",
    ".kPppkkk",
    ".kkkkddd",
    ".kTTTTTT",
    ".kTtttkk",
    ".kTttkcC",
    ".kTttkcC",
    ".kTttkcc",
    ".kTttkcc",
    ".kTtttkk",
    ".kTttttr",
    ".kTtttbR",
    ".kbbbbbb",
    ".kddkddd",
    "..kk.kkk",
])
BACK_N = sym([
    "..kk..",
    ".kPpkk",
    ".kkddd",
    ".kTTTT",
    ".kTtkc",
    ".kTtkC",
    ".kTtkc",
    ".kTttr",
    ".kbbbb",
    "..kkkk",
])
SIDE = ["kkk..", "kPPk.", "kddk.", "kTTk.", "kTtk.", "kTck.", "kTCk.", "kTtk.", "kbbk.", "kkkk."]
def worn_south():
    img = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    # purple plate tips over the shoulders, straps down the chest
    for x, y, c in [(11, 10, "k"), (12, 10, "P"), (13, 10, "k"), (18, 10, "k"), (19, 10, "P"), (20, 10, "k")]:
        img.putpixel((x, y), (*PAL[c], 255))
    for y in range(11, 19):
        for x in (12, 19):
            img.putpixel((x, y), (*PAL["s"], 255))
    img.putpixel((12, 15), (*PAL["c"], 255))
    img.putpixel((19, 15), (*PAL["c"], 255))
    return img
def worn_side(ox, flip):
    rows = [r[::-1] for r in SIDE] if flip else SIDE
    img = draw(rows, ox, 11)
    # the strap over the shoulder
    sx = ox + 5 if not flip else ox - 3
    for x in range(sx, sx + 3):
        img.putpixel((x, 12), (*PAL["s"], 255))
    return img
def recolor_inhand(sheet, state):
    d = json.load(open(A + sheet + ".json")); im = Image.open(A + sheet + ".png").convert("RGBA")
    st = d["states"][state]; C = d["columns"]
    out = []
    for i in range(4):
        o = st["offset"] + i
        t = im.crop(((o % C) * 32, (o // C) * 32, (o % C) * 32 + 32, (o // C) * 32 + 32))
        px = t.load()
        for y in range(32):
            for x in range(32):
                r, g, b, a = px[x, y]
                if not a: continue
                l = (r + g + b) / 765
                px[x, y] = (*(PAL["k"] if l < 0.25 else PAL["b"] if l < 0.45 else PAL["t"] if l < 0.7 else PAL["T"]), a)
        out.append(t)
    return out
tiles, states = [], {}
def add(name, imgs):
    states[name] = {"offset": len(tiles), "dirs": len(imgs), "frames": 1}
    tiles.extend(imgs)
add("powersuit", [draw(ITEM, 8, 8)])
add("powersuit_worn", [worn_south(), draw(BACK_N, 10, 11), worn_side(8, False), worn_side(19, True)])
def save(name, tl, st):
    C = 8
    sheet = Image.new("RGBA", (C * 32, ((len(tl) + C - 1) // C) * 32), (0, 0, 0, 0))
    for i, t in enumerate(tl): sheet.paste(t, ((i % C) * 32, (i // C) * 32))
    sheet.save(A + "vm/" + name + ".png")
    json.dump({"width": 32, "height": 32, "columns": C, "states": st}, open(A + "vm/" + name + ".json", "w"))
save("powersuit", tiles, states)
# inhands live in their own left/right sheets under the same state name, like the original inhand dmis
for side in ("lefthand", "righthand"):
    save("powersuit_" + side, recolor_inhand("mob/inhands/equipment/backpack_" + side, "backpack"), {"powersuit": {"offset": 0, "dirs": 4, "frames": 1}})
prev = Image.new("RGBA", (5 * 100, 100), (60, 60, 60, 255))
for i, t in enumerate(tiles[:5]):
    s = t.resize((96, 96), Image.NEAREST); prev.paste(s, (i * 100, 2), s)
prev.save(sys.argv[1])
