# HBA Hub — Automated Development Synchronisation & Windows Security Testing Workflow

## 1. Synchronisation Architecture

```
  Google AI Studio (Authoring / Stage work)
        │
        │  Push ONLY to dedicated dev branch (e.g. dev/hba-hub-sync)
        │  NEVER force-push · NEVER overwrite main · NEVER deploy Firebase
        ▼
  GitHub (Ardent288 / Hospitality-Business-Assist-HUB2)
   ├── main                 (protected baseline; PR-only after verification)
   └── dev/hba-hub-sync     (dedicated AI Studio <-> Windows dev branch)
        │
        │  scripts\sync-and-test.ps1 (fetch + fast-forward only)
        │  Refuses dirty working trees · Never resets/overwrites local work
        ▼
  Windows 11 Dev Checkout
  C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev
   ├── Synthetic Firebase Emulators ONLY (127.0.0.1, demo-hba-hub-rules & demo-hba-capture)
   └── verification-reports\hba-hub-verification-YYYY-MM-DD_HHMMSS.{md,log} (gitignored)
```

### Core Safety Rules
- **Dedicated Development Branch Only**: Routine AI Studio ↔ Windows synchronisation targets `dev/hba-hub-sync` (never `main`).
- **Preserve Git History**: Always use normal commits and fast-forward merges (`git merge --ff-only`). Never force-push (`--force` / `--force-with-lease`) or `git reset --hard`.
- **Never Publish Credentials**: `.env*` (except `.env.example`), `/data/`, `/backups/`, `/capture-media/`, `*.zip`, and `/verification-reports/` remain excluded via `.gitignore`. Never embed PATs, service-account keys, or Firebase tokens in scripts or commits.
- **No Production Firebase Actions**: Local verification uses synthetic loopback emulators (`127.0.0.1`) and `demo-*` project IDs only. `firebase deploy` is never executed by automation.

---

## 2. One-Time Safe Bootstrap (Consolidating the Two Existing Windows Folders)

Current Windows folders:
- **Existing Git repository (older code, preserves Git history)**:
  `C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev`
- **Latest exported code (not a Git repository)**:
  `C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-main`

### Path A (Preferred) — Connect Google AI Studio Directly to GitHub
1. In Google AI Studio, open the **GitHub** integration panel and connect to your `Ardent288` HBA Hub repository (`Hospitality-Business-Assist-HUB2`).
2. Push the current AI Studio Stage 8C.1A.1 workspace to a **new or dedicated development branch** (`dev/hba-hub-sync`) — **do NOT overwrite `main`**.
3. On Windows 11, run `scripts\sync-and-test.ps1` inside `Hospitality-Business-Assist-HUB2-Dev`:
   ```powershell
   cd C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev
   git fetch origin dev/hba-hub-sync
   git checkout -b dev/hba-hub-sync --track origin/dev/hba-hub-sync
   powershell -ExecutionPolicy Bypass -File .\scripts\sync-and-test.ps1 -Branch dev/hba-hub-sync
   ```
4. Once `Hospitality-Business-Assist-HUB2-Dev` is synced on `dev/hba-hub-sync`, archive or retire the non-Git `Hospitality-Business-Assist-HUB2-main` folder so you have a single Git-tracked working directory.

### Path B (Fallback) — One-Time Manual Bootstrap via Your Local Windows Repo
Use this only if AI Studio cannot push directly to a non-`main` branch yet:

```powershell
# 1. Inspect your existing Git repository (do not overwrite main)
cd C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev
git remote -v
git branch -a
git status

# 2. Ensure the working tree is clean, then create a dedicated dev branch from main
git fetch origin
git checkout main
git pull --ff-only origin main
git checkout -b dev/hba-hub-sync

# 3. Copy latest exported source files into the dev branch WITHOUT touching .git, node_modules, or secrets
robocopy "C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-main" `
         "C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev" `
         /E /XD .git node_modules dist dev-dist data backups capture-media verification-reports `
         /XF .env .env.local .env.production *.zip *.log

# 4. Review changes carefully — confirm no secrets/credentials are staged
git status
git diff --stat

# 5. Commit normally on the development branch and push WITHOUT --force
git add -A
git commit -m "Sync HBA Hub Stage 8C.1A.1 security corrections and Windows verification automation"
git push -u origin dev/hba-hub-sync
```

> **Note on OneDrive Folders**: Because `C:\Users\phils\OneDrive\Development\...` is inside OneDrive, Windows OneDrive sync can occasionally lock `.git\index.lock` or slow `npm ci` inside `node_modules`. If you encounter file-locking errors, either pause OneDrive during builds/tests or keep a clean clone outside OneDrive (e.g. `C:\dev\Hospitality-Business-Assist-HUB2-Dev`).

---

## 3. Repeatable Daily Workflow (After Bootstrap)

Whenever new changes are pushed from AI Studio to `dev/hba-hub-sync`:

```powershell
cd C:\Users\phils\OneDrive\Development\Hospitality-Business-Assist-HUB2-Dev
powershell -ExecutionPolicy Bypass -File .\scripts\sync-and-test.ps1 -Branch dev/hba-hub-sync
```

Optional flags:
- `-ExpectedCommit <sha>`: Fails unless the synced `HEAD` matches the exact commit SHA (or prefix).
- `-SkipFetch`: Runs the full verification suite against the currently checked-out clean branch without contacting GitHub.
- `-ExpectedOwner Ardent288`: Validates `origin` belongs to the expected GitHub account (default: `Ardent288`).

Outputs:
- Dated Markdown summary report: `verification-reports\hba-hub-verification-YYYY-MM-DD_HHMMSS.md`
- Full console transcript log: `verification-reports\hba-hub-verification-YYYY-MM-DD_HHMMSS.log`

---

## 4. Promoting to `main` (Controlled Manual Step Only)
1. Confirm `scripts\sync-and-test.ps1` exits with code `0` and all mandatory suites pass.
2. Open a Pull Request on GitHub from `dev/hba-hub-sync` → `main` and attach or reference the dated verification report.
3. Never auto-merge or auto-deploy Firebase rules; Firestore rules deployment remains a separate administrator-approved step.
