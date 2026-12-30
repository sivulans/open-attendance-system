#!/usr/bin/env bash
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset PYTHONPATH PYTHONHOME
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
case "${1:-}" in
  -h|--help) echo 'Penggunaan: sudo bash install.sh [--data DIREKTORI_RILIS_PRIVAT]'; exit 0 ;;
esac
if [[ $# != 0 && ( $# != 2 || $1 != --data ) ]]; then
  echo 'Penggunaan: sudo bash install.sh [--data DIREKTORI_RILIS_PRIVAT]' >&2; exit 2
fi
if (( EUID != 0 )); then echo 'Jalankan dari terminal VPS menggunakan sudo bash install.sh.' >&2; exit 1; fi
source /etc/os-release
case "${ID:-}/${VERSION_ID:-}/$(uname -m)" in
  ubuntu/24.04/x86_64|ubuntu/24.04/aarch64|ubuntu/26.04/x86_64|ubuntu/26.04/aarch64) ;;
  *) echo 'Gunakan Ubuntu Server 24.04 atau 26.04 LTS, amd64 atau arm64.' >&2; exit 1 ;;
esac
[[ -d /run/systemd/system ]] || { echo 'systemd harus berjalan sebagai pengelola layanan di VPS.' >&2; exit 1; }
umask 077
exec 9>/run/lock/openattendance-presensi-install.lock
flock -n 9 || { echo 'Instalasi OPENATTENDANCE lain sedang berjalan.' >&2; exit 1; }
missing=()
for package in ca-certificates python3 libstdc++6 libgomp1; do
  if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true) != installed ]]; then missing+=("$package"); fi
done
if (( ${#missing[@]} )); then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"
fi
exec /usr/bin/python3 -I -B "$root/deploy/install.py" "$@"
