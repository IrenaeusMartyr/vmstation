# Guide to contributing to the wiki

This wiki lives in the game's git repository, so you edit it with a pull request, not a browser. No community editing.

* Pages from the 2019 /tg/station wiki are in `wiki/tg2019/pages`. Leave those alone.
* Our pages are markdown files in `wiki/pages/`. If a file has the same name as a 2019 page, it gets added to that page in a blue "/vm/station" box. Put `<!-- mode: prepend -->` at the top to put it above the old page, or `<!-- mode: replace -->` to replace it.
* Links: `[[Page name]]` or `[[Page name|link text]]`. Categories: `[[Category:Guides]]`.
* Sprites: `{{icon|icons/obj/storage|toolbox_blue}}`.
* Boxes: `{{note|...}}`, `{{warning|...}}`.
* Data tables straight from the game: `{{generated|reactions|medicine}}`, `{{generated|supplypacks}}`, `{{generated|research}}`.
* Build it with `wiki/build.sh`. The server serves `wiki/dist` at /wiki.

Write it like the old wiki: casual, helpful, a bit funny. Typos are tradition.

[[Category:Meta]]
