# Open Attendance System

A self-hosted attendance and workforce management application for small organisations. This community edition is adapted from an actively developed internal attendance project, and is intended as a starting point for organisations that want to maintain their own attendance records.

## Features

- Employee self-registration and administrator approval.
- GPS-based attendance locations and radius checks.
- Optional break tracking, shift management, attendance logs and export.
- Multiple employment/placement units, role-based administration and audit logs.
- Employee leave, announcements and HR records.
- Local 1:1 face matching with encrypted biometric templates; a separate Python service uses OpenCV YuNet and SFace.
- Native Ubuntu systemd deployment and backup tooling.

The user interface is currently Indonesian, and reporting uses UTC+8 (WITA).

## Quick start (Ubuntu server)

Supported deployment targets: Ubuntu Server 24.04 LTS and 26.04 LTS, x86_64 or ARM64. Use a **fresh test server** for the first installation. The installer requires root, systemd, and outbound access for verified runtime and dependency downloads.

```bash
sudo bash install.sh
systemctl is-active openattendance-web.service openattendance-wajah.service
curl --fail http://127.0.0.1:3180/ -o /dev/null
```

The installer prompts for a new company, office coordinates and two administrator accounts. **No default credentials, existing employee data, production database, private keys, credentials, or face images are included.** Web binds to loopback by default. For local testing on your workstation use a secure SSH port forward:

```bash
ssh -L 3180:127.0.0.1:3180 user@your-server
```

Then open http://localhost:3180. For remote camera/GPS access, deploy a properly secured HTTPS reverse proxy. Do not expose the internal face service (port 18765) publicly.

## Local web development

Requires Node.js 22.13+ and Python 3.12+.

```bash
python3 tools/prepare-release.py --empty --out app/data
python3 tools/prepare-release.py --activate app/data
cd app
npm start
```

Open http://localhost:3180. The full face service requires the model files and Python packages; use the Ubuntu installer or inspect `tools/setup-wajah.py`. Face-dependent operations fail closed when it is unavailable.

## Tests

Run from the repository root:

```bash
python3 tests/smoke.py
```

The smoke test creates temporary synthetic users and keys, starts the web server, checks an unauthenticated response, login, session and logout, and deletes its temporary data afterwards. It does not test face model inference, network deployment, or production scalability.

## Privacy and limitations

- This is an early community release, **not independently security audited**. Test and review before deploying for real employees.
- Face matching is passive 1:1 comparison, not a validated presentation attack detection or liveness system. GPS measurements do not prove the person is physically present.
- Biometric and HR information are sensitive. Collect only what is necessary, follow applicable requirements, restrict access, encrypt backups, and establish retention and deletion policies.
- Keep installation data and encryption keys outside source control. A backup must preserve the database, related keys and attachments as a consistent set.
- Downloaded runtimes, models, and Python packages retain their own licenses. No external binaries, model weights or recordings are distributed in this repository.

## Roadmap

- Configurable timezone and multilingual interface.
- More automated tests for access control, enrollment and report exports.
- Independent security review and documented backup/restore exercises.
- Usability and accessibility improvements; deployment examples.

Contributions and issue reports are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Source code: MIT license. See [LICENSE](LICENSE).
