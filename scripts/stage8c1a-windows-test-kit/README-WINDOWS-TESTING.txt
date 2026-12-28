========================================================================
HBA HUB - STAGE 8C.1A / 8C.1A.1 WINDOWS 11 EMULATOR VERIFICATION KIT
========================================================================

Archive: hba-hub-stage8c1a-security-test-kit.zip
Purpose: Run the HBA Hub Stage 8C.1A + Stage 8C.1A.1 Firestore security
         rules regression tests locally on Windows 11 using the official
         Firebase Emulators (Auth, Firestore, Storage).

STAGE 8C.1A.1 UPDATE INCLUDED
-----------------------------
This updated archive includes the Stage 8C.1A.1 correction to
firestore.rules resolving the 1,000-expression evaluation limit failure on
operationalSnapshots updates (Test Group B2), plus expanded test B3
verifying snapshot immutability, field/size bounds, nested sample checks,
role isolation, and max-capacity large snapshots (400 guests, 150
arrivals, 150 departures).

IMPORTANT: If your local checkout still contains the earlier Stage 8C.1A
files, run run-security-tests.ps1 with -SyncKitToRepo so the updated
Stage 8C.1A.1 firestore.rules and test files are copied into your checkout
before execution (otherwise the runner detects the hash mismatch and
refuses to test stale rules).

IMPORTANT - HOW THIS PACKAGE WORKS
----------------------------------
This package is NOT a standalone application.
It operates against your existing local HBA Hub repository checkout
(which contains package.json, src/, server/, packages/, and node_modules/).

SAFETY GUARANTEES
-----------------
- Uses ONLY local loopback emulators (127.0.0.1) with demo project IDs:
    * demo-hba-hub-rules (Firestore 127.0.0.1:8188, Auth 127.0.0.1:9100)
    * demo-hba-capture   (Firestore 127.0.0.1:8187, Storage 127.0.0.1:9297,
                          Auth 127.0.0.1:9099)
- NEVER connects to production Firebase project "ffjrthyf" or Maintenance
  Studio project "gen-lang-client-0738554975".
- NEVER runs "firebase deploy".
- NEVER modifies live Firebase data or requests passwords/tokens.
- Aborts automatically if FIREBASE_TOKEN or production project environment
  variables are set in your PowerShell session.


1. WINDOWS 11 PREREQUISITES
---------------------------
Install the following tools before running the suite:

A) Node.js 20 LTS or 22 LTS (x64 Windows)
   - https://nodejs.org/
   - Recommended: Node.js 22.x LTS

B) Java Development Kit (JDK) 21 LTS (x64 Windows)
   - Required by Firebase Firestore Emulator (Java 17+ minimum; JDK 21 LTS recommended).
   - Recommended distribution: Eclipse Temurin JDK 21 LTS (Adoptium):
     https://adoptium.net/temurin/releases/?version=21
   - During installation, enable:
       [x] Add to PATH
       [x] Set JAVA_HOME variable

C) Firebase CLI v15
   - No global install is required; package.json invokes:
     npx --yes firebase-tools@15
   - First execution downloads the Firebase Emulator JARs once to your local cache.

After installing Node.js and Java, open a NEW PowerShell window and verify:

  node --version
  npm --version
  java -version
  npx --yes firebase-tools@15 --version


2. VERIFY ARCHIVE INTEGRITY (RECOMMENDED)
-----------------------------------------
In PowerShell, verify the SHA-256 hash of the ZIP archive against the
Stage 8C.1A.1 Completion Report:

  Get-FileHash -Algorithm SHA256 .\hba-hub-stage8c1a-security-test-kit.zip


3. PREPARE YOUR LOCAL HBA HUB CHECKOUT
--------------------------------------
Open PowerShell in your local HBA Hub repository folder (example: C:\dev\hba-hub):

  cd C:\dev\hba-hub
  npm ci

(If package-lock.json is not present in your checkout, run `npm install`.)

Extract `hba-hub-stage8c1a-security-test-kit.zip` into a temporary folder,
for example:

  C:\temp\stage8c1a-kit


4. RUN THE SECURITY VERIFICATION SUITE
--------------------------------------
Case A - Your local HBA Hub checkout already has the Stage 8C.1A.1 files:

  powershell -ExecutionPolicy Bypass -File C:\temp\stage8c1a-kit\run-security-tests.ps1 -RepoRoot C:\dev\hba-hub

Case B - Your local HBA Hub checkout is on an earlier commit (including
         pre-8C.1A.1) and you want the runner to copy the verified
         Stage 8C.1A.1 rules, configs, and test files from the kit into
         your local checkout before testing:

  powershell -ExecutionPolicy Bypass -File C:\temp\stage8c1a-kit\run-security-tests.ps1 -RepoRoot C:\dev\hba-hub -SyncKitToRepo

What the runner executes (in order):
  1. Kit SHA256-MANIFEST.txt integrity check & loopback-only safety check
  2. npx eslint firestore.rules
  3. npm run test:contract
  4. npx vitest run tests/hba-stage8c1a-security-regression.test.ts
                    tests/hba-stage8c1-security-transport.test.ts
                    tests/hba-stage8b-contract-adoption.test.ts
                    tests/hba-stage8b-adapter-transport.test.ts
  5. npm run test:hub-rules
     (Runs emulator-tests/hub-firestore-rules.test.ts — 9 tests total:
        - Test Group A (A1, A2): Finding A - Uninvited Self-Provisioning Prevention
        - Test Group B (B1, B2, B3): Finding B - Read-Only Viewer Write Prevention &
          Stage 8C.1A.1 Operational Snapshot Immutability, Schema, & Large-Snapshot Limits
        - Test Group C (C1): Finding C - Audit Log Integrity & Abuse Prevention
        - Test Group D (D1, D2, D3): Baseline Security Regression)
  6. npm run test:capture-rules
     (Runs emulator-tests/capture-*.test.ts against security/capture.firestore.rules
      and security/capture.storage.rules)
  7. npm run lint (tsc --noEmit)


5. OPTIONAL INDIVIDUAL COMMANDS (MANUAL EXECUTION)
--------------------------------------------------
If you need to re-run just the HBA Hub Firestore Emulator suite manually
from inside your HBA Hub repository folder:

  npm run test:hub-rules

To re-run just the Capture Emulator suite:

  npm run test:capture-rules

To re-run Firestore Rules ESLint validation:

  npx eslint firestore.rules


6. INTERPRETING RESULTS & REPORTING BACK
----------------------------------------
- The runner saves a complete timestamped log in your repository root:
    stage8c1a-windows-verification-YYYYMMDD-HHMMSS.log
- Exit code 0 means ALL 6 suites passed.
- Exit code 1 means one or more suites failed. Review the log output and
  DO NOT deploy firestore.rules until all failures are resolved.
- Share or archive `stage8c1a-windows-verification-*.log` as verification
  evidence for Stage 8C.1A sign-off before any administrator-approved
  Firestore rules deployment.


7. TROUBLESHOOTING
------------------
- "java is not recognized":
  Confirm JDK 21 is installed and you opened a NEW PowerShell window after installation.
- Windows Defender Firewall prompt on first run:
  Allow Java / Node access on Private networks only (localhost loopback).
- Port already in use (8187, 8188, 9099, 9100, 9297):
  Stop any previously running Firebase emulators or Java processes and re-run.
- ExecutionPolicy error:
  Always invoke via `powershell -ExecutionPolicy Bypass -File ...`.
========================================================================
