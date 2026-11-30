# Guide to spriting

The sprites are the 2019 /tg/station .dmi files, converted to PNG sprite sheets with a json index next to each one (`client/public/assets/icons/`). The converter is `tools/scripts/port-scripts/dmi2sheet.py`.

* Each sheet is a grid of 32x32 frames. The json says where each state starts, how many directions it has (1, 4 or 8, in BYOND order: south, north, east, west, then diagonals) and how many frames.
* To add or change a sprite: edit the .dmi in the original repo with your favourite tool and re-run the converter, or edit the png and json directly if you know what you're doing.
* Sprites are CC BY-SA 3.0. Credit the artists and keep the license. See `docs/LICENSES.md`.

[[Category:Guides]]
