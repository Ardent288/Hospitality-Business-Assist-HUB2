<#
.SYNOPSIS
  HBA Hub — Automated Safe GitHub Synchronisation & Windows 11 Security Verification Runner

.DESCRIPTION
  Automates repeatable synchronisation from a dedicated GitHub development branch and runs the
  complete HBA Hub verification pipeline locally on Windows 11 using synthetic Firebase Emulators:
    1. Prerequisite checks (Git, Node.js >= 20, npm, Java >= 17, Firebase CLI v15)
    2. Repository identity & clean-working-tree enforcement (aborts if dirty)
    3. Safe fetch & fast-forward-only update on the configured development branch (never force-resets)
    4. Source revision & Stage 8C.1A.1 / contract / loopback safety verification
    5. Lockfile-aware dependency installation (npm ci when package-lock.json exists)
    6. Canonical shared contract tests (@hba/integration-contract@1.0.0)
    7. TypeScript strict type-checking (tsc --noEmit)
    8. Stage 8C.1A / 8C.1A.1 Firestore rules ESLint, static regression, and Hub Emulator suite
    9. Capture Firebase Emulator security rules suite
   10. Full existing Vitest regression test suite
   11. Production Vite build (npm run build)
   12. Dated Markdown verification report + full transcript saved under verification-reports/

  SAFETY GUARANTEES:
  - NEVER force-pushes, NEVER runs git reset --hard / git clean, NEVER overwrites local changes.
  - NEVER auto-updates main/master; targets a dedicated development branch only.
  - NEVER runs firebase deploy, NEVER modifies live Firestore data, NEVER prompts for credentials.
  - Aborts immediately if production Firebase project IDs (ffjrthyf, gen-lang-client-0738554975)
    or FIREBASE_TOKEN are present in the shell environment.

.PARAMETER RepoRoot
  Path to the local HBA Hub Git repository checkout.
  Defaults to the parent repository directory containing this script.

.PARAMETER Branch
  Dedicated remote development branch to fetch and fast-forward.
  Defaults to "dev/hba-hub-sync". Refuses "main" or "master".

.PARAMETER Remote
  Git remote name to fetch from. Defaults to "origin".

.PARAMETER ExpectedOwner
  Expected GitHub owner/account in the remote URL. Defaults to "Ardent288".

.PARAMETER ExpectedCommit
  Optional commit SHA (full 40-char or prefix >= 7 chars). If provided, aborts unless HEAD matches.

.PARAMETER SkipFetch
  Optional switch to skip git fetch/merge and run all verification suites on the current clean branch.
#>

