#!/usr/bin/env bash
#
# delete-branches.sh
# Delete all local and remote branches EXCEPT the protected ones.
#
# Usage:
#   bash scripts/delete-branches.sh [remote]     # default remote: origin
#
# Flow:
#   1. git fetch --prune <remote>   -> keep the remote branch list accurate
#   2. show the branches that would be deleted
#   3. ask for confirmation, then delete:
#        local  -> git branch -D
#        remote -> git push <remote> --delete
#
# Note:
#   - The currently checked-out branch is always kept
#     (git cannot delete the branch you are on).

set -euo pipefail

# Branches that are never deleted. Add more as needed, e.g. "main".
PROTECTED_BRANCHES=("dev" "master")
REMOTE="${1:-origin}"

# ------------------------------------------------------------------ guards --

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Error: not inside a git repository." >&2
  exit 1
fi

if ! git remote | grep -qx "$REMOTE"; then
  echo "Error: remote '$REMOTE' does not exist." >&2
  echo "Usage: bash $0 [remote]   (default: origin)" >&2
  exit 1
fi

is_protected() {
  local p
  for p in "${PROTECTED_BRANCHES[@]}"; do
    [[ "$1" == "$p" ]] && return 0
  done
  return 1
}

CURRENT_BRANCH="$(git branch --show-current)"

# --------------------------------------------------------- collect branches --

echo "Fetching '$REMOTE' (git fetch --prune) ..."
if ! git fetch --prune "$REMOTE"; then
  echo "Warning: fetch failed, the remote branch list may be out of date." >&2
fi
echo

local_branches=()
while IFS= read -r ref; do
  branch="${ref#refs/heads/}"
  if is_protected "$branch"; then continue; fi
  if [[ "$branch" == "$CURRENT_BRANCH" ]]; then continue; fi
  local_branches+=("$branch")
done < <(git for-each-ref --format='%(refname)' refs/heads/)

# Note: use %(refname) and strip the prefix ourselves, because
# %(refname:short) prints "origin" for refs/remotes/origin/HEAD,
# which would be mistaken for a branch named "origin".
remote_branches=()
while IFS= read -r ref; do
  branch="${ref#refs/remotes/$REMOTE/}"
  if [[ -z "$branch" || "$branch" == "HEAD" ]]; then continue; fi
  if is_protected "$branch"; then continue; fi
  remote_branches+=("$branch")
done < <(git for-each-ref --format='%(refname)' "refs/remotes/$REMOTE/")

# -------------------------------------------------------- show & confirm ----

print_list() {
  # $1 = title, remaining args = items
  local title="$1"
  shift
  echo "  $title"
  if (( $# > 0 )); then
    printf '    %s\n' "$@"
  else
    echo "    (none)"
  fi
}

echo "The following branches will be deleted:"
echo
print_list "Local branches:" ${local_branches[@]+"${local_branches[@]}"}
echo
print_list "Remote branches on '$REMOTE':" ${remote_branches[@]+"${remote_branches[@]}"}
echo

if (( ${#local_branches[@]} == 0 && ${#remote_branches[@]} == 0 )); then
  echo "Nothing to delete."
  exit 0
fi

if [[ -n "$CURRENT_BRANCH" ]] && ! is_protected "$CURRENT_BRANCH"; then
  echo "Note: the current branch '$CURRENT_BRANCH' is kept (cannot delete the branch you are on)."
  echo
fi

read -r -p "Delete these branches? [y/N] " answer
case "$answer" in
  [yY] | [yY][eE][sS]) ;;
  *)
    echo "Aborted, nothing was deleted."
    exit 0
    ;;
esac

# ----------------------------------------------------------------- delete ----

echo
failed=()
if (( ${#local_branches[@]} > 0 )); then
  echo "Deleting local branches ..."
  git branch -D "${local_branches[@]}"
fi

if (( ${#remote_branches[@]} > 0 )); then
  echo "Deleting remote branches on '$REMOTE' ..."
  # Push one branch at a time so a single failure (e.g. a branch
  # protected on the server) does not abort the remaining deletions.
  for branch in "${remote_branches[@]}"; do
    if ! git push "$REMOTE" --delete "$branch"; then
      failed+=("$branch")
    fi
  done
fi

if (( ${#failed[@]} > 0 )); then
  echo
  echo "Warning: failed to delete some remote branches: ${failed[*]}" >&2
  exit 1
fi

echo
echo "Done."
