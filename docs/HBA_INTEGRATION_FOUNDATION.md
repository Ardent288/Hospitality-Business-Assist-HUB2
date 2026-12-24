# HBA Hub — Maintenance Studio Integration Foundation

**Integration State:** **DISABLED** (`MAINTENANCE_STUDIO_INTEGRATION_CONFIG.enabled === false`).  
**Deployment State:** Local preparation only. No Firebase rules, indexes, or live data have been deployed or altered.

---

## Summary of Foundation Modules

| Phase | Deliverable | Location | Live Impact |
| :--- | :--- | :--- | :--- |
| **Phase A** | Hardened Firestore rules + blueprint sync + Emulator security tests | `firestore.rules`, `firebase-blueprint.json`, `emulator-tests/hub-firestore-rules.test.ts`, `firebase.hub-rules-test.json`, `vitest.hub-rules.config.ts` | Rules NOT deployed; ready for emulator run & manual review |
| **Phase B** | Single authoritative identity model, conflict detector & migration runbook | `src/integration/identityReconciliation.ts`, `docs/HBA_INTEGRATION_IDENTITY_RECONCILIATION.md` | Strictly read-only dry-run; zero user migrations |
| **Phase C** | Canonical property & client identifier mapping layer | `src/integration/propertyIdentifierRegistry.ts` | Preserves `BSCP`, `DEMO-RMS`, `bridport-seaside`, `demo-rms-park` |
| **Phase D** | Versioned read-only WGS84 Park Planning Map spatial catalogue contract | `src/integration/spatialCatalogueContract.ts` | Read-only projection; zero map/georef/raster changes |
| **Phase E** | Maintenance data inventory & read-only duplicate detector | `src/integration/maintenanceInventory.ts`, `docs/HBA_MAINTENANCE_DATA_INVENTORY.md` | Zero migrations, deletions, or auto work orders |
| **Phase F** | Typed Maintenance Studio integration contracts & disabled gate | `src/integration/maintenanceStudioContracts.ts` | Integration strictly disabled (`enabled: false`) |

---

## Manual Approval Gates Before Any Live Activation

1. **Run Firestore Rules Emulator Tests:** Execute `npm run test:hub-rules` on a host with Java 17+ / JDK installed and verify all 6 security suites pass.
2. **Review & Deploy `firestore.rules`:** Primary administrator reviews and manually deploys hardened `firestore.rules` to Firebase project `ffjrthyf`.
3. **Run Identity Reconciliation Audit:** Export live `users/` + `data/users-directory.json` and review `reconcileIdentitySources()` conflicts before approving any profile sync.
4. **Confirm Maintenance Studio Stage 7 Architecture:** Confirm shared vs. separate Firebase project, authentication federation method, and cutover rules for BSCP Navigator & SharePoint Maintenance Log.
5. **Confirm Production Storage Persistence:** Verify whether Express `data/` directory is volume-mounted or migrate legacy JSON stores to Firestore before activating two-way integration.
