#!/bin/sh
# Legt die gebaute Datei dist/AlpiNav.html als index.html in den Zweig gh-pages und schiebt ihn zu GitHub.
# GitHub Pages liefert diesen Zweig als https://<name>.github.io/AlpiNav/ aus.
#
# Aufruf im Projektordner:  sh tools/publish_pages.sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/dist/AlpiNav.html"
if [ ! -f "$SRC" ]; then
  echo "dist/AlpiNav.html fehlt: zuerst python3 -I tools/build_html.py . laufen lassen" >&2
  exit 1
fi

WORK=$(mktemp -d)
cleanup() { git -C "$ROOT" worktree remove --force "$WORK" >/dev/null 2>&1 || true; }
trap cleanup EXIT

if git -C "$ROOT" ls-remote --exit-code --heads origin gh-pages >/dev/null 2>&1; then
  git -C "$ROOT" fetch --quiet origin gh-pages
  git -C "$ROOT" worktree add --quiet --force -B gh-pages "$WORK" origin/gh-pages
else
  # erster Lauf: ein leerer Zweig ohne die Geschichte des Quelltexts
  git -C "$ROOT" worktree add --quiet --force --detach "$WORK"
  git -C "$WORK" checkout --quiet --orphan gh-pages
  git -C "$WORK" rm -r --quiet --force . >/dev/null 2>&1 || true
fi

cp "$SRC" "$WORK/index.html"
: > "$WORK/.nojekyll"
git -C "$WORK" add -A
if git -C "$WORK" diff --cached --quiet; then
  echo "Die Online-Fassung ist schon auf dem neusten Stand."
  exit 0
fi
git -C "$WORK" commit --quiet -m "Online-Fassung vom $(date +%Y-%m-%d)"
git -C "$WORK" push origin gh-pages
echo "Online-Fassung hochgeschoben. GitHub braucht ein bis zwei Minuten, bis sie sichtbar ist."
