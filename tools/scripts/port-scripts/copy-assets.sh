#!/usr/bin/env bash
# copy-assets.sh - copies the stuff that doesnt need converting (sounds, strings, title screens)
# from the original repo. sounds are .ogg which every browser worth using can play.
# usage: copy-assets.sh <original_repo_root>
set -euo pipefail
SRC="${1:?give me the original repo path pls}"
HERE="$(cd "$(dirname "$0")/../../.." && pwd)"
mkdir -p "$HERE/client/public/assets" "$HERE/server/data"
rsync -a --delete "$SRC/sound/" "$HERE/client/public/assets/sound/"
rsync -a --delete "$SRC/strings/" "$HERE/server/data/strings/"
rsync -a --delete "$SRC/config/title_screens/" "$HERE/client/public/assets/title_screens/"
rsync -a "$SRC/config/" "$HERE/server/data/original-config/"
rsync -a "$SRC/html/changelogs/" "$HERE/server/data/changelogs/" 2>/dev/null || true
cp "$SRC/html/changelog.html" "$HERE/server/data/changelog-original.html" 2>/dev/null || true
# pictures the windows show: stamps on paper, the ChemMaster's pills, the pAI's grid and the changelog's icons
rsync -a "$SRC/icons/stamp_icons/" "$HERE/client/public/assets/stamp_icons/"
rsync -a "$SRC/icons/UI_Icons/Pills/" "$HERE/client/public/assets/pill_icons/"
rsync -a --exclude="mapbase1024.png" --exclude="dna_*.png" --exclude="*_button.png" --include="*.png" --exclude="*" "$SRC/html/" "$HERE/client/public/assets/html/"
echo "assets copied. sound: $(du -sh "$HERE/client/public/assets/sound" | cut -f1)"
# goon stuff is CC BY-NC-SA, keep their license next to it
mkdir -p "$HERE/client/public/assets/goon"
cp "$SRC/goon/LICENSE.md" "$HERE/client/public/assets/goon/LICENSE.md"
rsync -a "$SRC/goon/sound/" "$HERE/client/public/assets/goon/sound/" 2>/dev/null || true
cp "$SRC/tgui/LICENSE.md" "$HERE/docs/tgui-LICENSE.md" 2>/dev/null || true
# the per-map json (which shuttles each station uses)
cp "$SRC"/_maps/*.json "$HERE/server/data/maps/"
