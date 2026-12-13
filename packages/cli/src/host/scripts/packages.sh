# directory that keeps every downloaded package, or an empty string for none.
LC_ALL=C
export LC_ALL
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
DEBIAN_FRONTEND=noninteractive
export DEBIAN_FRONTEND
exec 2>/dev/null

test $# -gt 1 || exit 20
stage=$1
shift``
case $stage in '' | /*) ;; *) exit 20 ;; esac
plan=$(apt-get --simulate --no-install-recommends install "$@") || exit 21
if printf '%s\n' "$plan" | grep -Eq '^(Remv|Purg) '; then
  exit 23
fi
expected=$(printf '%s\n' "$@" | sort)
planned=$(printf '%s\n' "$plan" | sed -n 's/^Inst \([^ ]*\) (\([^ ]*\) .*/\1=\2/p' | sort)
test "$planned" = "$expected" || exit 22
if test -n "$stage"; then
  install -d -m 755 "$stage" || exit 25
  apt-get -y -q -o DPkg::Lock::Timeout=300 -o "Dir::Cache::archives=$stage" -o APT::Keep-Downloaded-Packages=true --no-install-recommends --no-remove install "$@" >/dev/null || exit 100
else
  apt-get -y -q -o DPkg::Lock::Timeout=300 --no-install-recommends --no-remove install "$@" >/dev/null || exit 100
fi
exit 0
