#!/bin/bash
# catalog/seeds/comfyui/install.sh
# Installs the pinned ComfyUI environment into the capsule application volume.
#
# The Worker runs this as the unprivileged runtime account during the single
# provisioning boot and supplies:
#   QILN_RECIPE_DIR         read-only staged recipe (pyproject.toml, uv.lock)
#   QILN_APP_DIR            writable, versioned application volume
#   QILN_SOURCE_REPOSITORY  pinned HTTPS repository
#   QILN_SOURCE_COMMIT      pinned full commit
#   QILN_UV_VERSION         pinned uv release
#   QILN_UV_SHA256          checksum of the uv release archive
#
# Dependencies were resolved when uv.lock was authored. Installation only
# verifies and installs that lock. The final marker is written last; the
# application unit gates on it, so services start only on later normal boots.
set -euo pipefail

fail() {
  printf 'ComfyUI seed installation failed: %s\n' "$1" >&2
  exit 1
}

[[ "$(id -u):$(id -g)" == '1000:1000' ]] || fail 'Expected runtime identity 1000:1000.'
[[ "${HOME:-}" == '/home/qiln' ]] || fail 'Expected runtime home /home/qiln.'

# Provider exec records no output, so keep a log on the rebuildable rootfs.
exec > >(tee "${HOME}/qiln-recipe-install.log") 2>&1

: "${QILN_RECIPE_DIR:?}" "${QILN_APP_DIR:?}"
: "${QILN_SOURCE_REPOSITORY:?}" "${QILN_SOURCE_COMMIT:?}"
: "${QILN_UV_VERSION:?}" "${QILN_UV_SHA256:?}"

[[ -r "${QILN_RECIPE_DIR}/pyproject.toml" ]] || fail 'Recipe pyproject.toml is missing or unreadable.'
[[ -r "${QILN_RECIPE_DIR}/uv.lock" ]] || fail 'Recipe uv.lock is missing or unreadable.'
[[ -x /usr/bin/python3.13 ]] || fail 'The required Python 3.13 interpreter is unavailable.'

# Never install onto the rootfs or overwrite an existing application environment.
mountpoint --quiet -- "${QILN_APP_DIR}" || fail 'Application volume is not mounted.'
[[ -d "${QILN_APP_DIR}" && ! -L "${QILN_APP_DIR}" && -w "${QILN_APP_DIR}" ]] ||
  fail 'Application volume must be a writable, non-symlink directory.'
first_entry="$(find "${QILN_APP_DIR}" -mindepth 1 -maxdepth 1 -print -quit)"
[[ -z "${first_entry}" ]] || fail 'Application volume must be empty.'

# /tmp is memory-backed in the capsule image. Keep large CUDA downloads and
# temporary installation files on the disposable, disk-backed rootfs instead.
work="$(mktemp -d "${HOME}/.qiln-build-XXXXXXXX")"
trap 'rm -rf -- "${work}"' EXIT
export TMPDIR="${work}"
export UV_CACHE_DIR="${work}/cache"
export UV_PYTHON_DOWNLOADS=never
export UV_LINK_MODE=copy
export UV_NO_PROGRESS=1

curl --disable --fail --show-error --silent --location \
  --proto '=https' --proto-redir '=https' --tlsv1.2 \
  --output "${work}/uv.tar.gz" \
  "https://github.com/astral-sh/uv/releases/download/${QILN_UV_VERSION}/uv-x86_64-unknown-linux-gnu.tar.gz"
printf '%s  %s\n' "${QILN_UV_SHA256}" "${work}/uv.tar.gz" | sha256sum --check --quiet
tar -xzf "${work}/uv.tar.gz" -C "${work}" --strip-components=1

uv_version="$("${work}/uv" --version | cut -d ' ' -f 2)"
[[ "${uv_version}" == "${QILN_UV_VERSION}" ]] || fail 'Downloaded uv version does not match the recipe.'

git -C "${QILN_APP_DIR}" -c init.defaultBranch=main init --quiet
git -C "${QILN_APP_DIR}" remote add origin "${QILN_SOURCE_REPOSITORY}"
git -C "${QILN_APP_DIR}" fetch --quiet --depth 1 origin "${QILN_SOURCE_COMMIT}"
git -C "${QILN_APP_DIR}" checkout --quiet --detach FETCH_HEAD

commit="$(git -C "${QILN_APP_DIR}" rev-parse --verify HEAD)"
[[ "${commit}" == "${QILN_SOURCE_COMMIT}" ]] || fail 'Checked-out commit does not match the recipe.'
[[ -f "${QILN_APP_DIR}/main.py" ]] || fail 'ComfyUI entrypoint is missing.'

# The environment project lives in the staged recipe so it never collides with
# the application's own pyproject.toml. Only the environment lands in the volume.
export UV_PROJECT_ENVIRONMENT="${QILN_APP_DIR}/.venv"
"${work}/uv" sync \
  --project "${QILN_RECIPE_DIR}" \
  --locked \
  --no-build \
  --no-install-project \
  --python /usr/bin/python3.13

"${work}/uv" pip check --python "${UV_PROJECT_ENVIRONMENT}/bin/python"

# Publish the marker atomically only after installation and dependency checks
# succeed. CUDA execution and application startup are validated separately.
mkdir -m 0755 -- "${QILN_APP_DIR}/.qiln"
printf '%s\n' "${commit}" > "${QILN_APP_DIR}/.qiln/installed.tmp"
mv -- "${QILN_APP_DIR}/.qiln/installed.tmp" "${QILN_APP_DIR}/.qiln/installed"
