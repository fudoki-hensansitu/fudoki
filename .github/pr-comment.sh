#!/usr/bin/env bash
set -euo pipefail

name=$1 file=$2 mode=${3:-create}
marker="<!-- fudoki:$name -->"
comments="repos/$GH_REPO/issues/$PR/comments"
id=$(gh api --paginate --slurp "$comments?per_page=100" | jq -r --arg marker "$marker" \
  '[.[][] | select(.user.login == "github-actions[bot]" and (.body | startswith($marker))) | .id][0] // empty')
[ -n "$id" ] || [ "$mode" != update-only ] || exit 0
{ echo "$marker"; cat "$file"; } | jq -Rs '{body: .}' > "$file.json"
if [ -n "$id" ]; then
  gh api -X PATCH "repos/$GH_REPO/issues/comments/$id" --input "$file.json" > /dev/null
else
  gh api -X POST "$comments" --input "$file.json" > /dev/null
fi
