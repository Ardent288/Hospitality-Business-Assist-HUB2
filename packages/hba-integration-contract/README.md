# `@hba/integration-contract` (v1.0.0)

Canonical shared TypeScript integration contract for **HBA Hub** (`ffjrthyf`) and **HBA Maintenance Studio** (`gen-lang-client-0738554975`).

- **Zero external runtime dependencies** (pure TypeScript / ES2022).
- **Private / Not published externally** (`"private": true`).
- **Live integrations disabled by default** (`liveIntegrationEnabled: false`).

## Importing into HBA Hub

Choose one of the following methods (do **not** copy and edit interfaces independently):

1. **Workspace / Monorepo Local Package (Recommended):**
   - Place `packages/hba-integration-contract` in a shared HBA monorepo or add it as a Git submodule at `packages/hba-integration-contract` inside the HBA Hub repository.
   - Add `"@hba/integration-contract": "file:./packages/hba-integration-contract"` to HBA Hub's `package.json`, or configure a TypeScript path alias in `tsconfig.json`:
     ```json
     {
       "compilerOptions": {
         "paths": {
           "@hba/integration-contract": ["./packages/hba-integration-contract/src/index.ts"]
         }
       }
     }
     ```
2. **Versioned Archive Copy (Read-Only Mirror):**
   - Copy `/packages/hba-integration-contract` verbatim into HBA Hub without modifying individual types, and verify compatibility on startup with `checkContractCompatibility(remoteVersion)`.

## Compatibility Rules
- **Major version (`1.x.x`)** must match strictly across HBA Hub and Maintenance Studio.
- **Minor/Patch versions** within Major `1` are backwards-compatible additive changes; consumers must ignore unknown optional properties safely.
