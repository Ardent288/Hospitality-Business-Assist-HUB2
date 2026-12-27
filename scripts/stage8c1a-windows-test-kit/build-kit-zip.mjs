import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';

const ROOT = process.cwd();
const OUTPUT_ZIP = resolve(ROOT, 'hba-hub-stage8c1a-security-test-kit.zip');

/**
 * Exact set of files packaged into hba-hub-stage8c1a-security-test-kit.zip.
 * Maps archive path -> source path relative to repo root.
 */
const KIT_ENTRIES = [
  ['README-WINDOWS-TESTING.txt', 'scripts/stage8c1a-windows-test-kit/README-WINDOWS-TESTING.txt'],
  ['run-security-tests.ps1', 'scripts/stage8c1a-windows-test-kit/run-security-tests.ps1'],
  ['firestore.rules', 'firestore.rules'],
  ['security/capture.firestore.rules', 'security/capture.firestore.rules'],
  ['security/capture.storage.rules', 'security/capture.storage.rules'],
  ['firebase.hub-rules-test.json', 'firebase.hub-rules-test.json'],
  ['firebase.capture-test.json', 'firebase.capture-test.json'],
  ['vitest.hub-rules.config.ts', 'vitest.hub-rules.config.ts'],
  ['vitest.capture-rules.config.ts', 'vitest.capture-rules.config.ts'],
  ['eslint.config.mjs', 'eslint.config.mjs'],
  ['emulator-tests/hub-firestore-rules.test.ts', 'emulator-tests/hub-firestore-rules.test.ts'],
  ['emulator-tests/capture-rules.test.ts', 'emulator-tests/capture-rules.test.ts'],
  ['emulator-tests/capture-identity.test.ts', 'emulator-tests/capture-identity.test.ts'],
  ['emulator-tests/capture-authorization-http.test.ts', 'emulator-tests/capture-authorization-http.test.ts'],
  ['emulator-tests/capture-queue.test.ts', 'emulator-tests/capture-queue.test.ts'],
  ['tests/hba-stage8c1a-security-regression.test.ts', 'tests/hba-stage8c1a-security-regression.test.ts'],
  ['tests/hba-stage8c1-security-transport.test.ts', 'tests/hba-stage8c1-security-transport.test.ts'],
  ['src/services/firebaseCloudService.ts', 'src/services/firebaseCloudService.ts'],
];

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const zip = new JSZip();
  const manifestLines = [
    '# HBA Hub Stage 8C.1A Windows 11 Emulator Verification Kit — SHA-256 Manifest',
    '# Verify on Windows PowerShell with: Get-FileHash -Algorithm SHA256 <file>',
    '',
  ];

  const expectedHashes = new Map();

  for (const [archivePath, sourceRel] of KIT_ENTRIES) {
    const absPath = resolve(ROOT, sourceRel);
    const data = readFileSync(absPath);
    const digest = sha256(data);
    expectedHashes.set(archivePath, digest);
    manifestLines.push(`${digest}  ${archivePath}`);
    zip.file(archivePath, data, { binary: true, date: new Date('2026-01-01T00:00:00Z') });
  }

  const manifestContent = Buffer.from(manifestLines.join('\n') + '\n', 'utf8');
  zip.file('SHA256-MANIFEST.txt', manifestContent, {
    binary: true,
    date: new Date('2026-01-01T00:00:00Z'),
  });

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  writeFileSync(OUTPUT_ZIP, zipBuffer);

  // Verify ZIP integrity by reading back and checking every entry against SHA256-MANIFEST.txt
  const verifyZip = await JSZip.loadAsync(readFileSync(OUTPUT_ZIP));
  const actualManifest = await verifyZip.file('SHA256-MANIFEST.txt')?.async('string');
  if (!actualManifest) {
    throw new Error('Verification failed: SHA256-MANIFEST.txt missing in archive');
  }

  let verifiedCount = 0;
  for (const [archivePath, expectedDigest] of expectedHashes.entries()) {
    const entry = verifyZip.file(archivePath);
    if (!entry) {
      throw new Error(`Verification failed: missing archive entry ${archivePath}`);
    }
    const content = await entry.async('nodebuffer');
    const actualDigest = sha256(content);
    if (actualDigest !== expectedDigest) {
      throw new Error(`Verification failed: digest mismatch for ${archivePath}`);
    }
    verifiedCount += 1;
  }

  const zipSize = statSync(OUTPUT_ZIP).size;
  const zipSha256 = sha256(readFileSync(OUTPUT_ZIP));

  console.log(`Built: hba-hub-stage8c1a-security-test-kit.zip`);
  console.log(`Size : ${zipSize} bytes`);
  console.log(`Files: ${verifiedCount + 1} (including SHA256-MANIFEST.txt)`);
  console.log(`SHA256: ${zipSha256}`);
  console.log(`Integrity: VERIFIED (${verifiedCount}/${expectedHashes.size} manifest entries matched)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
