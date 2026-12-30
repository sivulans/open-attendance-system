"""Pasang rilis Ubuntu dan ganti versi aplikasi secara atomik. Dipanggil oleh install.sh."""
import argparse
import hashlib
import http.client
import json
import os
import platform
import pwd
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

KIT = Path(__file__).resolve().parents[1]
BASE = Path('/opt/openattendance-presensi')
STATE = Path('/var/lib/openattendance-presensi')
CURRENT = BASE / 'current'
DATA = STATE / 'data'
CONFIG = Path('/etc/openattendance-presensi')
SYSTEMD = Path('/etc/systemd/system')
ACCOUNT = 'openattendance-presensi'
MARK = '.openattendance-native-v1'
WEB, FACE = 'openattendance-web.service', 'openattendance-wajah.service'
SEED_FILES = {'pilot.db', 'release-v1.json'}
KEYS = ('face_key.bin', 'employee_profile_key.bin', 'face_service_token')
APP = ('backup.js', 'face_service.py', 'parse_master_xlsx.py', 'registration-server.cjs', 'package.json',
       'report_karyawan_xlsx.py', 'server.js', 'public/app.js', 'public/index.html', 'public/style.css',
       'public/openattendance-mobile-shortcut-v7_7_3.js', 'public/openattendance-mobile-sticky-v7_7_3.css',
       'public/registration-ui.css', 'public/registration-fields.js')
RUNTIME_TOOLS = ('face_model_check.py', 'runtime-native.py', 'setup-wajah.py', 'unduhan.py')
TOOLS = RUNTIME_TOOLS + ('prepare-release.py', 'release-schema.sql')
RELEASE_FILES = tuple('app/' + name for name in APP) + tuple('tools/' + name for name in TOOLS) + ('deploy/' + WEB, 'deploy/' + FACE)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def regular(path):
    return path.is_file() and not path.is_symlink()


def non_root(user, *args):
    subprocess.run(['runuser', '-u', user, '--', 'env', '-i', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8',
                    'PYTHONDONTWRITEBYTECODE=1', 'PYTHONNOUSERSITE=1', '/usr/bin/python3', '-B', *args], check=True, cwd='/')


def sysctl(*args, check=True):
    return subprocess.run(['systemctl', *args], check=check).returncode


def digest(root, files, tag=''):
    result = hashlib.sha256(tag.encode())
    for filename in sorted(files):
        path = root / filename
        require(regular(path), f'Berkas program tidak lengkap: {filename}')
        with path.open('rb') as stream:
            content = hashlib.file_digest(stream, 'sha256').digest()
        result.update(filename.encode() + b'\0' + content)
    return result.hexdigest()[:24]


def managed_dir(folder):
    require(not folder.is_symlink(), f'Direktori instalasi berupa symlink: {folder}')
    folder.mkdir(mode=0o755, parents=True, exist_ok=True)
    require(folder.stat().st_uid == 0 and not folder.stat().st_mode & 0o022, f'Izin direktori tidak aman: {folder}')
    marker = folder / MARK
    if not regular(marker):
        require(not any(folder.iterdir()), f'Direktori sudah berisi berkas instalasi lain: {folder}')
        marker.touch(mode=0o600, exist_ok=False)
    require(marker.stat().st_uid == 0 and not marker.stat().st_mode & 0o022, f'Penanda instalasi tidak sah: {marker}')


def create_account():
    try:
        account = pwd.getpwnam(ACCOUNT)
    except KeyError:
        subprocess.run(['useradd', '--system', '--user-group', '--home-dir', STATE, '--no-create-home',
                        '--shell', '/usr/sbin/nologin', ACCOUNT], check=True)
        account = pwd.getpwnam(ACCOUNT)
    import grp
    require(account.pw_uid != 0 and account.pw_gid == grp.getgrnam(ACCOUNT).gr_gid and
            account.pw_dir == str(STATE) and account.pw_shell in ('/usr/sbin/nologin', '/bin/false'),
            'Nama akun openattendance-presensi telah dipakai akun lain.')
    return account


def staged_files(target):
    target.mkdir(mode=0o755)
    for name in RELEASE_FILES:
        src, dst = KIT / name, target / name
        require(regular(src), f'Berkas paket tidak tersedia: {name}')
        dst.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        shutil.copyfile(src, dst)
        dst.chmod(0o644)
    for parent, _, _ in os.walk(target):
        Path(parent).chmod(0o755)


