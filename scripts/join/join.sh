#!/usr/bin/env bash
# Joins repositories of Agent Kit, with their whole history, into one. Nothing is changed in the old ones.
#   scripts/join/join.sh <new folder> <folder with the old clones> <product>...
# The first run makes the folder from agent-kit. Later runs add a product to a folder that exists.
# Needs git-filter-repo: pip install git-filter-repo
set -euo pipefail
home=$1 old=$(cd "$2" && pwd); shift 2
work=$(mktemp -d); trap 'rm -rf "${work:?}"' EXIT

# Takes one repository from its newest main, puts it into its folder, and gives its tags and its "#12" their old name.
part() {
  local repository=$1 name=$2 folder=$3
  git clone --quiet --no-hardlinks --single-branch --branch main "$old/$repository" "$work/$name"
  # The film of the docs was kept three times, 75 MB. `scripts/film.ts` of the docs fetches it from the old repository.
  if [ "$name" = docs ]; then git -C "$work/$name" filter-repo --force --quiet --prune-empty never --path public/film.mp4 --invert-paths; fi
  git -C "$work/$name" filter-repo --force --quiet --tag-rename "":"$name-" \
    ${folder:+--to-subdirectory-filter "$folder"} \
    --message-callback "return re.sub(rb'(?<![\w/&-])#(\d+)\b', rb'$repository#\1', message)"
}
where() {
  case $1 in
    template) echo "agent-kit-new-template products/template" ;;
    demo) echo "agent-kit-demo-app apps/demo" ;;
    docs) echo "agent-kit-docs apps/docs" ;;
    *) echo "agent-$1-sdk products/$1" ;;
  esac
}
if [ ! -e "$home/.git" ] || ! git -C "$home" rev-parse --quiet --verify HEAD >/dev/null; then
  part agent-kit agent-kit ""
  mkdir -p "$home"
  git -C "$home" rev-parse --git-dir >/dev/null 2>&1 || git init --quiet --initial-branch main "$home"
  git -C "$home" pull --quiet --tags "$work/agent-kit" main
fi
for name in "$@"; do
  read -r repository folder <<<"$(where "$name")"
  if [ -e "$home/$folder" ]; then echo "$folder is there already"; exit 1; fi
  commit=$(git -C "$old/$repository" rev-parse --short main)
  part "$repository" "$name" "$folder"
  git -C "$home" fetch --quiet --tags "$work/$name" main
  git -C "$home" merge --quiet --allow-unrelated-histories --no-ff -m "feat($name): move in from $repository at $commit" FETCH_HEAD
  echo "$name is in $folder, from $commit"
done
