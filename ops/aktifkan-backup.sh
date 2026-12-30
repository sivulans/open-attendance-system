#!/usr/bin/env bash
set -euo pipefail
umask 022
volume=/mnt/openattendance-backup
target=$volume/openattendance-presensi
data=/var/lib/openattendance-presensi/data
config=/etc/openattendance-presensi/backup.json
dir=/etc/systemd/system
role=openattendance-presensi
if (( EUID != 0 )); then echo 'Jalankan dengan sudo.' >&2; exit 1; fi
if ! id "$role" >/dev/null 2>&1 || [[ ! -d "$data" ]]; then
  echo 'Pasang aplikasi terlebih dahulu.' >&2; exit 1
fi
if ! mountpoint -q "$volume" || [[ "$(stat -c %d "$volume")" == "$(stat -c %d "$data")" ]]; then
  echo 'Pasang volume backup terpisah di /mnt/openattendance-backup terlebih dahulu.' >&2; exit 1
fi
if [[ -L "$target" || ( -e "$target" && ! -d "$target" ) ]]; then
  echo "Periksa tujuan $target." >&2; exit 1
fi
if [[ ! -d "$target" ]]; then install -d -o "$role" -g "$role" -m 0700 "$target"; fi
if ! runuser -u "$role" -- test -w "$target"; then echo "Berikan akun $role akses tulis ke $target." >&2; exit 1; fi
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cat > "$tmp/backup.json" <<'JSON'
{"backup_dir":"/mnt/openattendance-backup/openattendance-presensi","retention_count":7}
JSON
if [[ -e "$config" ]] && ! cmp -s "$tmp/backup.json" "$config"; then
  echo "Ada konfigurasi backup lain di $config. Periksa tujuan sebelum menggantinya." >&2; exit 1
fi
install -d -m 0755 /etc/openattendance-presensi "$dir/openattendance-web.service.d"
install -m 0644 "$tmp/backup.json" "$config"
cat > "$dir/openattendance-web.service.d/backup.conf" <<'UNIT'
[Service]
Environment=OPENATTENDANCE_BACKUP_CONFIG=/etc/openattendance-presensi/backup.json
ReadWritePaths=-/mnt/openattendance-backup/openattendance-presensi
UNIT
cat > "$dir/openattendance-backup.service" <<'UNIT'
[Unit]
Description=Cadangan harian OPENATTENDANCE Presensi
RequiresMountsFor=/mnt/openattendance-backup
ConditionPathIsMountPoint=/mnt/openattendance-backup

[Service]
Type=oneshot
User=openattendance-presensi
Group=openattendance-presensi
UMask=0077
WorkingDirectory=/opt/openattendance-presensi/current/app
Environment=OPENATTENDANCE_BACKUP_CONFIG=/etc/openattendance-presensi/backup.json
ExecStart=/opt/openattendance-presensi/current/runtime/node /opt/openattendance-presensi/current/app/backup.js
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/mnt/openattendance-backup/openattendance-presensi /var/lib/openattendance-presensi/data
UNIT
cat > "$dir/openattendance-backup.timer" <<'UNIT'
[Unit]
Description=Jadwal backup OPENATTENDANCE Presensi

[Timer]
OnCalendar=*-*-* 02:15:00 Asia/Makassar
Persistent=true
Unit=openattendance-backup.service

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl restart openattendance-web.service
systemctl start openattendance-backup.service
systemctl enable --now openattendance-backup.timer
systemctl list-timers openattendance-backup.timer
