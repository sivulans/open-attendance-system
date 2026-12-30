"""Start an isolated web server with generated credentials, never production data."""
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import hashlib

ROOT = Path(__file__).resolve().parents[1]

def get_free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

def main():
    with tempfile.TemporaryDirectory() as directory:
        temp = Path(directory)
        app = temp / "app"
        shutil.copytree(ROOT / "app", app, ignore=shutil.ignore_patterns("data", "__pycache__", "node_modules"))
        spec = importlib.util.spec_from_file_location("prepare_release", ROOT / "tools" / "prepare-release.py")
        seed = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(seed)
        values = iter(["Synthetic Organisation", "TEST", "0", "0", "50",
                       "Synthetic Admin", "testadmin", "Synthetic Director", "testdirector"])
        password = secrets.token_urlsafe(24) + "A1"
        def test_hash(_):
            salt = secrets.token_hex(16)
            value = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
            return salt + ":" + value.hex()
        seed.ask = lambda *args: next(values)
        seed.new_hash = test_hash
        seed.prepare(None, app / "data")
        seed.activate(app / "data")
        port = get_free_port()
        base = f"http://127.0.0.1:{port}"
        env = dict(os.environ, PORT=str(port), HOST="127.0.0.1", OPENATTENDANCE_FACE_PORT=str(get_free_port()))
        with (temp / "web.log").open("w+") as logs:
            proc = subprocess.Popen(["node", "--experimental-sqlite", "server.js"], cwd=app,
                                    env=env, stdout=logs, stderr=subprocess.STDOUT)
            try:
                def call(path, body=None, cookie=None):
                    headers = {}
                    if body is not None:
                        headers["Content-Type"] = "application/json"
                    if cookie:
                        headers["Cookie"] = cookie
                    req = urllib.request.Request(base+path, data=json.dumps(body).encode() if body is not None else None, headers=headers)
                    try:
                        with urllib.request.urlopen(req, timeout=3) as reply:
                            return reply.status, reply.headers, reply.read()
                    except urllib.error.HTTPError as reply:
                        return reply.code, reply.headers, reply.read()
                for _ in range(50):
                    try:
                        if call("/")[0] == 200:
                            break
                    except OSError:
                        pass
                    if proc.poll() is not None:
                        raise RuntimeError("Server exited during startup")
                    time.sleep(.1)
                else:
                    raise RuntimeError("Server did not start")
                status, _, home = call("/")
                assert status == 200 and b"Open Attendance" in home
                assert call("/api/me")[0] == 401
                assert call("/api/login", {"company":"TEST","username":"testadmin","password":"wrong"})[0] == 401
                for username in ("testadmin", "testdirector"):
                    status, headers, data = call("/api/login", {"company":"TEST","username":username,"password":password})
                    assert status == 200, (status, data)
                    cookie = headers["Set-Cookie"].split(";")[0]
                    assert call("/api/me", cookie=cookie)[0] == 200
                    assert call("/api/logout", {}, cookie=cookie)[0] == 200
                    assert call("/api/me", cookie=cookie)[0] == 401
                for path in ("/app.js","/style.css","/openattendance-mobile-shortcut-v7_7_3.js"):
                    assert call(path)[0] == 200, path
                print("PASS: web startup, assets, auth rejection, login and logout for both roles")
            except BaseException:
                logs.seek(0)
                print(logs.read())
                raise
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()

if __name__ == "__main__":
    main()
