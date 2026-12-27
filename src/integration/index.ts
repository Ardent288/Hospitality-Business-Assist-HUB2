/**
 * Stage 8B — HBA Hub Shared Maintenance Integration Contract Barrel Export.
 *
 * Single entry point for all Stage 8B adapters built on top of the canonical
 * `@hba/integration-contract@1.0.0` package. All live cross-application
 * integrations remain disabled (`liveIntegrationEnabled: false`).
 */

export {
  HBA_CONTRACT_VERSION,
  HBA_FIREBASE_PROJECTS,
  HBA_INTEGRATION_ERROR_CODES,
  HBA_PROPERTY_ALIAS_MAPPINGS,
  STAGE8A_CONTRACT_METADATA,
  checkContractCompatibility,
} from '@hba/integration-contract';

export {
  isContractPropertyAuthorizedForHubUser,
  mapHubRoleToContractRole,
  resolveHubContractPropertyMapping,
  toPreservedHbaHubPropertyCode,
  translateHubContractPropertyId,
} from './contractIdentifiers';

export {
  buildContractSpatialCatalogueResponse,
  guardSpatialCatalogueMapAction,
  serveExternalSpatialCatalogueDisabledGate,
  type BuildContractSpatialCatalogueInput,
  type ContractSpatialCatalogueBuildResult,
} from './spatialCatalogueAdapter';

export {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  buildValidatedAttachmentMetadata,
  buildValidatedMaintenanceRequest,
  submitMaintenanceRequestDisabledGate,
  type AttachmentMetadataBuildResult,
  type CreateHubAttachmentMetadataInput,
  type CreateHubMaintenanceRequestInput,
  type DisabledSubmissionGateResult,
  type MaintenanceRequestBuildResult,
} from './maintenanceRequestAdapter';

export {
  adaptWorkOrderSummaryForHubDisplay,
  fetchWorkOrderSummariesDisabledGate,
  filterAuthorizedWorkOrderSummaries,
  guardHubWorkOrderAction,
  type HubWorkOrderDisplayItem,
  type WorkOrderDisplayAdaptResult,
  type WorkOrderDisplayBatchResult,
} from './workOrderDisplayAdapter';

export {
  FIELD_EVENT_TYPES,
  buildDeterministicFieldEventIdempotencyKey,
  buildValidatedFieldEvent,
  submitFieldEventDisabledGate,
  type BuildHubFieldEventInput,
  type DisabledFieldEventSubmitResult,
  type FieldEventBuildResult,
} from './fieldEventAdapter';

export {
  MAINTENANCE_CONFLICT_STORE,
  MAINTENANCE_EVENT_QUEUE_STORE,
  MAINTENANCE_OFFLINE_DB_NAME,
  MAINTENANCE_OFFLINE_DB_VERSION,
  attemptLiveMaintenanceSyncDisabledGate,
  clearMaintenanceOfflineQueueForTesting,
  containsSensitiveCredentialMaterial,
  enqueueMaintenanceEventOffline,
  listMaintenanceConflictReviews,
  listMaintenanceEventQueue,
  recordMaintenanceEventServerReceipt,
  type ApplyReceiptStoreResult,
  type DisabledSyncGateResult,
  type EnqueueOfflineResult,
  type MaintenanceOfflineQueueOptions,
} from './maintenanceOfflineQueue';

export {
  HUB_SOURCE_KEY_TO_CONTRACT_MODULE,
  LEGACY_HBA_HUB_RECORD_SOURCES,
  assertLegacyAutoMigrationDisabled,
  buildLegacyLinksFromNormalizedCandidates,
  buildValidatedLegacyMaintenanceRecordLink,
  mapHubSourceKeyToContractSourceModule,
  type CreateLegacyMaintenanceLinkInput,
  type LegacyMaintenanceLinkBuildResult,
} from './legacyMaintenanceLinkAdapter';

export {
  DisabledIntegrationTransport,
  HbaHubIntegrationAdapter,
  InMemoryMockIntegrationTransport,
  STAGE8C1_PREPARED_TRANSPORT_CONFIG_TEMPLATE,
  getStage8bIntegrationStatusSnapshot,
  runSyntheticIntegrationDiagnostics,
  sanitizeIntegrationErrorMessage,
  validateIntegrationTransportConfig,
  validateTransportResponseEnvelope,
  type AdapterValidationOutcome,
  type AuthenticatedTransportResponseEnvelope,
  type CallerTenantScope,
  type HbaIntegrationTransport,
  type IntegrationAuditEntry,
  type IntegrationEnvironmentClass,
  type IntegrationErrorRecord,
  type IntegrationTransportConfig,
  type IntegrationTransportRetryPolicy,
  type PreparedBackendAuthMechanism,
  type Stage8bIntegrationStatusSnapshot,
  type SyntheticDiagnosticCheck,
  type SyntheticIntegrationDiagnosticsReport,
  type TransportConfigValidationResult,
  type TransportDeliveryReceipt,
} from './integrationTransport';

export {
  CrossProjectIdentityRegistry,
  validateCrossProjectIdentityMapping,
  type CrossProjectAccountStatus,
  type CrossProjectApprovalAuthority,
  type CrossProjectApprovedRole,
  type CrossProjectFirebaseId,
  type CrossProjectIdentityMapping,
  type CrossProjectIdentityResolutionInput,
  type CrossProjectIdentityResolutionResult,
  type CrossProjectMappingStatus,
  type CrossProjectRevocationStatus,
} from './crossProjectIdentity';

