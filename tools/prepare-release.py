#!/usr/bin/env python3
"""Siapkan data awal OPENATTENDANCE dari arsip lokal, atau buat dua akun baru secara interaktif."""
import argparse
import contextlib
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import sys
import tempfile
import zipfile

SCHEMA = Path(__file__).with_name('release-schema.sql')
DATABASE = 'pilot.db'
MANIFEST = 'release-v1.json'
FORMAT = 'openattendance-presensi-master-direktur-1'
CONFIG_TABLES = ('tenants', 'departments', 'positions', 'shifts', 'locations',
                 'company_units', 'contract_companies', 'account_roles', 'account_role_setup')
USER_COLS = ('id', 'tenant_id', 'username', 'password_hash', 'role', 'display_name',
             'department_id', 'position_id', 'shift_id', 'location_id', 'active', 'company_unit_id')
# Copy only account identity, access, and organization assignments. HR dossier fields
# and optional employee numbers are deliberately absent.
LINKS = {'department_id': 'departments', 'position_id': 'positions', 'shift_id': 'shifts',
         'location_id': 'locations', 'company_unit_id': 'company_units'}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(file):
    checksum = hashlib.sha256()
    with file.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(block)
    return checksum.hexdigest()


def readonly(file):
    db = sqlite3.connect(file.resolve().as_uri() + '?mode=ro', uri=True)
    db.execute('PRAGMA trusted_schema=OFF')
    db.execute('PRAGMA query_only=ON')
    return db


def extract_database(archive, directory):
    # Use only one database and its matching WAL from this ZIP snapshot. Never
    # extract user-supplied pathnames or open a database belonging to the live app.
    with zipfile.ZipFile(archive) as source:
        members = [(i.filename.replace('\\', '/').split('/'), i) for i in source.infolist()]
        matches = [(p, i) for p, i in members if p[-2:] == ['data', DATABASE]]
        check(len(matches) == 1, 'ZIP harus memuat tepat satu data/pilot.db.')
        db_path, database_info = matches[0]
        copy_member(source, database_info, directory / DATABASE)
        wal = [i for p, i in members if p == [*db_path[:-1], DATABASE + '-wal']]
        check(len(wal) <= 1, 'ZIP memuat lebih dari satu WAL untuk database tersebut.')
        if wal:
            copy_member(source, wal[0], directory / (DATABASE + '-wal'))


def copy_member(archive, info, target):
    free = shutil.disk_usage(target.parent).free
    check(info.file_size < free, 'Ruang sementara tidak cukup untuk membaca database arsip.')
    with archive.open(info) as source, target.open('xb') as dest:
        shutil.copyfileobj(source, dest)


def insert_rows(out, table, cols, rows):
    names = ','.join(cols)
    marks = ','.join('?' for _ in cols)
    out.executemany(f'INSERT INTO {table} ({names}) VALUES ({marks})', rows)


def copy_source(old, out):
    check(old.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'Integritas database sumber gagal.')
    for table in (*CONFIG_TABLES, 'users'):
        entry = old.execute("SELECT type,sql FROM sqlite_schema WHERE name=?", (table,)).fetchone()
        check(entry and entry[0] == 'table' and entry[1].lstrip().upper().startswith('CREATE TABLE'),
              f'Struktur sumber tidak sesuai pada {table}. Gunakan arsip aplikasi v7.10.1.')
    for table in CONFIG_TABLES:
        columns = [row[1] for row in out.execute(f'PRAGMA table_info({table})')]
        names = ','.join(columns)
        insert_rows(out, table, columns, old.execute(f'SELECT {names} FROM {table}'))
    selected = ','.join('u.' + col for col in USER_COLS)
    rows = old.execute(f"""SELECT {selected} FROM users u JOIN account_role_setup s USING(tenant_id)
                           WHERE (u.role='direktur' OR (u.role='admin' AND u.id=s.master_admin_id))
                           AND u.active=1 AND u.archived_at IS NULL""")
    insert_rows(out, 'users', USER_COLS, rows)
    return old.execute('SELECT count(*) FROM users').fetchone()[0]


def ask(label, pattern=None):
    value = input(label + ': ').strip()
    check(0 < len(value) <= 120 and (pattern is None or re.fullmatch(pattern, value)), label + ' tidak valid.')
    return value