[CmdletBinding()]
param(
  [string]$RepoRoot = "",
  [string]$Branch = "dev/hba-hub-sync",
  [string]$Remote = "origin",
  [string]$ExpectedOwner = "Ardent288",
  [string]$ExpectedCommit = "",
  [switch]$SkipFetch
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$StartTime = Get-Date
$DateSlug = $StartTime.ToString("yyyy-MM-dd_HHmmss")

function Write-Section {
  param([string]$Title)
  Write-Host ""
  Write-Host ("=" * 76) -ForegroundColor Cyan
  Write-Host "  $Title" -ForegroundColor Cyan
  Write-Host ("=" * 76) -ForegroundColor Cyan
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

function Test-CommandExists {
  param([string]$CommandName)
  return $null -ne (Get-Command $CommandName -ErrorAction SilentlyContinue)
}

function Invoke-NativeCapture {
  param(
    [string]$Executable,
    [string[]]$Arguments
  )
  # Relax ErrorActionPreference so native tools writing version info to stderr (e.g. java -version) do not terminate.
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

function Get-LowerSha256 {
  param([string]$FilePath)
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $FilePath).Hash.ToLowerInvariant()
}

function Resolve-TargetRepoRoot {
  param([string]$ExplicitRoot, [string]$ThisScriptDir)
  $candidates = @()
  if (-not [string]::IsNullOrWhiteSpace($ExplicitRoot)) {
    $candidates += $ExplicitRoot
  } else {
    $candidates += (Split-Path -Parent $ThisScriptDir)
    $candidates += (Get-Location).Path
  }

  foreach ($candidate in $candidates) {
    if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    $resolved = (Resolve-Path -LiteralPath $candidate).Path
    $pkg = Join-Path $resolved "package.json"
    $rules = Join-Path $resolved "firestore.rules"
    if ((Test-Path -LiteralPath $pkg) -and (Test-Path -LiteralPath $rules)) {
      return $resolved
    }
  }

  throw "Could not locate a valid HBA Hub repository root containing package.json and firestore.rules. Specify -RepoRoot explicitly."
}

$ResolvedRepoRoot = Resolve-TargetRepoRoot -ExplicitRoot $RepoRoot -ThisScriptDir $ScriptDir
$ReportDir = Join-Path $ResolvedRepoRoot "verification-reports"
if (-not (Test-Path -LiteralPath $ReportDir)) {
  New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null
}

$LogPath = Join-Path $ReportDir "hba-hub-verification-$DateSlug.log"
$ReportPath = Join-Path $ReportDir "hba-hub-verification-$DateSlug.md"

Start-Transcript -Path $LogPath -Force | Out-Null

$StepResults = New-Object System.Collections.Generic.List[object]
$OverallFailed = $false
$FatalError = ""
$GitVersion = "UNKNOWN"
$NodeVersion = "UNKNOWN"
$NpmVersion = "UNKNOWN"
$JavaVersion = "UNKNOWN"
$FirebaseCliVersion = "UNKNOWN"
$RemoteUrl = "UNKNOWN"
$ActiveBranch = "UNKNOWN"
$HeadCommit = "UNKNOWN"
$HeadSubject = "UNKNOWN"
$LockfileMode = "UNKNOWN"
$RulesSha256 = "UNKNOWN"
$HubTestsSha256 = "UNKNOWN"
$ContractVersion = "UNKNOWN"

try {
  Write-Section "HBA HUB — AUTOMATED SAFE SYNC & WINDOWS 11 SECURITY VERIFICATION"
  Write-Host "Started        : $($StartTime.ToString('yyyy-MM-dd HH:mm:ss zzz'))"
  Write-Host "Repository     : $ResolvedRepoRoot"
  Write-Host "Target Branch  : $Branch"
  Write-Host "Remote         : $Remote"
  Write-Host "Expected Owner : $ExpectedOwner"
  Write-Host "SkipFetch      : $SkipFetch"
  Write-Host "Report File    : $ReportPath"
  Write-Host "Transcript Log : $LogPath"

  # ---------------------------------------------------------------------------
  # 0. PRODUCTION FIREBASE SAFETY GUARDS
  # ---------------------------------------------------------------------------
  Write-Section "0. Production Firebase & Deployment Safety Guards"

  if (-not $SkipFetch -and ($Branch -in @("main", "master"))) {
    throw "SAFETY ABORT: Automated sync refuses protected branch '$Branch'. Use a dedicated development branch (e.g. 'dev/hba-hub-sync')."
  }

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
    throw "SAFETY ABORT: FIREBASE_TOKEN is set in this shell. Unset FIREBASE_TOKEN so verification cannot authenticate to live Firebase."
  }
  Write-Pass "Verified no production Firebase project env vars or FIREBASE_TOKEN are set."

  # ---------------------------------------------------------------------------
  # 1. VERIFY GIT, NODE.JS, NPM, JAVA, AND FIREBASE CLI
  # ---------------------------------------------------------------------------
  Write-Section "1. Prerequisite Tool Checks (Git, Node.js, Java, Firebase CLI)"

  if (-not (Test-CommandExists "git")) {
    throw "Git was not found in PATH. Install Git for Windows and restart PowerShell."
  }
  $gitRes = Invoke-NativeCapture -Executable "git" -Arguments @("--version")
  if ($gitRes.ExitCode -ne 0) { throw "Failed to run git --version: $($gitRes.Output)" }
  $GitVersion = $gitRes.Output
  Write-Pass "Git detected: $GitVersion"

  if (-not (Test-CommandExists "node")) {
    throw "Node.js was not found in PATH. Install Node.js 20 LTS or 22 LTS and restart PowerShell."
  }
  $nodeRes = Invoke-NativeCapture -Executable "node" -Arguments @("--version")
  if ($nodeRes.ExitCode -ne 0) { throw "Failed to query Node.js version." }
  $NodeVersion = $nodeRes.Output
  $nodeMajor = [int](($NodeVersion -replace "^v", "").Split(".")[0])
  if ($nodeMajor -lt 20) {
    throw "Node.js $NodeVersion is below minimum supported v20.x LTS."
  }
  Write-Pass "Node.js detected: $NodeVersion"

  if (-not (Test-CommandExists "npm")) {
    throw "npm was not found in PATH."
  }
  $npmRes = Invoke-NativeCapture -Executable "npm" -Arguments @("--version")
  if ($npmRes.ExitCode -ne 0) { throw "Failed to query npm version." }
  $NpmVersion = $npmRes.Output
  Write-Pass "npm detected: $NpmVersion"

  if (-not (Test-CommandExists "java")) {
    throw "Java (JDK) was not found in PATH. Install Eclipse Temurin JDK 21 LTS (x64 Windows) with PATH and JAVA_HOME enabled."
  }
  $javaRes = Invoke-NativeCapture -Executable "java" -Arguments @("-version")
  if ($javaRes.ExitCode -ne 0) {
    throw "java -version failed (exit $($javaRes.ExitCode)): $($javaRes.Output)"
  }
  $JavaVersion = ($javaRes.Output -split "`r?`n")[0]
  if ($JavaVersion -match '"(\d+)') {
    $javaMajor = [int]$matches[1]
    if ($javaMajor -lt 17) {
      throw "Java $javaMajor is too old for Firebase CLI v15 emulators. Install JDK 21 LTS."
    }
  }
  Write-Pass "Java detected: $JavaVersion"

  Push-Location $ResolvedRepoRoot
  try {
    $fbRes = Invoke-NativeCapture -Executable "npx" -Arguments @("--yes", "firebase-tools@15", "--version")
    if ($fbRes.ExitCode -ne 0) {
      throw "Firebase CLI (npx --yes firebase-tools@15) failed: $($fbRes.Output)"
    }
    $FirebaseCliVersion = ($fbRes.Output -split "`r?`n")[-1].Trim()
    Write-Pass "Firebase CLI v15 detected via npx: $FirebaseCliVersion"

    # -------------------------------------------------------------------------
    # 2. REPOSITORY IDENTITY & CLEAN WORKING TREE CHECK
    # -------------------------------------------------------------------------
    Write-Section "2. Repository Identity & Clean Working Tree Verification"

    $wtRes = Invoke-NativeCapture -Executable "git" -Arguments @("rev-parse", "--is-inside-work-tree")
    if (($wtRes.ExitCode -ne 0) -or ($wtRes.Output -ne "true")) {
      throw "Directory '$ResolvedRepoRoot' is NOT a Git repository. Run this script inside your Git-tracked checkout (e.g. Hospitality-Business-Assist-HUB2-Dev)."
    }

    $remoteRes = Invoke-NativeCapture -Executable "git" -Arguments @("remote", "get-url", $Remote)
    if ($remoteRes.ExitCode -ne 0) {
      throw "Git remote '$Remote' is not configured in $ResolvedRepoRoot."
    }
    $RemoteUrl = $remoteRes.Output
    if ($RemoteUrl -notmatch "(?i)github\.com[:/]$ExpectedOwner/") {
      throw "SAFETY ABORT: Remote '$Remote' URL '$RemoteUrl' does not match expected GitHub owner '$ExpectedOwner'."
    }
    Write-Pass "Verified repository remote ($Remote): $RemoteUrl"

    # Check for uncommitted or untracked changes BEFORE any fetch/checkout/merge
    $statusRes = Invoke-NativeCapture -Executable "git" -Arguments @("status", "--porcelain=v1")
    if ($statusRes.ExitCode -ne 0) {
      throw "Failed to inspect git status: $($statusRes.Output)"
    }
    if (-not [string]::IsNullOrWhiteSpace($statusRes.Output)) {
      Write-Fail "Working tree has uncommitted or untracked changes:"
      Write-Host $statusRes.Output -ForegroundColor Yellow
      throw "SAFETY ABORT: Working tree is dirty. Commit, stash, or clean your local changes manually before running sync-and-test.ps1. This script NEVER overwrites local work."
    }
    Write-Pass "Working tree is clean."

    # -------------------------------------------------------------------------
    # 3. SAFE FETCH & FAST-FORWARD DEVELOPMENT BRANCH SYNC
    # -------------------------------------------------------------------------
    Write-Section "3. Safe Development Branch Synchronisation (No Force-Reset)"

    if (-not $SkipFetch) {
      Write-Host "Fetching $Remote/$Branch ..."
      $fetchRes = Invoke-NativeCapture -Executable "git" -Arguments @("fetch", $Remote, $Branch)
      if ($fetchRes.ExitCode -ne 0) {
        throw "git fetch $Remote $Branch failed (exit $($fetchRes.ExitCode)): $($fetchRes.Output)"
      }

      $localBranchCheck = Invoke-NativeCapture -Executable "git" -Arguments @("show-ref", "--verify", "--quiet", "refs/heads/$Branch")
      if ($localBranchCheck.ExitCode -eq 0) {
        $coRes = Invoke-NativeCapture -Executable "git" -Arguments @("checkout", $Branch)
        if ($coRes.ExitCode -ne 0) {
          throw "Failed to switch to local branch '$Branch': $($coRes.Output)"
        }
      } else {
        $coRes = Invoke-NativeCapture -Executable "git" -Arguments @("checkout", "-b", $Branch, "--track", "$Remote/$Branch")
        if ($coRes.ExitCode -ne 0) {
          throw "Failed to create local tracking branch '$Branch' from '$Remote/$Branch': $($coRes.Output)"
        }
      }

      # Strictly fast-forward only — NEVER force-reset or overwrite diverged local commits
      $mergeRes = Invoke-NativeCapture -Executable "git" -Arguments @("merge", "--ff-only", "$Remote/$Branch")
      if ($mergeRes.ExitCode -ne 0) {
        throw "SAFETY ABORT: Cannot fast-forward '$Branch' to '$Remote/$Branch'. Local commits may have diverged; reconcile manually without force-pushing. Details: $($mergeRes.Output)"
      }
      Write-Pass "Safely fast-forwarded '$Branch' to '$Remote/$Branch'."
    } else {
      Write-Warn "-SkipFetch specified: verifying currently checked-out clean branch without fetching from $Remote."
    }

    $ActiveBranch = (Invoke-NativeCapture -Executable "git" -Arguments @("rev-parse", "--abbrev-ref", "HEAD")).Output
    $HeadCommit = (Invoke-NativeCapture -Executable "git" -Arguments @("rev-parse", "HEAD")).Output
    $HeadSubject = (Invoke-NativeCapture -Executable "git" -Arguments @("log", "-1", "--pretty=%s")).Output
    Write-Pass "Active Branch : $ActiveBranch"
    Write-Pass "HEAD Commit   : $HeadCommit"
    Write-Pass "Commit Subject: $HeadSubject"

    # -------------------------------------------------------------------------
    # 4. VERIFY EXPECTED REVISION, SECURITY FILES & LOOPBACK EMULATOR CONFIGS
    # -------------------------------------------------------------------------
    Write-Section "4. Source Revision, Security Invariants & Loopback Verification"

    if (-not [string]::IsNullOrWhiteSpace($ExpectedCommit)) {
      $normalizedExpected = $ExpectedCommit.Trim().ToLowerInvariant()
      if (-not $HeadCommit.ToLowerInvariant().StartsWith($normalizedExpected)) {
        throw "Revision mismatch: HEAD '$HeadCommit' does not match expected commit '$ExpectedCommit'."
      }
      Write-Pass "HEAD matches expected commit prefix '$ExpectedCommit'."
    }

    $RequiredFiles = @(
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
    foreach ($relPath in $RequiredFiles) {
      $fullPath = Join-Path $ResolvedRepoRoot ($relPath -replace "/", "\")
      if (-not (Test-Path -LiteralPath $fullPath)) {
        throw "Missing expected HBA Hub file: $relPath"
      }
    }

    # Verify canonical integration contract name & version
    $contractPkg = Get-Content -LiteralPath (Join-Path $ResolvedRepoRoot "packages\hba-integration-contract\package.json") -Raw | ConvertFrom-Json
    $ContractVersion = "$($contractPkg.name)@$($contractPkg.version)"
    if (($contractPkg.name -ne "@hba/integration-contract") -or ($contractPkg.version -ne "1.0.0")) {
      throw "Unexpected canonical contract package: $ContractVersion (expected @hba/integration-contract@1.0.0)."
    }
    Write-Pass "Canonical contract verified: $ContractVersion"

    # Verify Stage 8C.1A.1 rules markers are present
    $rulesContent = Get-Content -LiteralPath (Join-Path $ResolvedRepoRoot "firestore.rules") -Raw
    if ($rulesContent -notmatch "function isValidOperationalSnapshotUpdate") {
      throw "firestore.rules does not contain Stage 8C.1A.1 isValidOperationalSnapshotUpdate. Ensure the branch has Stage 8C.1A.1 synced."
    }
    $RulesSha256 = Get-LowerSha256 -FilePath (Join-Path $ResolvedRepoRoot "firestore.rules")
    $HubTestsSha256 = Get-LowerSha256 -FilePath (Join-Path $ResolvedRepoRoot "emulator-tests\hub-firestore-rules.test.ts")
    Write-Pass "firestore.rules SHA-256                 : $RulesSha256"
    Write-Pass "hub-firestore-rules.test.ts SHA-256     : $HubTestsSha256"

    # Verify emulator configs bind strictly to loopback 127.0.0.1 / localhost
    foreach ($cfgRel in @("firebase.hub-rules-test.json", "firebase.capture-test.json")) {
      $cfgJson = Get-Content -LiteralPath (Join-Path $ResolvedRepoRoot $cfgRel) -Raw | ConvertFrom-Json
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
    Write-Pass "Verified all Firebase emulator configurations bind strictly to loopback (127.0.0.1)."

    # -------------------------------------------------------------------------
    # 5. INSTALL DEPENDENCIES (VERIFIED LOCKFILE WHERE AVAILABLE)
    # -------------------------------------------------------------------------
    Write-Section "5. Dependency Installation"

    $LockfilePath = Join-Path $ResolvedRepoRoot "package-lock.json"
    $installSw = [System.Diagnostics.Stopwatch]::StartNew()
    if (Test-Path -LiteralPath $LockfilePath) {
      # Validate lockfile JSON before running npm ci (StrictMode-safe property check)
      $lockJson = Get-Content -LiteralPath $LockfilePath -Raw | ConvertFrom-Json
      $lockVerProp = $lockJson.PSObject.Properties["lockfileVersion"]
      if ($null -eq $lockVerProp -or $null -eq $lockVerProp.Value) {
        throw "package-lock.json is missing lockfileVersion and failed verification."
      }
      $LockfileMode = "npm ci (verified package-lock.json v$($lockVerProp.Value))"
      Write-Host "Verified package-lock.json (v$($lockVerProp.Value)). Running npm ci ..."
      $prevPref = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        & npm ci --no-audit --no-fund
        $installExit = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevPref
      }
    } else {
      $LockfileMode = "npm install --no-package-lock (package-lock.json absent in repo)"
      Write-Warn "package-lock.json not found in repository. Running 'npm install --no-package-lock' to keep working tree clean."
      $prevPref = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        & npm install --no-package-lock --no-audit --no-fund
        $installExit = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevPref
      }
    }
    $installSw.Stop()
    $installElapsed = "{0:N1}s" -f $installSw.Elapsed.TotalSeconds
    if ($installExit -ne 0) {
      $OverallFailed = $true
      $StepResults.Add([PSCustomObject]@{
        Suite    = "Dependency Installation ($LockfileMode)"
        Status   = "FAILED"
        ExitCode = $installExit
        Duration = $installElapsed
      })
      throw "Dependency installation failed with exit code $installExit."
    }
    Write-Pass "Dependency installation succeeded ($LockfileMode, $installElapsed)."
    $StepResults.Add([PSCustomObject]@{
      Suite    = "Dependency Installation ($LockfileMode)"
      Status   = "PASSED"
      ExitCode = 0
      Duration = $installElapsed
    })

    # -------------------------------------------------------------------------
    # 6. RUN ALL MANDATORY VERIFICATION SUITES (SYNTHETIC EMULATORS ONLY)
    # -------------------------------------------------------------------------
    $Suites = @(
      @{
        Name    = "Canonical Shared Contract Tests (@hba/integration-contract@1.0.0)"
        Cmd     = "npm"
        Args    = @("run", "test:contract")
        NodeEnv = ""
      },
      @{
        Name    = "TypeScript Strict Type-Check (npm run lint)"
        Cmd     = "npm"
        Args    = @("run", "lint")
        NodeEnv = ""
      },
      @{
        Name    = "Firestore Security Rules ESLint Check"
        Cmd     = "npx"
        Args    = @("eslint", "firestore.rules")
        NodeEnv = ""
      },
      @{
        Name    = "Stage 8C.1A / 8C.1A.1 Static Security Regression Tests"
        Cmd     = "npx"
        Args    = @("vitest", "run", "tests/hba-stage8c1a-security-regression.test.ts")
        NodeEnv = "test"
      },
      @{
        Name    = "Stage 8C.1A / 8C.1A.1 HBA Hub Firestore Emulator Suite (demo-hba-hub-rules)"
        Cmd     = "npm"
        Args    = @("run", "test:hub-rules")
        NodeEnv = "test"
      },
      @{
        Name    = "HBA Capture Firebase Emulator Security Suite (demo-hba-capture)"
        Cmd     = "npm"
        Args    = @("run", "test:capture-rules")
        NodeEnv = "test"
      },
      @{
        Name    = "Full Existing HBA Hub Regression Suite (npx vitest run)"
        Cmd     = "npx"
        Args    = @("vitest", "run")
        NodeEnv = "test"
      },
      @{
        Name    = "Production Frontend Build (npm run build)"
        Cmd     = "npm"
        Args    = @("run", "build")
        NodeEnv = ""
      }
    )

    foreach ($suite in $Suites) {
      Write-Section "RUN: $($suite.Name)"
      Write-Host "Command: $($suite.Cmd) $($suite.Args -join ' ')"
      $sw = [System.Diagnostics.Stopwatch]::StartNew()

      $prevNodeEnv = [Environment]::GetEnvironmentVariable("NODE_ENV")
      $prevPref = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        if (-not [string]::IsNullOrWhiteSpace($suite.NodeEnv)) {
          $env:NODE_ENV = $suite.NodeEnv
        }
        & $suite.Cmd @($suite.Args)
        $code = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevPref
        if ($null -eq $prevNodeEnv) {
          Remove-Item Env:\NODE_ENV -ErrorAction SilentlyContinue
        } else {
          $env:NODE_ENV = $prevNodeEnv
        }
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

    # Verify the working tree remained clean after test/build runs
    $postStatus = Invoke-NativeCapture -Executable "git" -Arguments @("status", "--porcelain=v1")
    if (-not [string]::IsNullOrWhiteSpace($postStatus.Output)) {
      Write-Warn "Working tree has newly modified/untracked files after tests:"
      Write-Host $postStatus.Output -ForegroundColor Yellow
    } else {
      Write-Pass "Post-run working tree remains clean."
    }
  } finally {
    Pop-Location
  }
} catch {
  $OverallFailed = $true
  $FatalError = $_.Exception.Message
  Write-Fail "ABORTED: $FatalError"
} finally {
  $EndTime = Get-Date
  $TotalDuration = "{0:N1}s" -f ($EndTime - $StartTime).TotalSeconds
  $PassedCount = @($StepResults | Where-Object { $_.Status -eq "PASSED" }).Count
  $FailedCount = @($StepResults | Where-Object { $_.Status -eq "FAILED" }).Count
  $Verdict = if ($OverallFailed) { "FAILED" } else { "PASSED" }

  # Write dated Markdown verification report (never modifies tracked files)
  $reportLines = New-Object System.Collections.Generic.List[string]
  $reportLines.Add("# HBA Hub — Windows 11 Sync & Security Verification Report")
  $reportLines.Add("")
  $reportLines.Add("- **Overall Result**: **$Verdict**")
  $reportLines.Add("- **Date / Time**: $($StartTime.ToString('yyyy-MM-dd HH:mm:ss zzz')) (duration: $TotalDuration)")
  $reportLines.Add("- **Repository Path**: ``$ResolvedRepoRoot``")
  $reportLines.Add("- **Git Remote**: ``$RemoteUrl``")
  $reportLines.Add("- **Branch**: ``$ActiveBranch``")
  $reportLines.Add("- **HEAD Commit**: ``$HeadCommit`` — $HeadSubject")
  $reportLines.Add("- **Canonical Contract**: ``$ContractVersion``")
  $reportLines.Add("- **firestore.rules SHA-256**: ``$RulesSha256``")
  $reportLines.Add("- **hub-firestore-rules.test.ts SHA-256**: ``$HubTestsSha256``")
  $reportLines.Add("- **Dependency Install Mode**: $LockfileMode")
  $reportLines.Add("- **Firebase Deployment Performed**: **NO (synthetic loopback emulators only)**")
  $reportLines.Add("")
  $reportLines.Add("## Tool Versions")
  $reportLines.Add("- **Git**: $GitVersion")
  $reportLines.Add("- **Node.js**: $NodeVersion")
  $reportLines.Add("- **npm**: $NpmVersion")
  $reportLines.Add("- **Java**: $JavaVersion")
  $reportLines.Add("- **Firebase CLI**: $FirebaseCliVersion")
  $reportLines.Add("")
  $reportLines.Add("## Suite Results ($PassedCount Passed / $FailedCount Failed / $($StepResults.Count) Executed)")
  $reportLines.Add("")
  $reportLines.Add("| Suite | Status | Exit Code | Duration |")
  $reportLines.Add("| :--- | :--- | ---: | ---: |")
  foreach ($row in $StepResults) {
    $reportLines.Add("| $($row.Suite) | **$($row.Status)** | $($row.ExitCode) | $($row.Duration) |")
  }
  if (-not [string]::IsNullOrWhiteSpace($FatalError)) {
    $reportLines.Add("")
    $reportLines.Add("## Abort / Error Detail")
    $reportLines.Add("``````")
    $reportLines.Add($FatalError)
    $reportLines.Add("``````")
  }
  $reportLines.Add("")
  $reportLines.Add("## Transcript Log")
  $reportLines.Add("- ``$LogPath``")

  $reportLines | Set-Content -LiteralPath $ReportPath -Encoding UTF8

  Write-Section "VERIFICATION SUMMARY"
  if ($StepResults.Count -gt 0) {
    $StepResults | Format-Table -AutoSize
  }
  Write-Host "Overall Result : $Verdict ($PassedCount passed, $FailedCount failed, duration $TotalDuration)"
  Write-Host "Report Saved   : $ReportPath"
  Write-Host "Transcript Log : $LogPath"
  Write-Host "Firebase State : UNTOUCHED (no deploy, synthetic loopback emulators only)"

  Stop-Transcript | Out-Null
}

if ($OverallFailed) {
  exit 1
}
exit 0
