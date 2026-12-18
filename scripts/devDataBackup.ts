import path from 'node:path';
import {
  createDevelopmentBackup,
  restoreVerify,
  verifyBackupIntegrity,
} from '../server/utils/devDataBackup.ts';

const [action, ...args] = process.argv.slice(2);

function requiredValue(name: string): string {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (!value) throw new Error(`Missing required ${name} argument.`);
  return path.resolve(value);
}

try {
  if (action === 'backup') {
    const source = requiredValue('--source');
    const destination = requiredValue('--destination');
    const manifest = createDevelopmentBackup(source, destination);
    console.log(`Development backup created: ${destination}`);
    console.log(`Files: ${manifest.files.length}`);
  } else if (action === 'verify') {
    const backup = requiredValue('--backup');
    const result = verifyBackupIntegrity(backup);
    console.log(result.valid ? `PASS: ${result.filesChecked} files verified.` : `FAIL: ${result.error}`);
    if (!result.valid) process.exitCode = 1;
  } else if (action === 'restore-verify') {
    const backup = requiredValue('--backup');
    const tempParent = args.includes('--temp-parent') ? requiredValue('--temp-parent') : undefined;
    const result = restoreVerify(backup, tempParent);
    console.log(result.valid ? `PASS: restored and verified in ${result.restoredDirectory}` : `FAIL: ${result.error}`);
    if (!result.valid) process.exitCode = 1;
  } else {
    throw new Error('Usage: backup --source <dir> --destination <empty-dir> | verify --backup <dir> | restore-verify --backup <dir> [--temp-parent <dir>]');
  }
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