def new_hash(label):
    check(sys.stdin.isatty(), 'Pembuatan password memerlukan terminal interaktif.')
    pwd = getpass.getpass(label + ' (12–128 karakter, huruf dan angka): ')
    check(12 <= len(pwd) <= 128 and re.search('[a-zA-Z]', pwd) and re.search('[0-9]', pwd),
          'Password harus 12–128 karakter serta memuat huruf dan angka.')
    check(pwd == getpass.getpass('Ulangi password: '), 'Konfirmasi password berbeda.')
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(pwd.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
    return salt + ':' + digest.hex()


def create_new(out):
    print('Buat perusahaan dan dua akun pengelola. Semua nilai berasal dari Anda.')
    company = ask('Nama perusahaan')
    code = ask('Kode perusahaan (huruf/angka/-/_)', r'[a-zA-Z0-9_-]{1,24}').upper()
    lat = float(ask('Latitude kantor'))
    lon = float(ask('Longitude kantor'))
    radius = int(ask('Radius presensi (meter)'))
    check(-90 <= lat <= 90 and -180 <= lon <= 180 and 10 <= radius <= 1_000_000, 'Koordinat/radius tidak valid.')
    now = datetime.now(timezone.utc).isoformat()
    out.execute('INSERT INTO tenants VALUES(1,?,?,?,?,?)', (company, code, lat, lon, radius))
    for idx, (role, label) in enumerate((('admin', 'Master Admin'), ('direktur', 'Direktur')), 1):
        name = ask('Nama tampilan ' + label)
        login = ask('Username ' + label, r'[a-z0-9._-]{3,40}')
        out.execute('''INSERT INTO users(id,tenant_id,username,display_name,password_hash,role)
                       VALUES(?,1,?,?,?,?)''', (idx, login, name, new_hash('Password ' + label), role))
    for role, label, access, protected in (('admin', 'Master Admin', 'admin', 1), ('direktur', 'DIREKTUR', 'admin', 1),
            ('employee', 'Karyawan', 'employee', 1), ('leader','Leader','leader',0), ('gm','GM','gm',0)):
        out.execute('INSERT INTO account_roles VALUES(1,?,?,?,?)', (role, label, access, protected))
    out.execute('INSERT INTO account_role_setup VALUES(1,1,?)', (now,))


def schema_shape(db):
    return db.execute('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').fetchall()


def check_content(db):
    with contextlib.closing(sqlite3.connect(':memory:')) as empty:
        empty.executescript(SCHEMA.read_text('utf-8'))
        check(schema_shape(db) == schema_shape(empty), 'Skema berisi tabel, indeks, atau trigger yang tidak diizinkan.')
    check(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)], 'Integritas basis data rilis gagal.')
    check(db.execute('PRAGMA freelist_count').fetchone() == (0,), 'Basis data mengandung halaman lama.')
    tenants = {row[0] for row in db.execute('SELECT id FROM tenants')}
    masters = dict(db.execute('SELECT tenant_id,master_admin_id FROM account_role_setup'))
    check(tenants and set(masters) == tenants, 'Setiap perusahaan harus memiliki satu Master Admin.')
    verified = set()
    for uid, tenant, role, password, active, archived in db.execute(
            'SELECT id,tenant_id,role,password_hash,active,archived_at FROM users'):
        check(tenant in tenants and role in ('admin', 'direktur') and (tenant,role) not in verified and
              active == 1 and archived is None and (role != 'admin' or masters[tenant] == uid),
              'Ada akun berlebih, tidak aktif, atau penetapan Master Admin tidak sah.')
        check(re.fullmatch(r'[0-9a-fA-F]{32}:[0-9a-fA-F]{128}', password), 'Format hash login tidak didukung.')
        verified.add((tenant,role))
    check(len(verified) == 2 * len(tenants), 'Wajib ada satu Master Admin aktif dan satu Direktur aktif per perusahaan.')
    for t in tenants:
        for role, access in [('admin','admin'),('direktur','admin'),('employee','employee')]:
            entry = db.execute('SELECT access_level,protected FROM account_roles WHERE tenant_id=? AND code=?',
                               (t,role)).fetchone()
            check(entry == (access,1), 'Role inti pengelola/karyawan tidak sesuai.')
    for table in CONFIG_TABLES[1:]:
        check(not db.execute(f'SELECT 1 FROM {table} WHERE tenant_id NOT IN (SELECT id FROM tenants) LIMIT 1').fetchone(),
              'Referensi perusahaan tidak sah.')
    for col, table in LINKS.items():
        check(not db.execute(f"""SELECT 1 FROM users u LEFT JOIN {table} t ON t.tenant_id=u.tenant_id AND t.id=u.{col}
                                 WHERE u.{col} IS NOT NULL AND t.id IS NULL LIMIT 1""").fetchone(),
              'Penempatan akun tidak terhubung ke data organisasi.')
    check(not db.execute('''SELECT 1 FROM users WHERE employee_number IS NOT NULL OR leader_id IS NOT NULL
                            OR break_enabled<>0 LIMIT 1''').fetchone(), 'Atribut karyawan masih terisi.')
    return len(tenants)


