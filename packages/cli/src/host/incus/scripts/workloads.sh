# Stops every Incus workload before the daemon is released. The arguments are
# the stop budget in seconds, then the approved inventory in stop order as
# `timeout:project/name` words. The script re-enumerates every project and
# refuses before any effect unless the instances are exactly the approved ones,
# none is ephemeral, because stopping an ephemeral instance deletes it, and the
# timeouts of those not stopped fit the budget. It then sets boot.autostart=false
# on each instance with a single-key update, so a reopened daemon never resumes
# it, and stops each gracefully, never forced or stateful. These checks repeat
# the planning checks just before the effect and cannot exclude a concurrent
# administrator.
LC_ALL=C
export LC_ALL
PATH=/usr/sbin:/usr/bin:/sbin:/bin:/opt/incus/bin
export PATH
exec 2>/dev/null

test $# -ge 1 || exit 20
budget=$1
shift
case $budget in '' | *[!0-9]*) exit 20 ;; esac
for item in "$@"; do
  case $item in *:*/*) ;; *) exit 20 ;; esac
  instance=${item#*:}
  case ${item%%:*} in '' | *[!0-9]*) exit 20 ;; esac
  case ${instance%%/*} in '' | *[!A-Za-z0-9-]*) exit 20 ;; esac
  case ${instance#*/} in '' | *[!A-Za-z0-9-]*) exit 20 ;; esac
done
command -v incus >/dev/null || exit 21
conf=$(mktemp -d) || exit 21
trap 'rm -rf "$conf"' EXIT

# A fixed client environment, so no operator configuration or remote is used.
INCUS_DIR=/var/lib/incus
INCUS_CONF=$conf
export INCUS_DIR INCUS_CONF
unset INCUS_REMOTE INCUS_PROJECT INCUS_GLOBAL_CONF

# Only a running daemon service is read. A socket that is active while the
# service is not would start the daemon on the first query.
systemctl is-active --quiet incus.service || exit 22

# Captured first, so a failed listing is never mistaken for an empty one.
listing=$(incus --force-local list --all-projects --format csv --columns e,n,s) || exit 23
actual=$(printf '%s\n' "$listing" | awk -F, 'NF > 0 { print $1 "/" $2 }' | sort)
expected=$(printf '%s\n' "$@" | awk -F: 'NF > 0 { print $2 }' | sort)
test "$actual" = "$expected" || exit 24

state_of() {
  printf '%s\n' "$listing" | awk -F, -v instance="$1" '($1 "/" $2) == (instance "") { print $3 }'
}

required=0
for item in "$@"; do
  instance=${item#*:}
  detail=$(incus --force-local query "/1.0/instances/${instance#*/}?project=${instance%%/*}") || exit 25
  if printf '%s\n' "$detail" | grep -Eq '"ephemeral":[[:space:]]*true'; then
    exit 26
  fi
  test "$(state_of "$instance")" = STOPPED || required=$((required + ${item%%:*}))
done
test "$required" -le "$budget" || exit 27

for item in "$@"; do
  instance=${item#*:}
  incus --force-local query --request PATCH --data '{"config":{"boot.autostart":"false"}}' --wait "/1.0/instances/${instance#*/}?project=${instance%%/*}" >/dev/null || exit 100
done

for item in "$@"; do
  instance=${item#*:}
  test "$(state_of "$instance")" = STOPPED && continue
  incus --force-local stop "${instance#*/}" --project "${instance%%/*}" --timeout "${item%%:*}" || exit 100
done
exit 0
