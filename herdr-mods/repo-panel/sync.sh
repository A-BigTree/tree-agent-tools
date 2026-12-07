#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_name="repo-panel"
layout_name="Repo-Panel"
source="$here/mods/$mod_name"
target="$app_home/mods/$mod_name"

mkdir -p "$app_home/mods"
rm -rf "$target"
mkdir -p "$target"
cp -R "$source"/. "$target"/

herdr-app check "$target"

mkdir -p "$app_home/layouts"
current="$(node -e 'try { process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).layout ?? "main") } catch { process.stdout.write("main") }' "$app_home/shared.json")"
source_layout="$app_home/layouts/$current.json"
if [[ ! -f "$source_layout" ]] || ! grep -q '"panel-body"' "$source_layout"; then
  echo "Layout '$current' has no side panel; building on main instead"
  current="main"
  source_layout="$app_home/layouts/main.json"
fi
node "$here/tools/build-layout.mjs" "$source_layout" "$app_home/layouts/$layout_name.json"

echo "Installed $mod_name in $target"
echo "Installed layout '$layout_name' (built from '$current'; settings card: $layout_name)"
echo
echo "Switch in Herdr: Settings > Look > Layout > $layout_name"
echo "Or run: herdr-app do layout.switch '{\"name\":\"$layout_name\"}'"

if [[ "${1:-}" == "--use" ]]; then
  herdr-app do layout.switch "{\"name\":\"$layout_name\"}"
  echo "Switched to layout '$layout_name'"
fi
