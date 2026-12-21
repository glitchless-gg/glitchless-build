#!/bin/bash
# Glitchless Build local preview updater. Also shipped for post-start cleanup.
# The packager fills these five fields in the two standalone Mac launchers.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
export LC_ALL=C
unset CDPATH
from_version=""
from_hash=""
to_version=""
to_hash=""
zip_hash=""

die() { printf '%s\n' "$1" >&2; exit 1; }
regular() { [[ -f "$1" && ! -L "$1" && -O "$1" ]]; }
directory() { [[ -d "$1" && ! -L "$1" && -O "$1" ]]; }
absent() { [[ ! -e "$1" && ! -L "$1" ]]; }
digest() { shasum -a 256 < "$1" | awk '{print $1}'; }
signature() { codesign -d --verbose=4 "$1" 2>&1 | awk -F= '$1=="CandidateCDHashFull sha256" {print $2;}' ; }
version() { plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist"; }
valid_version() { [[ "$1" =~ ^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$ ]]; }
valid_hash() { [[ "$1" =~ ^[a-f0-9]{64}$ ]]; }
older() {
  valid_version "$1" && valid_version "$2" || return 1
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a,x,"[.]"); split(b,y,"[.]")
    for (i=1;i<=3;i++) if (x[i]+0!=y[i]+0) exit !(x[i]+0<y[i]+0)
    exit 1
  }'
}
verify() {
  directory "$1" && directory "$1/Contents" && regular "$1/Contents/Info.plist" || return 1
  [[ "$(plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist")" == gg.glitchless.build ]] || return 1
  [[ "$(version "$1")" == "$2" && "$(signature "$1")" == "$3" ]] || return 1
  valid_version "$2" && valid_hash "$3" && codesign --verify --deep --strict "$1"
}
# lsof reports status 1 and no output when nothing is open. Fail closed on
# diagnostics or a running app, including a helper with files mapped in it.
idle() {
  local report result=0
  report=$(lsof -nP -t +D "$1" 2>&1) || result=$?
  [[ "$result" == 1 && -z "$report" ]]
}
quiet_file() {
  local report result=0
  report=$(lsof -nP -t "$1" 2>&1) || result=$?
  [[ "$result" == 1 && -z "$report" ]]
}

action=${1:---install}
if [[ "$#" == 0 && "${0##*/}" == "Roll Back Glitchless Build.command" ]]; then action=--rollback; fi
case "$action" in --install|--rollback|--maintain) ;; *) die "Unknown update action." ;; esac
app="Glitchless Build.app"
apps="$HOME/Applications"
target="$apps/$app"
updates="$apps/.glitchless-build-updates"
if [[ "$action" == --maintain ]] && absent "$updates"; then exit 0; fi
[[ "$HOME" == /* ]] && directory "$apps" && directory "$updates" || die "Expected a private local update directory."
[[ "$(stat -f %d "$apps")" == "$(stat -f %d "$updates")" ]] || die "The updater needs a single local volume."
[[ "$(stat -f %Lp "$updates")" == 700 ]] || die "The update directory must be private."
cd "$apps"
shopt -s nullglob dotglob
# An advisory lock dies with its last descriptor, even after a hard kill.
absent "$updates/install.lock" || die "A legacy update may be running. Leave the current app in place."
guard="$updates/.preview.lock"
absent "$guard" || regular "$guard" || die "Unexpected update lock."
exec 9>>"$guard"
lockf -st 0 9 || die "An update is in progress. Try again once it finishes."

# Only remove directories this updater owns. Never descend into a backup
# to delete unknown siblings, follow a link, or infer ownership from age.
slot() {
  directory "$1" && [[ "${1##*/}" =~ ^previous\.[A-Za-z0-9]{8}$ ]]
}
owned_stage() {
  local dir=$1
  directory "$dir" && [[ "${dir##*/}" =~ ^stage\.[A-Za-z0-9]{8}$ ]] &&
    regular "$dir/.build-owner" && [[ "$(cat "$dir/.build-owner")" == "Glitchless Build staging 1" ]]
}
discard_stage() {
  local dir=$1 f
  owned_stage "$dir" || return 0
  for f in "$dir"/*; do
    case "${f##*/}" in
      .build-owner) ;;
      incoming|rejected) directory "$f" || return 0 ;;
      *) return 0 ;;
    esac
  done
  idle "$dir" || return 0
  rm -rf -- "$dir"
}
# A receipt points from the newly installed app to its verified predecessor.
# It is data only and is never evaluated as a shell script.
read_pair() {
  local file="$1/restore-for" extra
  regular "$file" && [[ "$(stat -f %z "$file")" -le 260 ]] || return 1
  IFS=' ' read -r pair_installed pair_old_version pair_old_hash pair_zip extra < "$file" || return 1
  [[ -z "$extra" ]] && valid_hash "$pair_installed" &&
    valid_version "$pair_old_version" && valid_hash "$pair_old_hash" &&
    { [[ "$pair_zip" == "-" ]] || valid_hash "$pair_zip"; }
}
discard_old() {
  local dir=$1 keep=$2 current=$3 f item="$1/$app" v hash
  [[ "$dir" != "$keep" ]] && slot "$dir" || return 0
  for f in "$dir"/*; do
    [[ "$f" == "$item" || "$f" == "$dir/restore-for" ]] || return 0
  done
  if absent "$item"; then
    if read_pair "$dir" && idle "$dir"; then
      rm -- "$dir/restore-for"
      rmdir "$dir"
    fi
    return 0
  fi
  directory "$item" || return 0
  v=$(version "$item") || return 0
  older "$v" "$current" || return 0
  hash=$(signature "$item") || return 0
  if ! absent "$dir/restore-for"; then
    read_pair "$dir" && [[ "$hash" == "$pair_old_hash" && "$v" == "$pair_old_version" ]] || return 0
  fi
  verify "$item" "$v" "$hash" && idle "$dir" || return 0
  rm -rf -- "$item"
  if regular "$dir/restore-for"; then rm -- "$dir/restore-for"; fi
  rmdir "$dir"
  echo "Removed obsolete backup $v."
}
discard_zip() {
  local file=$1 current=$2 name v prefix hash
  name=${file##*/}
  regular "$file" && [[ "$name" =~ ^build-([0-9]+\.[0-9]+\.[0-9]+)-([a-f0-9]{12})\.zip$ ]] || return 0
  v=${BASH_REMATCH[1]}
  prefix=${BASH_REMATCH[2]}
  # A newer or same-version pending installer must remain available.
  older "$v" "$current" || [[ "$v" == "$current" && -n "$zip_hash" && "$prefix" == "${zip_hash:0:12}" ]] || return 0
  quiet_file "$file" || return 0
  hash=$(digest "$file") || return 0
  [[ "${hash:0:12}" == "$prefix" && ( "$v" != "$current" || "$hash" == "$zip_hash" ) ]] || return 0
  unzip -Z1 "$file" | awk '/^Glitchless Build[.]app\/Contents\/Info[.]plist$/ {found=1} !/^Glitchless Build[.]app\// {bad=1} END {exit (!found || bad)}' || return 0
  rm -- "$file"
  echo "Removed verified installer $v."
}
maintain() {
  local current=$1 hash=$2 match="" dir file
  verify "$target" "$current" "$hash" || return 1
  for dir in "$updates"/stage.*; do discard_stage "$dir"; done
  for dir in "$updates"/previous.*; do
    slot "$dir" && read_pair "$dir" && [[ "$pair_installed" == "$hash" ]] || continue
    verify "$dir/$app" "$pair_old_version" "$pair_old_hash" || continue
    [[ -z "$match" ]] || return 0
    match=$dir
    if [[ "$pair_zip" != "-" ]]; then zip_hash=$pair_zip; fi
  done
  [[ -n "$match" ]] || return 0
  for dir in "$updates"/previous.*; do discard_old "$dir" "$match" "$current"; done
  for file in "$updates"/build-*.zip; do discard_zip "$file" "$current"; done
}
if [[ "$action" == --maintain ]]; then
  # Successful app startup can retry cleanup, but can never replace the app.
  directory "$target" || exit 0
  leftovers=("$updates"/stage.* "$updates"/previous.* "$updates"/build-*.zip)
  if [[ ${#leftovers[@]} -eq 1 && "${leftovers[0]}" == "$updates"/previous.* ]]; then exit 0; fi
  maintain "$(version "$target")" "$(signature "$target")"
  exit 0
fi

valid_version "$from_version" && valid_version "$to_version" &&
  valid_hash "$from_hash" && valid_hash "$to_hash" && valid_hash "$zip_hash" &&
  older "$from_version" "$to_version" || die "Use the generated preview installer for this version."
archive="$updates/build-$to_version-${zip_hash:0:12}.zip"
old_v=$from_version
old_sig=$from_hash
new_v=$to_version
new_sig=$to_hash
if [[ "$action" == --rollback ]]; then
  old_v=$to_version
  old_sig=$to_hash
  new_v=$from_version
  new_sig=$from_hash
fi

launch() {
  exec 9>&-
  if [[ "${GLITCHLESS_INSTALL_ONLY:-0}" != 1 ]]; then open "$target"; fi
}
# Restore the app if the machine went down between the two same-volume
# renames. During an offline switch both halves may be in previous.*.
# Restore the launcher's starting version and leave its counterpart available.
# Two copies of the same version are ambiguous. Never overwrite a target.
if absent "$target"; then
  recover=""
  counterpart=""
  for dir in "$updates"/previous.*; do
    slot "$dir" && read_pair "$dir" || continue
    if [[ "$pair_old_hash" == "$old_sig" && "$pair_installed" == "$new_sig" && "$pair_old_version" == "$old_v" ]]; then
      verify "$dir/$app" "$old_v" "$old_sig" || continue
      [[ -z "$recover" ]] || die "Duplicate recovery candidates. The saved copies are untouched."
      recover=$dir
    elif [[ "$pair_old_hash" == "$new_sig" && "$pair_installed" == "$old_sig" && "$pair_old_version" == "$new_v" ]]; then
      verify "$dir/$app" "$new_v" "$new_sig" || continue
      [[ -z "$counterpart" ]] || die "Duplicate recovery candidates. The saved copies are untouched."
      counterpart=$dir
    fi
  done
  if [[ -z "$recover" ]]; then recover=$counterpart; fi
  [[ -n "$recover" ]] && idle "$recover" && absent "$target" || die "No unambiguous idle backup available."
  mv -n "$recover/$app" "$target"
  read_pair "$recover" && verify "$target" "$pair_old_version" "$pair_old_hash" || die "Recovery needs review."
  rm -- "$recover/restore-for"
  rmdir "$recover" || true
  for dir in "$updates"/stage.*; do discard_stage "$dir"; done
  echo "Restored the working version after an interrupted update. Run the launcher again to switch."
  exit 0
fi
if verify "$target" "$new_v" "$new_sig"; then
  maintain "$new_v" "$new_sig"
  echo "Glitchless Build $new_v is installed."
  launch
  exit 0
fi
verify "$target" "$old_v" "$old_sig" || die "This installer does not match the installed app. Nothing changed."
idle "$target" || die "Save your work and quit Glitchless Build before running this update."
for dir in "$updates"/stage.*; do discard_stage "$dir"; done
stage=""
backup=""
source_slot=""
success=0
finish() {
  local status=$?
  trap - EXIT INT TERM HUP
  set +e
  if [[ "$success" == 0 && -n "$backup" ]] && slot "$backup"; then
    if absent "$target" && verify "$backup/$app" "$old_v" "$old_sig"; then
      mv -n "$backup/$app" "$target"
      printf 'Restored Glitchless Build %s.\n' "$old_v" >&2
    fi
    if absent "$backup/$app"; then
      if regular "$backup/restore-for"; then rm -- "$backup/restore-for"; fi
      rmdir "$backup"
    fi
  fi
  if [[ -n "$stage" ]]; then discard_stage "$stage"; fi
  exit "$status"
}
trap finish EXIT
trap 'exit 1' INT TERM HUP
stage=$(mktemp -d "$updates/stage.XXXXXXXX")
printf '%s\n' 'Glitchless Build staging 1' > "$stage/.build-owner"
# Re-use the last verified app when switching back. No second ZIP required.
for dir in "$updates"/previous.*; do
  slot "$dir" && read_pair "$dir" && [[ "$pair_installed" == "$old_sig" && "$pair_old_hash" == "$new_sig" ]] || continue
  verify "$dir/$app" "$new_v" "$new_sig" || continue
  [[ -z "$source_slot" ]] || die "Multiple restore points matched. No changes made."
  source_slot=$dir
done
if [[ -n "$source_slot" ]]; then
  candidate="$source_slot/$app"
  idle "$source_slot" || die "The restore point is in use."
else
  [[ "$action" == --install ]] && regular "$archive" || die "Missing installer or verified backup. The current version is unchanged."
  [[ "$(digest "$archive")" == "$zip_hash" ]] || die "The installer checksum failed. The current version is unchanged."
  mkdir "$stage/incoming"
  ditto -x -k "$archive" "$stage/incoming"
  candidate="$stage/incoming/$app"
fi
verify "$candidate" "$new_v" "$new_sig" || die "The candidate failed verification."
verify "$target" "$old_v" "$old_sig" && idle "$target" || die "The current app changed or reopened. It is still installed."
backup=$(mktemp -d "$updates/previous.XXXXXXXX")
printf '%s %s %s %s\n' "$new_sig" "$old_v" "$old_sig" "$zip_hash" > "$backup/restore-for"
mv -n "$target" "$backup/$app"
absent "$target" && directory "$backup/$app" || die "Could not preserve the previous app."
mv -n "$candidate" "$target"
absent "$candidate" || die "Destination changed. The previous version is in $backup."
if ! verify "$target" "$new_v" "$new_sig"; then
  if directory "$target" && idle "$target"; then
    if [[ -n "$source_slot" ]]; then
      mv -n "$target" "$candidate"
    else
      mv -n "$target" "$stage/rejected"
    fi
  fi
  die "Verification failed after installation. Check the previous version."
fi
success=1
echo "Installed Glitchless Build $new_v. Rollback version $old_v."
discard_stage "$stage"
stage=""
maintain "$new_v" "$new_sig"
launch