def validate(directory):
    check(not directory.is_symlink() and directory.is_dir(), 'Direktori data awal tidak sah.')
    entries = list(directory.iterdir())
    check({p.name for p in entries} == {DATABASE, MANIFEST} and
          all(not p.is_symlink() and p.is_file() for p in entries), 'Isi data awal berbeda dari daftar berkas yang diizinkan.')
    manifest = json.loads((directory / MANIFEST).read_text('utf-8'))
    database = directory / DATABASE
    check(manifest == {'format': FORMAT, 'sha256': sha256(database)}, 'Penanda/sha256 basis data tidak cocok.')
    with contextlib.closing(readonly(database)) as db:
        return check_content(db)


def prepare(source, destination):
    check(not os.path.lexists(destination), 'Tujuan sudah ada. Pilih folder baru.')
    with tempfile.TemporaryDirectory(prefix='.persiapan-openattendance-', dir=destination.parent) as tmp:
        staging = Path(tmp) / 'rilis'
        staging.mkdir(mode=0o700)
        with contextlib.closing(sqlite3.connect(staging / DATABASE)) as out:
            out.executescript(SCHEMA.read_text('utf-8'))
            with out:
                if source:
                    extract_database(source, Path(tmp))
                    with contextlib.closing(readonly(Path(tmp) / DATABASE)) as old:
                        total = copy_source(old, out)
                else:
                    create_new(out)
        manifest = {'format': FORMAT, 'sha256': sha256(staging / DATABASE)}
        (staging / MANIFEST).write_text(json.dumps(manifest, indent=2) + '\n', 'utf-8')
        count = validate(staging)
        # Reserve a fresh output with exclusive mkdir; publish the manifest last.
        destination.mkdir(mode=0o700)
        try:
            for name in (DATABASE, MANIFEST):
                (staging / name).replace(destination / name)
        except BaseException:
            shutil.rmtree(destination)
            raise
    print(f'Siap: {count} Master Admin, {count} Direktur. Data operasional, foto, lampiran dan wajah: 0.')
    if source:
        print(f'Akun sumber yang dikecualikan: {total - 2 * count}. Arsip sumber tidak diubah.')


def activate(directory):
    validate(directory)
    created = []
    try:
        for name in ('employee_profile_key.bin', 'face_key.bin', 'face_service_token'):
            value = secrets.token_bytes(32) if name.endswith('.bin') else secrets.token_hex(32).encode('ascii')
            with (directory / name).open('xb') as dest:
                created.append(directory / name)
                dest.write(value)
    except BaseException:
        for path in created:
            path.unlink()
        raise
    print('Kunci baru untuk instalasi ini siap.')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--source', type=Path, help='ZIP lengkap dari aplikasi Windows')
    mode.add_argument('--empty', action='store_true', help='buat dua akun pengelola baru di terminal')
    mode.add_argument('--validate', type=Path, help='validasi data awal sebelum peluncuran')
    mode.add_argument('--activate', type=Path, help='buat kunci baru pada salinan data awal di server')
    parser.add_argument('--out', type=Path, help='direktori baru untuk hasil persiapan')
    options = parser.parse_args()
    if bool(options.source or options.empty) != bool(options.out):
        parser.error('--out hanya digunakan bersama --source atau --empty')
    if options.validate:
        count = validate(options.validate)
        print(f'Data awal valid: {count} Master Admin, {count} Direktur, tanpa data operasional.')
    elif options.activate:
        activate(options.activate)
    else:
        prepare(options.source, options.out)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, sqlite3.Error, zipfile.BadZipFile, EOFError) as exc:
        sys.exit(f'Gagal menyiapkan rilis: {exc}')
