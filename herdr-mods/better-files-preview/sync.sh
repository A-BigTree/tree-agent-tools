#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_name="better-files-preview"
source="$here/mods/$mod_name"
target="$app_home/mods/$mod_name"
cache="$app_home/cache/better-files-preview"

active_layout() {
  node -e 'try { process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).layout ?? "main") } catch { process.stdout.write("main") }' "$app_home/shared.json"
}

if [[ "${1:-}" == "--uninstall" ]]; then
  current="$(active_layout)"
  rm -rf "$target"
  for backup in "$cache"/layout-*.json; do
    [[ -f "$backup" ]] || continue
    name="$(basename "$backup" .json)"
    name="${name#layout-}"
    cp "$backup" "$app_home/layouts/$name.json"
    echo "Restored layout '$name'"
  done
  for generated in "$app_home/layouts/"*" + Better Files Preview.json"; do
    [[ -f "$generated" ]] || continue
    name="$(basename "$generated" .json)"
    rm "$generated"
    if [[ "$current" == "$name" ]]; then
      herdr-app do layout.switch '{"name":"main"}' >/dev/null
      current="main"
    fi
    echo "Removed layout '$name'"
  done
  rm -rf "$cache"
  echo "Uninstalled $mod_name"
  exit 0
fi

mkdir -p "$app_home/mods"
rm -rf "$target"
mkdir -p "$target"
cp -R "$source"/. "$target"/

herdr-app check "$target"

mkdir -p "$app_home/layouts" "$cache"
current="$(active_layout)"
source_layout="$app_home/layouts/$current.json"
if [[ ! -f "$source_layout" ]] || ! grep -q '"panel-body"' "$source_layout"; then
  echo "Layout '$current' has no side panel; using main instead"
  current="main"
  source_layout="$app_home/layouts/main.json"
fi

if grep -q "\"layout:$current\"" "$app_home/installed.json" 2>/dev/null; then
  name="$current + Better Files Preview"
  node "$here/tools/build-layout.mjs" "$source_layout" "$app_home/layouts/$name.json"
  echo "Built layout '$name': Herdr replaces '$current' at start, so the side panel change lives in a copy"
else
  backup="$cache/layout-$current.json"
  if [[ ! -f "$backup" ]]; then
    cp "$source_layout" "$backup"
    echo "Saved the original '$current' layout; --uninstall restores it"
  fi
  node "$here/tools/build-layout.mjs" "$source_layout" "$source_layout.better-files-preview.tmp"
  mv "$source_layout.better-files-preview.tmp" "$source_layout"
  name="$current"
  echo "Updated the side panel of layout '$current'"
fi

echo "Installed $mod_name in $target"
echo
echo "The Files and Changes buttons now open the Better Files Preview."

if [[ "${1:-}" == "--use" && "$name" != "$(active_layout)" ]]; then
  herdr-app do layout.switch "{\"name\":\"$name\"}"
  echo "Switched to layout '$name'"
fi
