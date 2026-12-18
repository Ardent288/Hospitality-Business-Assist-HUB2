import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface BackupManifest {
  format: 'hba-dev-data-backup';
  schemaVersion: 1;
  createdAt: string;
  sourceRoot: string;
  files: Array<{ relativePath: string; sha256: string; size: number }>;
}

const BLOCKED_NAMES = new Set(['.env', '.env.local', '.env.production', 'credentials.json', 'service-account.json']);
const BLOCKED_PREFIXES = ['.env.', 'credentials.', 'service-account.', 'firebase-admin'];

function isBlockedFile(relativePath: string): boolean {
  const name = path.basename(relativePath).toLowerCase();
  return BLOCKED_NAMES.has(name) || BLOCKED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function rejectUnsafePath(destination: string): void {
  const resolved = path.resolve(destination);
  const root = path.parse(resolved).root;
  const home = path.resolve(os.homedir());
  if (resolved === root || resolved === home || resolved === path.dirname(home)) {
    throw new Error(`Unsafe destination path: ${destination}`);
  }
}

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function createDevelopmentBackup(sourceRoot: string, destinationRoot: string): BackupManifest {
  const source = path.resolve(sourceRoot);
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new Error('Backup source must be an existing directory.');
  }
  rejectUnsafePath(destinationRoot);
  const destination = path.resolve(destinationRoot);
  fs.mkdirSync(destination, { recursive: true });
  if (fs.readdirSync(destination).length > 0) {
    throw new Error('Backup destination must be empty.');
  }

  const files: BackupManifest['files'] = [];
  function copyDirectory(from: string, to: string, relative = ''): void {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const relativePath = relative ? path.join(relative, entry.name) : entry.name;
      if (isBlockedFile(relativePath)) continue;
      const fromPath = path.join(from, entry.name);
      const toPath = path.join(to, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`Symlinks are rejected: ${relativePath}`);
      }
      if (entry.isDirectory()) {
        fs.mkdirSync(toPath, { recursive: true });
        copyDirectory(fromPath, toPath, relativePath);
      } else if (entry.isFile()) {
        fs.copyFileSync(fromPath, toPath);
        files.push({
          relativePath: relativePath.split(path.sep).join('/'),
          sha256: sha256(fromPath),
          size: fs.statSync(fromPath).size,
        });
      }
    }
  }
  copyDirectory(source, destination);

  const manifest: BackupManifest = {
    format: 'hba-dev-data-backup',
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    sourceRoot: source,
    files,
  };
  fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

export function verifyBackupIntegrity(backupRoot: string): { valid: true; filesChecked: number } | { valid: false; error: string } {
  try {
    const root = path.resolve(backupRoot);
    const manifestPath = path.join(root, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { valid: false, error: 'manifest.json is missing.' };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
    if (manifest.format !== 'hba-dev-data-backup' || manifest.schemaVersion !== 1) {
      return { valid: false, error: 'Unsupported backup manifest.' };
    }
    for (const file of manifest.files) {
      if (file.relativePath.includes('\0') || path.isAbsolute(file.relativePath)) {
        return { valid: false, error: `Unsafe manifest path: ${file.relativePath}` };
      }
      const resolved = path.resolve(root, file.relativePath);
      if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        return { valid: false, error: `Path traversal detected: ${file.relativePath}` };
      }
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        return { valid: false, error: `Missing file: ${file.relativePath}` };
      }
      if (sha256(resolved) !== file.sha256) return { valid: false, error: `Checksum mismatch: ${file.relativePath}` };
      if (fs.statSync(resolved).size !== file.size) return { valid: false, error: `Size mismatch: ${file.relativePath}` };
    }
    return { valid: true, filesChecked: manifest.files.length };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function restoreVerify(backupRoot: string, explicitTempParent?: string): { valid: true; restoredDirectory: string; filesChecked: number } | { valid: false; error: string } {
  const verification = verifyBackupIntegrity(backupRoot);
  if (!verification.valid) return verification;
  try {
    const parent = explicitTempParent ? path.resolve(explicitTempParent) : path.resolve(os.tmpdir());
    rejectUnsafePath(parent);
    const restoredDirectory = fs.mkdtempSync(path.join(parent, 'hba-restore-verify-'));
    const root = path.resolve(backupRoot);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as BackupManifest;
    fs.copyFileSync(path.join(root, 'manifest.json'), path.join(restoredDirectory, 'manifest.json'));
    for (const file of manifest.files) {
      const source = path.resolve(root, file.relativePath);
      const destination = path.resolve(restoredDirectory, file.relativePath);
      if (!destination.startsWith(restoredDirectory + path.sep)) {
        throw new Error(`Unsafe restore path: ${file.relativePath}`);
      }
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    }
    const copied = verifyBackupIntegrity(restoredDirectory);
    if (!copied.valid) return copied;
    return { valid: true, restoredDirectory, filesChecked: verification.filesChecked };
  } catch (error) {
    return { valid: false, error: error instanceof Error ? error.message : String(error) };
  }
}