def publish_runtime(work, release):
    tag = platform.machine() + ':' + sys.implementation.cache_tag
    key = digest(release, tuple('tools/' + name for name in RUNTIME_TOOLS), tag)
    destination = BASE / 'runtimes' / key
    if destination.is_dir():
        return destination
    temporary = work / 'build'
    temporary.mkdir(mode=0o700)
    nobody = pwd.getpwnam('nobody')
    os.chown(temporary, nobody.pw_uid, nobody.pw_gid)
    non_root('nobody', release / 'tools/runtime-native.py', temporary, release)
    # Copy only regular build products into an immutable root-owned runtime.
    output = work / 'immutable-runtime'
    for top, folders, files in os.walk(temporary / 'runtime'):
        top = Path(top)
        relative = top.relative_to(temporary / 'runtime')
        outdir = output / relative
        outdir.mkdir(mode=0o755)
        outdir.chmod(0o755)
        require(all(not (top / name).is_symlink() for name in folders), 'Symlink dalam direktori runtime.')
        for name in files:
            src = top / name
            require(regular(src), f'Berkas runtime tidak valid: {name}')
            dst = outdir / name
            shutil.copyfile(src, dst)
            dst.chmod(0o755 if relative == Path('.') and name == 'node' else 0o644)
    require(regular(output / 'node') and (output / 'pydeps/cv2').is_dir(), 'Build runtime belum lengkap.')
    output.rename(destination)
    return destination


def release_for(work):
    stage = work / 'release'
    staged_files(stage)
    runtime = publish_runtime(work, stage)
    version = digest(stage, RELEASE_FILES, runtime.name)
    target = BASE / 'releases' / version
    if not target.exists():
        (stage / 'runtime').symlink_to(runtime)
        (stage / 'app/face_models').symlink_to(runtime / 'face_models')
        (stage / 'app/data').symlink_to(DATA)
        stage.rename(target)
    return target


def check_seed_folder(seed):
    require(seed.is_dir() and not seed.is_symlink() and not seed.stat().st_mode & 0o077,
            'Gunakan direktori data-rilis privat (chmod 700), hasil prepare-release.py.')
    require({path.name for path in seed.iterdir()} == SEED_FILES, 'Direktori data-rilis harus persis berisi pilot.db dan release-v1.json.')
    for name, maximum in (('pilot.db', 128 * 1024**2), ('release-v1.json', 4096)):
        path = seed / name
        require(regular(path) and not path.stat().st_mode & 0o077 and 0 < path.stat().st_size <= maximum,
                f'Ukuran atau izin {name} tidak sesuai (gunakan chmod 600).')


