#!/usr/bin/env python3
"""Pasang model dan modul Face Service untuk Ubuntu 24.04 dan 26.04 pada Ubuntu Server."""
import argparse
import fcntl
import os
import platform
import shutil
import subprocess
import sys
import sysconfig
import tempfile
from dataclasses import dataclass
from pathlib import Path
from face_model_check import MODELS, sha256
from unduhan import unduh_terverifikasi



# Nama, SHA-256, dan lokasi file dari halaman rilis PyPI.
# https://pypi.org/project/opencv-python-headless/4.10.0.84/
# https://pypi.org/project/numpy/1.26.4/  https://pypi.org/project/pip/25.2/
# https://pypi.org/project/opencv-python-headless/4.13.0.92/
# https://pypi.org/project/numpy/2.3.5/  https://pypi.org/project/pip/26.0.1/
WHEELS_312 = {
    "x86_64": [
        ("numpy-1.26.4-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
         "675d61ffbfa78604709862923189bad94014bef562cc35cf61d3a07bba02a7ed",
         "0f50de23fde84e45f5c4fda2488c759b69990fd4512387a8632860f3ac9cd225"),
        ("opencv_python_headless-4.10.0.84-cp37-abi3-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
         "377d08a7e48a1405b5e84afcbe4798464ce7ee17081c1c23619c8b398ff18295",
         "d109248f86a404567303cdf120e4a301f389b68e3b18e5c0cc428de327da609c")
    ],
    "aarch64": [
        ("numpy-1.26.4-cp312-cp312-manylinux_2_17_aarch64.manylinux2014_aarch64.whl",
         "9fad7dcb1aac3c7f0584a5a8133e3a43eeb2fe127f47e3632d43d677c66c102b",
         "79f897f10e6755e2a7d027ca783f63044d5b1bc1ae7acb12afe6a9b4286eac17"),
        ("opencv_python_headless-4.10.0.84-cp37-abi3-manylinux_2_17_aarch64.manylinux2014_aarch64.whl",
         "46071015ff9ab40fccd8a163da0ee14ce9846349f06c6c8c0f2870856ffa45db",
         "9161f838ce2046f3ec3591ea59ea3549085e399525d3b4558c4ed60b55ed88c0")
    ]
}
WHEELS_314 = {
    "x86_64": [
        ("numpy-2.3.5-cp314-cp314-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
         "fffe29a1ef00883599d1dc2c51aa2e5d80afe49523c261a74933df395c15c520",
         "c8f607ec185b90ec9d7217a00eeeed7383b73d7e709dae2a9a021b051542a708"),
        ("opencv_python_headless-4.13.0.92-cp37-abi3-manylinux_2_28_x86_64.whl",
         "0bd48544f77c68b2941392fcdf9bcd2b9cdf00e98cb8c29b2455d194763cf99e",
         "4b33b5db29a6c00eb8f50708110d8d453747ca125c8b805bc437b289dbdcc057")
    ],
    "aarch64": [
        ("numpy-2.3.5-cp314-cp314-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl",
         "727fd05b57df37dc0bcf1a27767a3d9a78cbbc92822445f32cc3436ba797337b",
         "5ea69ca0eecc489640615642a6cbc0ca9e10df70df38c4d43f5a928ff18d8827"),
        ("opencv_python_headless-4.13.0.92-cp37-abi3-manylinux_2_28_aarch64.whl",
         "eb60e36b237b1ebd40a912da5384b348df8ed534f6f644d8e0b4f103e272ba7d",
         "8fb4b7bcbf7c874665825a8c8e1097e93ea25d1f1d210a3e20d4451d01da30aa")
    ]
}

@dataclass(frozen=True)
class RuntimeProfile:
    directory_prefix: str
    numpy_version: str
    opencv_version: str
    wheels: dict
    pip: tuple

PROFILES = {
    (3, 12): RuntimeProfile(
        "face-deps-opencv410-numpy1264-cp312", "1.26.4", "4.10.0", WHEELS_312,
        ("pip-25.2-py3-none-any.whl", "6d67a2b4e7f14d8b31b8b52648866fa717f45a1eb70e83002f4331d07e953717",
         "b73f945ef7ab14dc4f9d7f40288d2df998d1837ee0888ec3659c813487572faa")),
    (3, 14): RuntimeProfile(
        "face-deps-opencv4130-numpy235-cp314", "2.3.5", "4.13.0", WHEELS_314,
        ("pip-26.0.1-py3-none-any.whl", "bdb1b08f4274833d62c1aa29e20907365a2ceb950410df15fc9521bad440122b",
         "def0c81e05b613866b76d2d1066490adf1a3dbc4ee9d9c839961c3fc8a6997af"))
}



def validate(path, digest):
    if not path.is_file() or sha256(path) != digest:
        raise ValueError(f"File tidak tersedia atau SHA-256 tidak cocok: {path}")


def obtain(cache, name, digest, urls, local, offline):
    """Gunakan hanya file lengkap yang cocok dengan SHA-256 resmi."""
    if local is not None and (local / name).exists():
        path = local / name
        validate(path, digest)
        return path
    destination = cache / name
    if destination.exists():
        if sha256(destination) == digest:
            return destination
        if offline:
            raise ValueError(f"Checksum cache tidak cocok: {destination}")
    if offline:
        raise ValueError(f"Mode offline memerlukan file {name} di cache atau direktori masukan.")
    return unduh_terverifikasi(urls, destination, digest)


