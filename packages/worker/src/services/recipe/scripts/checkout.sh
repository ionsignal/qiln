#!/bin/bash
# Materializes one pinned Git repository inside the capsule application volume.
#
# Usage: checkout.sh <application-root> <repository> <commit> <destination>
#
# The Worker embeds and stages this helper, then runs it once per recipe source
# as the unprivileged runtime account. The primary source targets '.', and every
# later source targets a new directory below it. Nothing is replaced, removed,
# or repaired.
#
# Exit codes:
#   64  invalid invocation or runtime identity
#   65  unsafe application volume
#   66  unsafe, occupied, or reserved destination
#   67  repository fetch or checkout failed
#   68  checked-out commit does not match the pin
set -euo pipefail

# Provider exec records no output, so keep a log on the rebuildable rootfs.
exec >> "${HOME:?}/qiln-recipe-checkout.log" 2>&1

fail() {
  printf 'Recipe checkout failed: %s\n' "$2" >&2
  exit "$1"
}

[[ $# -eq 4 ]] || fail 64 'Expected <application-root> <repository> <commit> <destination>.'
[[ "$(id -u):$(id -g)" == '1000:1000' ]] || fail 64 'Expected runtime identity 1000:1000.'

readonly root=$1 repository=$2 commit=$3 destination=$4

[[ "${repository}" == https://* ]] || fail 64 'Repository must use HTTPS.'
[[ "${commit}" =~ ^[a-f0-9]{40}$ ]] || fail 64 'Commit must be a full lowercase SHA-1 hash.'

[[ -d "${root}" && ! -L "${root}" && -w "${root}" ]] ||
  fail 65 'Application volume must be a writable, non-symlink directory.'
[[ "$(realpath -e -- "${root}")" == "${root}" ]] || fail 65 'Application volume path must be canonical.'
mountpoint --quiet -- "${root}" || fail 65 'Application volume is not mounted.'

target="${root}"
if [[ "${destination}" == '.' ]]; then
  first_entry="$(find "${root}" -mindepth 1 -maxdepth 1 -print -quit)"
  [[ -z "${first_entry}" ]] || fail 66 'Application volume must be empty.'
else
  created=false
  IFS=/ read -r -a segments <<< "${destination}"
  for segment in "${segments[@]}"; do
    case "${segment}" in
      '' | . | .. | .git | .venv | .qiln) fail 66 'Destination contains an unsafe or reserved segment.' ;;
    esac
    target+="/${segment}"
    if [[ ! -e "${target}" && ! -L "${target}" ]]; then
      mkdir -m 0755 -- "${target}" || fail 66 'Destination directory could not be created.'
      created=true
      continue
    fi
    [[ -d "${target}" && ! -L "${target}" ]] || fail 66 'Destination parent is not an ordinary directory.'
    ! mountpoint --quiet -- "${target}" || fail 66 'Destination crosses a nested mount.'
    created=false
  done
  [[ "${created}" == true ]] || fail 66 'Destination already exists.'
fi

export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_TERMINAL_PROMPT=0
export GIT_ALLOW_PROTOCOL=https

repo() {
  git -C "${target}" "$@"
}

repo init --quiet --template= --initial-branch=main || fail 67 'Repository could not be initialized.'
repo remote add origin "${repository}" || fail 67 'Repository remote could not be configured.'
repo fetch --quiet --depth 1 --no-tags --no-recurse-submodules origin "${commit}" ||
  fail 67 'Pinned commit could not be fetched.'
repo checkout --quiet --detach FETCH_HEAD || fail 67 'Pinned commit could not be checked out.'

head="$(repo rev-parse --verify HEAD)" || fail 68 'Checked-out commit could not be read.'
[[ "${head}" == "${commit}" ]] || fail 68 'Checked-out commit does not match the recipe.'

if [[ "${destination}" == '.' ]]; then
  for reserved in .venv .qiln; do
    [[ ! -e "${root}/${reserved}" && ! -L "${root}/${reserved}" ]] ||
      fail 66 "Repository contains the reserved path '${reserved}'."
  done
fi
