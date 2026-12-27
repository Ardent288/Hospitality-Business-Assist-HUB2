<#
.SYNOPSIS
  HBA Hub Stage 8C.1A - Windows 11 Local Firebase Emulator Security Verification Runner

.DESCRIPTION
  Runs local-only Firestore Rules static lint, canonical contract tests, Stage 8B/8C.1/8C.1A
  security regression tests, and Firebase Emulator security rule suites (Hub + Capture)
  against an existing local HBA Hub repository checkout.

  SAFETY GUARANTEES:
  - Operates strictly against local loopback emulators (127.0.0.1) with demo-* project IDs.
  - Refuses to run if production project IDs (ffjrthyf, gen-lang-client-0738554975) or
    FIREBASE_TOKEN are detected in the environment.
  - NEVER runs firebase deploy, NEVER modifies live Firebase data, and NEVER prompts for credentials.

.PARAMETER RepoRoot
  Path to your local HBA Hub repository checkout (containing package.json and node_modules).
  Defaults to the current working directory, or the parent directory if run from an extracted kit folder inside the repo.

.PARAMETER SyncKitToRepo
  Optional switch. If your local checkout has older copies of the Stage 8C.1A kit files,
  pass -SyncKitToRepo to copy the verified kit files into -RepoRoot before running tests.
  Without this switch, the script will NOT modify files in -RepoRoot and will warn/fail if
  firestore.rules or emulator-tests/hub-firestore-rules.test.ts do not match the kit manifest.

.PARAMETER SkipChecksums
  Optional switch to bypass SHA256-MANIFEST.txt verification.
#>

