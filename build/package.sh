#!/usr/bin/env bash
# Packs a built tree into the archive that build/install/installation-wizard.sh installs. Run it after build/build.sh,
# from a git checkout:
#
#   bash build/package.sh [branch] [out-dir]
#
# Makes out-dir/vmstation-<branch>.tar.gz and its .sha256. In it, under vmstation/: the files git tracks, the three
# builds git leaves out (client/dist, wiki/dist and tools/web-map-editor/dist), VERSION (the commit) and BUILD (the
# branch, the commit, when it was built and the last commits, which the wizard shows as what's new). No node_modules:
# the server installs its packages itself (npm ci --omit=dev), for its own processor.
# .github/workflows/build.yml runs it for every push to main and featurefix.
set -euo pipefail
cd "$(dirname "$0")/.."

BRANCH="${1:-$(git branch --show-current)}"
OUT="${2:-build/out}"
[ -n "$BRANCH" ] || { echo "Not on a branch: say which one this is (bash build/package.sh <branch>)." >&2; exit 1; }
[[ "$BRANCH" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "'$BRANCH' isn't a branch name this can put in a file name." >&2; exit 1; }
for built in client/dist wiki/dist; do
  [ -d "$built" ] || { echo "There is no $built: run build/build.sh first." >&2; exit 1; }
done
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "The checkout has changes git hasn't committed; the archive would be built from them but say it is $(git rev-parse --short HEAD)." >&2
  exit 1
fi

COMMIT="$(git rev-parse HEAD)"
NAME="vmstation-$BRANCH"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/vmstation" "$OUT"

git archive --format=tar HEAD | tar -x -C "$STAGE/vmstation"
for built in client/dist wiki/dist tools/web-map-editor/dist; do
  [ -d "$built" ] || continue
  mkdir -p "$STAGE/vmstation/$(dirname "$built")"
  cp -a "$built" "$STAGE/vmstation/$built"
done
echo "$COMMIT" > "$STAGE/vmstation/VERSION"
{
  echo "branch=$BRANCH"
  echo "commit=$COMMIT"
  echo "built=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# The last commits, newest first"
  git log -n 50 --format='%h %s' | cut -c1-110
} > "$STAGE/vmstation/BUILD"

# The same bytes for the same tree: no owners, and the files in order
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git log -1 --format=%ct)" -C "$STAGE" -czf "$OUT/$NAME.tar.gz" vmstation
(cd "$OUT" && sha256sum "$NAME.tar.gz" > "$NAME.tar.gz.sha256")
echo "made $OUT/$NAME.tar.gz ($(du -h "$OUT/$NAME.tar.gz" | cut -f1)), $(git rev-parse --short HEAD) on $BRANCH"