def provision_data(release, account, seed):
    if DATA.exists():
        require(DATA.is_dir() and not DATA.is_symlink() and DATA.stat().st_uid == account.pw_uid and
                not DATA.stat().st_mode & 0o077 and all(regular(DATA / f) for f in ('pilot.db', *KEYS)),
                'Data server sudah ada tetapi tidak lengkap atau izinnya berbeda. Periksa salinan cadangan.')
        return
    if seed is None and (KIT / 'data-rilis').exists():
        seed = KIT / 'data-rilis'
    if seed is not None:
        check_seed_folder(seed)
    else:
        require(sys.stdin.isatty() and sys.stderr.isatty(), 'Untuk instalasi pertama, sediakan --data DIR atau jalankan dari terminal interaktif.')
    with tempfile.TemporaryDirectory(prefix='.bootstrap-', dir=STATE) as folder:
        temp = Path(folder)
        os.chown(temp, account.pw_uid, account.pw_gid)
        target = temp / 'data'
        tool = release / 'tools/prepare-release.py'
        if seed is None:
            non_root(ACCOUNT, tool, '--empty', '--out', target)
        else:
            target.mkdir(mode=0o700)
            os.chown(target, account.pw_uid, account.pw_gid)
            for name in sorted(SEED_FILES):
                # O_NOFOLLOW also guards the copy if the source was replaced after the first check.
                fd = os.open(seed / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                with os.fdopen(fd, 'rb') as src, (target / name).open('xb') as dst:
                    metadata = os.fstat(src.fileno())
                    require(stat.S_ISREG(metadata.st_mode) and not metadata.st_mode & 0o077, 'Izin berkas masukan berubah.')
                    shutil.copyfileobj(src, dst)
                os.chown(target / name, account.pw_uid, account.pw_gid)
            non_root(ACCOUNT, tool, '--validate', target)
        non_root(ACCOUNT, tool, '--activate', target)
        target.rename(DATA)


def health():
    key = (DATA / 'face_service_token').read_text('ascii').strip()
    expected = (CURRENT / 'app/public/index.html').read_bytes()
    for _ in range(45):
        try:
            for port, path, headers in [(18765, '/health', {'X-Face-Key': key}), (3180, '/', {})]:
                connection = http.client.HTTPConnection('127.0.0.1', port, timeout=2)
                try:
                    connection.request('GET', path, headers=headers)
                    reply = connection.getresponse()
                    content = reply.read(max(len(expected) + 1, 8192))
                    require(reply.status == 200, 'HTTP ' + str(reply.status))
                    if port == 18765:
                        details = json.loads(content)
                        require(details.get('ready') is True and details.get('expected_frames') == 3, 'Model belum siap.')
                    else:
                        require(content == expected, 'Halaman pada port 3180 berbeda dari rilis terpasang.')
                finally:
                    connection.close()
            return
        except (ValueError, OSError, http.client.HTTPException):
            time.sleep(1)
    raise RuntimeError('Uji HTTP gagal. Periksa sudo journalctl -u openattendance-web -u openattendance-wajah -n 60.')


def point_to(target, work):
    link = work / 'link'
    link.symlink_to(target)
    link.replace(CURRENT)


def write_unit(path, contents):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(contents)
            stream.flush()
            os.fchmod(stream.fileno(), 0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def switch_units(target, old, work):
    previous = {}
    wanted = {u: (target / 'deploy' / u).read_bytes() for u in (WEB, FACE)}
    for unit in (WEB, FACE):
        path = SYSTEMD / unit
        if os.path.lexists(path):
            require(old is not None and regular(path), f'Unit systemd {unit} sudah dipakai instalasi lain.')
            contents = path.read_bytes()
            # A power loss between switching the symlink and updating both unit files
            # can leave one unit from the preceding, root-owned application release.
            known = (BASE / 'releases').glob('*/deploy/' + unit)
            require(any(regular(p) and p.read_bytes() == contents for p in known),
                    f'Unit systemd {unit} telah diubah. Gunakan systemctl edit untuk pengaturan setempat.')
            previous[unit] = contents
    if target == old and previous == wanted:
        sysctl('start', FACE, WEB)
        health()
        sysctl('enable', FACE, WEB)
        return
    live = old is not None and sysctl('is-active', '--quiet', WEB, check=False) == 0
    try:
        if old is not None:
            sysctl('stop', WEB, FACE)
        point_to(target, work)
        for unit in (WEB, FACE):
            write_unit(SYSTEMD / unit, wanted[unit])
        sysctl('daemon-reload')
        sysctl('start', FACE, WEB)
        health()
        sysctl('enable', FACE, WEB)
    except BaseException:
        sysctl('stop', WEB, FACE, check=False)
        if old is None:
            sysctl('disable', WEB, FACE, check=False)
            if CURRENT.is_symlink():
                CURRENT.unlink()
        else:
            point_to(old, work)
        for unit in (WEB, FACE):
            if unit in previous:
                write_unit(SYSTEMD / unit, previous[unit])
            else:
                (SYSTEMD / unit).unlink(missing_ok=True)
        sysctl('daemon-reload', check=False)
        if live:
            sysctl('start', FACE, WEB, check=False)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, help='direktori akun privat untuk instalasi pertama')
    args = parser.parse_args()
    os.umask(0o077)
    require(os.geteuid() == 0, 'Jalankan sudo bash install.sh.')
    for folder in (BASE, STATE):
        managed_dir(folder)
        folder.chmod(0o755 if folder == BASE else 0o711)
    for folder in (BASE / 'releases', BASE / 'runtimes', CONFIG):
        folder.mkdir(mode=0o755, exist_ok=True)
        require(not folder.is_symlink() and folder.stat().st_uid == 0 and not folder.stat().st_mode & 0o022,
                f'Izin direktori sistem tidak aman: {folder}')
        folder.chmod(0o755)
    old = None
    if os.path.lexists(CURRENT):
        require(CURRENT.is_symlink(), f'Jalur {CURRENT} dipakai berkas lain.')
        old = CURRENT.resolve(strict=True)
        require(old.parent == BASE / 'releases', 'current menunjuk instalasi lain.')
    if args.data and DATA.exists():
        raise ValueError('Data telah aktif. Untuk memperbarui aplikasi jalankan sudo bash install.sh tanpa --data.')
    if old:
        require(DATA.is_dir(), 'Database instalasi saat ini hilang. Pulihkan data sebelum memperbarui aplikasi.')
    else:
        for port in (3180, 18765):
            with socket.socket() as sock:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind(('127.0.0.1', port))
    if args.data:
        check_seed_folder(args.data)
    account = create_account()
    with tempfile.TemporaryDirectory(dir=BASE, prefix='.install-') as directory:
        work = Path(directory)
        work.chmod(0o711)
        release = release_for(work)
        provision_data(release, account, args.data)
        switch_units(release, old, work)
    print('OPENATTENDANCE siap di http://127.0.0.1:3180. Web dan layanan wajah aktif saat boot.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(f'Instalasi terhenti: {exc}')