[CmdletBinding()]
param(
  [string]$RepoRoot = "",
  [switch]$SyncKitToRepo,
  [switch]$SkipChecksums
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$KitDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"

function Write-Section {
  param([string]$Title)
  Write-Host ""
  Write-Host ("=" * 72) -ForegroundColor Cyan
  Write-Host "  $Title" -ForegroundColor Cyan
  Write-Host ("=" * 72) -ForegroundColor Cyan
}

function Write-Pass {
  param([string]$Message)
  Write-Host "[PASS] $Message" -ForegroundColor Green
}

function Write-Fail {
  param([string]$Message)
  Write-Host "[FAIL] $Message" -ForegroundColor Red
}

function Write-Warn {
  param([string]$Message)
  Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

function Resolve-RepoRoot {
  param([string]$ExplicitRoot, [string]$ScriptDir)
  $candidates = @()
  if (-not [string]::IsNullOrWhiteSpace($ExplicitRoot)) {
    $candidates += $ExplicitRoot
  } else {
    $candidates += (Get-Location).Path
    $candidates += $ScriptDir
    $candidates += (Split-Path -Parent $ScriptDir)
    $candidates += (Split-Path -Parent (Split-Path -Parent $ScriptDir))
  }

  foreach ($candidate in $candidates) {
    if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    $resolved = (Resolve-Path -LiteralPath $candidate).Path
    $pkg = Join-Path $resolved "package.json"
    $svc = Join-Path $resolved "src\services\firebaseCloudService.ts"
    if ((Test-Path -LiteralPath $pkg) -and (Test-Path -LiteralPath $svc)) {
      return $resolved
    }
  }

  throw @"
Could not locate a local HBA Hub repository checkout.
This test kit is NOT a standalone application; it runs against an existing local HBA Hub checkout containing package.json, src/, server/, and node_modules/.
Re-run with:
  powershell -ExecutionPolicy Bypass -File .\run-security-tests.ps1 -RepoRoot "C:\path\to\hba-hub"
"@
}

function Get-LowerSha256 {
  param([string]$FilePath)
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $FilePath).Hash.ToLowerInvariant()
}

function Test-CommandExists {
  param([string]$CommandName)
  return $null -ne (Get-Command $CommandName -ErrorAction SilentlyContinue)
}

function Invoke-NativeCapture {
  param(
    [string]$Executable,
    [string[]]$Arguments
  )
  # Temporarily relax ErrorActionPreference so native commands that write version info to stderr (e.g. java -version) do not throw terminating errors.
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & $Executable @Arguments 2>&1 | Out-String
    $exitCode = $LASTEXITCODE
    return @{
      ExitCode = $exitCode
      Output   = $output.Trim()
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

$ResolvedRepoRoot = Resolve-RepoRoot -ExplicitRoot $RepoRoot -ScriptDir $KitDir
$LogPath = Join-Path $ResolvedRepoRoot "stage8c1a-windows-verification-$Timestamp.log"

Start-Transcript -Path $LogPath -Force | Out-Null

$StepResults = New-Object System.Collections.Generic.List[object]
$OverallFailed = $false

try {
  Write-Section "HBA HUB STAGE 8C.1A - WINDOWS 11 EMULATOR VERIFICATION"
  Write-Host "Timestamp      : $Timestamp"
  Write-Host "Kit Directory  : $KitDir"
  Write-Host "HBA Hub Repo   : $ResolvedRepoRoot"
  Write-Host "Log File       : $LogPath"
  Write-Host "SyncKitToRepo  : $SyncKitToRepo"

  # ---------------------------------------------------------------------------
  # 1. SAFETY GUARDS: FORBID PRODUCTION TARGETS & CREDENTIALS
  # ---------------------------------------------------------------------------
  Write-Section "1. Emulator-Only Safety Guards"

  $ForbiddenProjects = @("ffjrthyf", "gen-lang-client-0738554975")
  $EnvProjectVars = @("FIREBASE_PROJECT", "GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "VITE_FIREBASE_PROJECT_ID")
  foreach ($varName in $EnvProjectVars) {
    $val = [Environment]::GetEnvironmentVariable($varName)
    if (-not [string]::IsNullOrWhiteSpace($val)) {
      foreach ($forbidden in $ForbiddenProjects) {
        if ($val -like "*$forbidden*") {
          throw "SAFETY ABORT: Environment variable $varName references production Firebase project '$forbidden'. Unset it before running local emulator tests."
        }
      }
    }
  }

  if (-not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable("FIREBASE_TOKEN"))) {
    throw "SAFETY ABORT: FIREBASE_TOKEN is set in this shell. Unset FIREBASE_TOKEN so emulator verification cannot authenticate to live Firebase."
  }
  Write-Pass "No production Firebase project variables or FIREBASE_TOKEN detected."

  # ---------------------------------------------------------------------------
  # 2. OPTIONAL KIT CHECKSUM VERIFICATION & SYNC CHECK
  # ---------------------------------------------------------------------------
  Write-Section "2. Kit Manifest & Repository File Alignment"

  $ManifestPath = Join-Path $KitDir "SHA256-MANIFEST.txt"
  $KitRepoFiles = @(
    "firestore.rules",
    "security/capture.firestore.rules",
    "security/capture.storage.rules",
    "firebase.hub-rules-test.json",
    "firebase.capture-test.json",
    "vitest.hub-rules.config.ts",
    "vitest.capture-rules.config.ts",
    "eslint.config.mjs",
    "emulator-tests/hub-firestore-rules.test.ts",
    "emulator-tests/capture-rules.test.ts",
    "emulator-tests/capture-identity.test.ts",
    "emulator-tests/capture-authorization-http.test.ts",
    "emulator-tests/capture-queue.test.ts",
    "tests/hba-stage8c1a-security-regression.test.ts",
    "tests/hba-stage8c1-security-transport.test.ts",
    "src/services/firebaseCloudService.ts"
  )

  if ((-not $SkipChecksums) -and (Test-Path -LiteralPath $ManifestPath)) {
    $manifestLines = Get-Content -LiteralPath $ManifestPath | Where-Object {
      -not [string]::IsNullOrWhiteSpace($_) -and -not $_.TrimStart().StartsWith("#")
    }
    foreach ($line in $manifestLines) {
      if ($line -match "^([0-9a-fA-F]{64})\s+\*?(.+)$") {
        $expectedHash = $matches[1].ToLowerInvariant()
        $relPath = $matches[2].Trim()
        $kitFilePath = Join-Path $KitDir ($relPath -replace "/", "\")
        if (-not (Test-Path -LiteralPath $kitFilePath)) {
          throw "Kit integrity check failed: missing file '$relPath' in $KitDir"
        }
        $actualHash = Get-LowerSha256 -FilePath $kitFilePath
        if ($actualHash -ne $expectedHash) {
          throw "Kit integrity check failed: SHA-256 mismatch for '$relPath' (expected $expectedHash, got $actualHash)"
        }
      }
    }
    Write-Pass "Verified all kit files against SHA256-MANIFEST.txt."
  } else {
    Write-Warn "Skipping kit SHA256-MANIFEST.txt verification (manifest absent or -SkipChecksums passed)."
  }

  $HasKitPayload = Test-Path -LiteralPath (Join-Path $KitDir "firestore.rules")
  if ($HasKitPayload) {
    foreach ($relPath in $KitRepoFiles) {
      $kitFile = Join-Path $KitDir ($relPath -replace "/", "\")
      $repoFile = Join-Path $ResolvedRepoRoot ($relPath -replace "/", "\")
      if (-not (Test-Path -LiteralPath $kitFile)) { continue }

      if ($SyncKitToRepo) {
        $repoDir = Split-Path -Parent $repoFile
        if (-not (Test-Path -LiteralPath $repoDir)) {
          New-Item -ItemType Directory -Path $repoDir -Force | Out-Null
        }
        Copy-Item -LiteralPath $kitFile -Destination $repoFile -Force
      } else {
        if (-not (Test-Path -LiteralPath $repoFile)) {
          throw "Repository is missing required Stage 8C.1A file '$relPath'. Pull the Stage 8C.1A commit or re-run with -SyncKitToRepo."
        }
        $kitHash = Get-LowerSha256 -FilePath $kitFile
        $repoHash = Get-LowerSha256 -FilePath $repoFile
        if ($kitHash -ne $repoHash) {
          throw "Repository file '$relPath' does not match the Stage 8C.1A kit version. Pull the Stage 8C.1A changes or re-run with -SyncKitToRepo."
        }
      }
    }
    if ($SyncKitToRepo) {
      Write-Pass "Synced verified Stage 8C.1A kit files into $ResolvedRepoRoot."
    } else {
      Write-Pass "Repository Stage 8C.1A security rules, configs, and test files match the kit."
    }
  }

  # ---------------------------------------------------------------------------
  # 3. VERIFY EXPECTED FILES & EMULATOR LOOPBACK CONFIGS
  # ---------------------------------------------------------------------------
  Write-Section "3. Repository Files & Loopback Emulator Verification"

  $RequiredRepoFiles = @(
    "package.json",
    "firestore.rules",
    "security/capture.firestore.rules",
    "security/capture.storage.rules",
    "firebase.hub-rules-test.json",
    "firebase.capture-test.json",
    "vitest.hub-rules.config.ts",
    "vitest.capture-rules.config.ts",
    "eslint.config.mjs",
    "emulator-tests/hub-firestore-rules.test.ts",
    "tests/hba-stage8c1a-security-regression.test.ts",
    "packages/hba-integration-contract/package.json"
  )

  foreach ($relPath in $RequiredRepoFiles) {
    $fullPath = Join-Path $ResolvedRepoRoot ($relPath -replace "/", "\")
    if (-not (Test-Path -LiteralPath $fullPath)) {
      throw "Missing required repository file: $relPath"
    }
  }
  Write-Pass "All required HBA Hub Stage 8C.1A files are present."

  foreach ($cfgRel in @("firebase.hub-rules-test.json", "firebase.capture-test.json")) {
    $cfgPath = Join-Path $ResolvedRepoRoot $cfgRel
    $cfgJson = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
    foreach ($emuName in @("firestore", "auth", "storage")) {
      $prop = $cfgJson.emulators.PSObject.Properties[$emuName]
      if ($null -ne $prop) {
        $emuHost = [string]$prop.Value.host
        if ($emuHost -notin @("127.0.0.1", "localhost")) {
          throw "SAFETY ABORT: $cfgRel emulator '$emuName' host '$emuHost' is not loopback (127.0.0.1/localhost)."
        }
      }
    }
  }
  Write-Pass "Verified firebase.hub-rules-test.json and firebase.capture-test.json bind strictly to 127.0.0.1."

  # ---------------------------------------------------------------------------
  # 4. CHECK PREREQUISITES (NODE, NPM, JAVA, NODE_MODULES, FIREBASE CLI)
  # ---------------------------------------------------------------------------
  Write-Section "4. Windows 11 Prerequisite Checks"

  if (-not (Test-CommandExists "node")) {
    throw "Node.js was not found in PATH. Install Node.js 20 LTS or 22 LTS and restart PowerShell."
  }
  $nodeRes = Invoke-NativeCapture -Executable "node" -Arguments @("--version")
  if ($nodeRes.ExitCode -ne 0) { throw "Failed to query Node.js version." }
  $nodeMajor = [int](($nodeRes.Output -replace "^v", "").Split(".")[0])
  if ($nodeMajor -lt 20) {
    throw "Node.js $($nodeRes.Output) is too old. Install Node.js 20 LTS or 22 LTS."
  }
  Write-Pass "Node.js detected: $($nodeRes.Output)"

  if (-not (Test-CommandExists "npm")) {
    throw "npm was not found in PATH."
  }
  $npmRes = Invoke-NativeCapture -Executable "npm" -Arguments @("--version")
  Write-Pass "npm detected: $($npmRes.Output)"

  if (-not (Test-CommandExists "java")) {
    throw "Java (JDK) was not found in PATH. Install Eclipse Temurin JDK 21 LTS (x64 Windows) with 'Add to PATH' and 'Set JAVA_HOME', then open a new PowerShell window."
  }
  $javaRes = Invoke-NativeCapture -Executable "java" -Arguments @("-version")
  if ($javaRes.ExitCode -ne 0) {
    throw "java -version failed (exit $($javaRes.ExitCode)): $($javaRes.Output)"
  }
  $javaFirstLine = ($javaRes.Output -split "`r?`n")[0]
  if ($javaFirstLine -match '"(\d+)') {
    $javaMajor = [int]$matches[1]
    if ($javaMajor -lt 17) {
      throw "Java $javaMajor is too old for Firebase CLI 15 emulators. Install JDK 21 LTS."
    }
  }
  Write-Pass "Java detected: $javaFirstLine"

  $nodeModulesRules = Join-Path $ResolvedRepoRoot "node_modules\@firebase\rules-unit-testing"
  $nodeModulesVitest = Join-Path $ResolvedRepoRoot "node_modules\vitest"
  if (-not ((Test-Path -LiteralPath $nodeModulesRules) -and (Test-Path -LiteralPath $nodeModulesVitest))) {
    throw "Required node_modules are missing in $ResolvedRepoRoot. Run 'npm ci' (or 'npm install') in $ResolvedRepoRoot first."
  }
  Write-Pass "node_modules dependencies (@firebase/rules-unit-testing, vitest) are installed."

  Push-Location $ResolvedRepoRoot
  try {
    $fbRes = Invoke-NativeCapture -Executable "npx" -Arguments @("--yes", "firebase-tools@15", "--version")
    if ($fbRes.ExitCode -ne 0) {
      throw "Failed to invoke firebase-tools@15 via npx: $($fbRes.Output)"
    }
    Write-Pass "Firebase CLI detected via npx: $($fbRes.Output)"

    # -------------------------------------------------------------------------
    # 5. EXECUTE SECURITY VERIFICATION SUITES
    # -------------------------------------------------------------------------
    $Suites = @(
      @{
        Name = "Firestore Rules ESLint Check"
        Cmd  = "npx"
        Args = @("eslint", "firestore.rules")
      },
      @{
        Name = "Canonical Shared Contract Tests (@hba/integration-contract@1.0.0)"
        Cmd  = "npm"
        Args = @("run", "test:contract")
      },
      @{
        Name = "Stage 8B / 8C.1 / 8C.1A Local Security & Adapter Regression Tests"
        Cmd  = "npx"
        Args = @(
          "vitest", "run",
          "tests/hba-stage8c1a-security-regression.test.ts",
          "tests/hba-stage8c1-security-transport.test.ts",
          "tests/hba-stage8b-contract-adoption.test.ts",
          "tests/hba-stage8b-adapter-transport.test.ts"
        )
      },
      @{
        Name = "HBA Hub Firestore Emulator Security Rules Suite (Groups A, B, C, D)"
        Cmd  = "npm"
        Args = @("run", "test:hub-rules")
      },
      @{
        Name = "HBA Capture Firebase Emulator Security Rules Suite"
        Cmd  = "npm"
        Args = @("run", "test:capture-rules")
      },
      @{
        Name = "TypeScript Strict Check (npm run lint)"
        Cmd  = "npm"
        Args = @("run", "lint")
      }
    )

    foreach ($suite in $Suites) {
      Write-Section "RUN: $($suite.Name)"
      Write-Host "Command: $($suite.Cmd) $($suite.Args -join ' ')"
      $sw = [System.Diagnostics.Stopwatch]::StartNew()

      $prevPref = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        & $suite.Cmd @($suite.Args)
        $code = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevPref
      }

      $sw.Stop()
      $elapsed = "{0:N1}s" -f $sw.Elapsed.TotalSeconds

      if ($code -eq 0) {
        Write-Pass "$($suite.Name) PASSED ($elapsed)"
        $StepResults.Add([PSCustomObject]@{
          Suite    = $suite.Name
          Status   = "PASSED"
          ExitCode = $code
          Duration = $elapsed
        })
      } else {
        Write-Fail "$($suite.Name) FAILED (exit code $code, $elapsed)"
        $OverallFailed = $true
        $StepResults.Add([PSCustomObject]@{
          Suite    = $suite.Name
          Status   = "FAILED"
          ExitCode = $code
          Duration = $elapsed
        })
      }
    }
  } finally {
    Pop-Location
  }

  # ---------------------------------------------------------------------------
  # 6. FINAL SUMMARY
  # ---------------------------------------------------------------------------
  Write-Section "STAGE 8C.1A WINDOWS EMULATOR VERIFICATION SUMMARY"
  $StepResults | Format-Table -AutoSize

  $PassedCount = @($StepResults | Where-Object { $_.Status -eq "PASSED" }).Count
  $FailedCount = @($StepResults | Where-Object { $_.Status -eq "FAILED" }).Count
  Write-Host "Total Suites : $($StepResults.Count) | Passed : $PassedCount | Failed : $FailedCount"
  Write-Host "Log saved to : $LogPath"
  Write-Host "Production   : UNTOUCHED (local loopback emulators only; no rules deployed)"

  if ($OverallFailed) {
    Write-Fail "ONE OR MORE SUITES FAILED. Do NOT deploy firestore.rules until all failures are resolved."
    exit 1
  } else {
    Write-Pass "ALL STAGE 8C.1A WINDOWS EMULATOR SECURITY SUITES PASSED."
    Write-Host "Next step: Review the log and provide administrator approval before deploying firestore.rules to production."
    exit 0
  }
} finally {
  Stop-Transcript | Out-Null
}
