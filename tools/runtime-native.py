"""Bangun runtime Ubuntu di staging kosong menggunakan artefak dengan SHA-256 tetap."""
import pathlib
import platform
import shutil
import subprocess
import sys
import tarfile

from unduhan import unduh_terverifikasi

VERSION = '24.23.0'
ARCHIVES = {
    'x86_64': ('x64', '2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369'),
    'aarch64': ('arm64', '2887a787e600588c0bac69748f8544b5627aff1e6957634225e6f59940297d7b'),
}


def build(work, release):
    arch, checksum = ARCHIVES[platform.machine()]
    stem = f'node-v{VERSION}-linux-{arch}'
    archive = work / (stem + '.tar.xz')
    url = f'https://nodejs.org/dist/v{VERSION}/{archive.name}'
    unduh_terverifikasi([url], archive, checksum, batas_byte=150_000_000)
    product = work / 'runtime'
    product.mkdir()
    node = product / 'node'
    with tarfile.open(archive, 'r:xz') as bundle:
        member = bundle.getmember(stem + '/bin/node')
        if not member.isfile():
            raise ValueError('Arsip Node.js tidak memuat berkas executable.')
        with bundle.extractfile(member) as source, node.open('xb') as output:
            shutil.copyfileobj(source, output)
    node.chmod(0o755)
    subprocess.run([node, '-e', "const s=require('node:sqlite'); if (!s.DatabaseSync || typeof s.backup !== 'function') process.exit(1)"], check=True)
    models = work / 'model-stage'
    models.mkdir()
    shutil.copyfile(release / 'app/face_service.py', models / 'face_service.py')
    cache = work / 'cache'
    subprocess.run([sys.executable, '-B', release / 'tools/setup-wajah.py', '--app', models, '--cache', cache], check=True)
    (models / 'face_models').rename(product / 'face_models')
    (cache / 'pydeps').resolve(strict=True).rename(product / 'pydeps')


if __name__ == '__main__':
    build(*(pathlib.Path(arg) for arg in sys.argv[1:]))
