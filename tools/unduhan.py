"""Unduh dependensi Linux melalui HTTPS dan verifikasi SHA-256 sebelum publikasi."""
from contextlib import closing
import hashlib
import http.client
from pathlib import Path
import tempfile
import time
import urllib.parse
import urllib.request

BATAS_WAKTU = 300


class _RedirectHTTPS(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme != "https":
            raise ValueError("Sumber mengalihkan unduhan ke luar HTTPS.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _blok_linux(url):
    opener = urllib.request.build_opener(_RedirectHTTPS())
    deadline = time.monotonic() + BATAS_WAKTU
    with opener.open(url, timeout=35) as response:
        while block := response.read1(256 * 1024):
            if time.monotonic() >= deadline:
                raise TimeoutError("Waktu tunggu unduhan Ubuntu habis.")
            yield block


def unduh_terverifikasi(urls, tujuan, sha256, *, batas_byte=80_000_000):
    """Coba setiap sumber sampai ada file lengkap dengan SHA-256 yang diharapkan."""
    tujuan = Path(tujuan)
    errors = []
    with tempfile.TemporaryDirectory(dir=tujuan.parent) as folder:
        tmp = Path(folder) / "unduhan.part"
        for url in urls:
            source = urllib.parse.urlsplit(url)
            if source.scheme != "https" or not source.hostname:
                raise ValueError("Sumber unduhan harus berupa URL HTTPS.")
            print(f"Mengunduh {tujuan.name} dari {source.hostname}…", flush=True)
            try:
                digest = hashlib.sha256()
                total = 0
                with closing(_blok_linux(url)) as blocks, tmp.open("wb") as out:
                    for block in blocks:
                        total += len(block)
                        if total > batas_byte:
                            raise ValueError("Berkas unduhan melebihi batas ukuran.")
                        digest.update(block)
                        out.write(block)
                if digest.hexdigest() != sha256:
                    raise ValueError("Isi unduhan tidak cocok dengan SHA-256 resmi.")
                tmp.replace(tujuan)
                return tujuan
            except (OSError, ValueError, http.client.HTTPException) as exc:
                errors.append(f"{source.hostname}: {exc}")
    raise ValueError(f"Gagal memperoleh {tujuan.name}. " + " | ".join(errors))