def fetch_wheel(spec, files, options):
    name, digest, locator = spec
    url = f"https://files.pythonhosted.org/packages/{locator[:2]}/{locator[2:4]}/{locator[4:]}/{name}"
    return obtain(files, name, digest, [url], options.wheel_dir, options.offline)

def model_urls(name):
    group = name.split("_20", 1)[0]
    path = f"models/{group}/{name}"
    return [f"https://huggingface.co/opencv/opencv_zoo/resolve/d4938dfc9d4ec5d098bfa33e98b3f3345a236586/{path}",
            f"https://media.githubusercontent.com/media/opencv/opencv_zoo/main/{path}"]


def python_env(path):
    return dict(os.environ, PYTHONPATH=str(path), PYTHONNOUSERSITE="1", PIP_CONFIG_FILE=os.devnull)


def stage_deps(packages, files, options, profile, machine):
    if packages.exists():
        if not (packages / ".openattendance-face-deps-v1").is_file():
            raise ValueError(f"Folder dependensi tidak dikelola pemasang ini: {packages}")
        return
    wheels = [fetch_wheel(spec, files, options) for spec in profile.wheels[machine]]
    pip = fetch_wheel(profile.pip, files, options)
    with tempfile.TemporaryDirectory(dir=packages.parent) as temp:
        stage = Path(temp) / "deps"
        cmd = [sys.executable, "-sP", "-m", "pip", "--isolated", "--disable-pip-version-check", "install",
               "--no-index", "--no-compile", "--target", str(stage), *map(str,wheels)]
        subprocess.run(cmd, check=True, env=python_env(pip))
        probe = ("import sys,pathlib,cv2,numpy; root=pathlib.Path(sys.argv[1]).resolve(); "
                 "assert cv2.__version__ == sys.argv[2] and numpy.__version__ == sys.argv[3]; "
                 "assert all(pathlib.Path(m.__file__).resolve().is_relative_to(root) for m in (cv2,numpy))")
        subprocess.run([sys.executable, "-sP", "-c", probe, str(stage), profile.opencv_version, profile.numpy_version],
                       check=True, env=python_env(stage))
        (stage / ".openattendance-face-deps-v1").touch()
        stage.rename(packages)


def setup(options):
    app = options.app.resolve()
    cache = options.cache.resolve()
    machine = platform.machine()
    profile = PROFILES.get(sys.version_info[:2])
    if (sys.platform != "linux" or sys.implementation.name != "cpython" or
            profile is None or machine not in profile.wheels or sysconfig.get_config_var("Py_GIL_DISABLED")):
        raise ValueError("Gunakan python3 standar Ubuntu 24.04 (3.12) atau Ubuntu 26.04 (3.14), x86_64 atau aarch64.")
    if not (app / "face_service.py").is_file():
        raise ValueError(f"face_service.py tidak ditemukan dalam {app}")
    files = cache / "face-downloads"
    files.mkdir(parents=True, exist_ok=True)
    with (cache / "face-setup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        env_name = f"{profile.directory_prefix}-{machine}"
        packages = cache / env_name
        link = cache / "pydeps"
        if packages.is_symlink():
            raise ValueError(f"Folder dependensi harus berupa direktori lokal: {packages}")
        known_targets = {f"{p.directory_prefix}-{arch}" for p in PROFILES.values() for arch in p.wheels}
        if os.path.lexists(link) and (not link.is_symlink() or os.readlink(link) not in known_targets):
            raise ValueError(f"Jalur pydeps sudah digunakan untuk folder lain: {link}")
        model_dest = app / "face_models"
        if model_dest.is_symlink() or (model_dest.exists() and not model_dest.is_dir()):
            raise ValueError(f"face_models harus berupa direktori biasa di dalam salinan aplikasi: {model_dest}")
        model_dest.mkdir(exist_ok=True)
        for name, digest in MODELS.items():
            target = model_dest / name
            if target.exists():
                validate(target, digest)
                continue
            source = obtain(files, name, digest, model_urls(name), options.model_dir, options.offline)
            with tempfile.TemporaryDirectory(dir=model_dest) as temp:
                copy = Path(temp) / name
                shutil.copyfile(source, copy)
                validate(copy,digest)
                copy.replace(target)
        stage_deps(packages, files, options, profile, machine)
        checker = Path(__file__).resolve().with_name("face_model_check.py")
        subprocess.run([sys.executable, "-sP", str(checker), str(app)], check=True, env=python_env(packages))
        if not link.is_symlink() or os.readlink(link) != env_name:
            with tempfile.TemporaryDirectory(dir=cache) as temp:
                replacement = Path(temp) / "pydeps"
                replacement.symlink_to(env_name, target_is_directory=True)
                replacement.replace(link)
        print(f"Modul Python siap di {link}. Model wajah telah diinisialisasi.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app",type=Path,required=True,help="Folder salinan aplikasi yang memuat face_service.py")
    parser.add_argument("--cache",type=Path,required=True,help="Folder Linux milik pengguna untuk pydeps dan cache")
    parser.add_argument("--model-dir",type=Path,help="Folder sumber dengan dua berkas ONNX resmi")
    parser.add_argument("--wheel-dir",type=Path,help="Folder untuk tiga wheel resmi sesuai versi CPython dan arsitektur Ubuntu (numpy, opencv-python-headless, pip)")
    parser.add_argument("--offline",action="store_true",help="Hanya gunakan file lokal atau cache")
    args = parser.parse_args()
    try:
        setup(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"[STOP] {exc}",file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
