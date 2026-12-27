export type PropertyId = 'BSCP' | 'DEMO-RMS' | string;

export interface HbaProperty {
  id: PropertyId;
  name: string;
  shortCode: string;
  pmsProvider: 'NewBook' | 'RMS';
  pmsStatus: ConnectionStatus;
  location: string;
  timezone?: string;
}

export type HbaCapability =
  | 'dashboard.view'
  | 'today.view'
  | 'guests.view'
  | 'enquiries.view'
  | 'tasks.view'
  | 'reports.view'
  | 'assistant.view'
  | 'automations.view'
  | 'settings.view'
  | 'knowledge.view'
  | 'knowledge.manage'
  | 'mapping.view'
  | 'marketing.view'
  | 'capture.view'
  | 'capture.manage';

export type HbaUserRole = 'admin' | 'manager' | 'viewer';

export interface HbaIdentity {
  id: string;
  uid?: string;
  email?: string;
  role?: HbaUserRole;
  name: string;
  profileTitle: string;
  note: string;
  identityMode: 'Demonstration' | 'Unauthenticated' | 'Firebase Auth';
  assignedProperties: PropertyId[];
  capabilities: HbaCapability[];
}

export interface AuthorizedUserRecord {
  id: string;
  email: string;
  displayName: string;
  role: HbaUserRole;
  assignedProperties: PropertyId[];
  capabilities: HbaCapability[];
  active: boolean;
  isPrimaryAdmin?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HbaOrganisationMembership {
  userId: string;
  organisationId: string;
  membershipStatus: 'ACTIVE' | 'INACTIVE';
  propertyIds: PropertyId[];
  captureCapabilities: Array<'capture.view' | 'capture.manage'>;
  organisationWideCaptureAccess: boolean;
  revision: number;
  updatedAt: string;
  updatedBy: string;
}

export interface HbaFirebaseIdentityMapping {
  hbaUserId: string;
  firebaseUid: string;
  firebaseProjectId: string;
  organisationId: string;
  mappingStatus: 'ACTIVE' | 'REVOKED';
  verifiedAt: string;
  verifiedBy: string;
  updatedAt: string;
}

export type ConnectionStatus =
  | 'Connected'
  | 'Connecting'
  | 'Unavailable'
  | 'Not configured'
  | 'Demonstration'
  | 'Live (Daily Reports)'
  | 'Not connected';

export interface SystemConnectionState {
  aiService: ConnectionStatus;
  voiceService: ConnectionStatus;
  webSearch: ConnectionStatus;
  knowledgeBase: ConnectionStatus;
  fileSearchStore: ConnectionStatus;
  firestoreDb?: ConnectionStatus;
  firebaseAuth?: ConnectionStatus;
  hbaBackend: ConnectionStatus;
  operationalData: ConnectionStatus;
  microsoftAuth: ConnectionStatus;
  pmsIntegration: ConnectionStatus;
  details: {
    aiModelText: string;
    aiModelVoice: string;
    fileSearchStoreName: string | null;
  };
}

export type KnowledgeApprovalStatus =
  | 'Approved'
  | 'Draft'
  | 'Reference only'
  | 'Review due'
  | 'Superseded';

export type KnowledgeReviewStatus =
  | 'Current'
  | 'Draft'
  | 'Review due'
  | 'Superseded';

export type KnowledgeRetrievalStatus =
  | 'Local metadata catalogue'
  | 'Indexed (Gemini File Search)'
  | 'Indexed (Local text)'
  | 'Not indexed'
  | 'Indexing failed';

export interface KnowledgeSource {
  id: string;
  title: string;
  category: string;
  authority: string;
  sourceType: string;
  propertyScope: 'Organisation-wide' | PropertyId;
  accessScope: HbaCapability[];
  approvalStatus: KnowledgeApprovalStatus;
  groundingEligible: boolean;
  reviewStatus: KnowledgeReviewStatus;
  version: string;
  owner: string;
  ownerUid?: string;
  retrievalStatus: KnowledgeRetrievalStatus;
  citationId: string;
  citationLabel: string;
  summary: string;
  contentText?: string;
  fileSearchDocumentName?: string;
  mimeType?: string;
  hasOriginalFile?: boolean;
  originalFileName?: string;
  pageCount?: number;
  sheetCount?: number;
  rowCount?: number;
  fileSizeBytes?: number;
  isDemonstrationSample: boolean;
  updatedAt: string;
}

export type KnowledgeFileFormatKind = 'pdf' | 'word' | 'spreadsheet' | 'image' | 'text';

export interface KnowledgeSpreadsheetSheet {
  name: string;
  headers: string[];
  rows: string[][];
  totalRows: number;
  truncated?: boolean;
}

export interface KnowledgeDocumentBlock {
  type: 'heading' | 'paragraph' | 'list' | 'table' | 'code';
  level?: number;
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
}

export interface KnowledgeFilePreview {
  sourceId: string;
  fileName: string;
  mimeType: string;
  formatKind: KnowledgeFileFormatKind;
  formatBadge: string;
  fileSizeBytes?: number;
  pageCount?: number;
  sheetCount?: number;
  rowCount?: number;
  sheets?: KnowledgeSpreadsheetSheet[];
  blocks?: KnowledgeDocumentBlock[];
  extractedText: string;
}

export interface KnowledgeRevision {
  revisionId: string;
  sourceId: string;
  version: string;
  title: string;
  category: string;
  authority: string;
  owner: string;
  summary: string;
  contentText: string;
  approvalStatus: KnowledgeApprovalStatus;
  reviewStatus: KnowledgeReviewStatus;
  groundingEligible: boolean;
  changeSummary: string;
  editedByUid?: string;
  editedByName: string;
  createdAt: string;
}

export type AuditLogAction =
  | 'knowledge.upload'
  | 'knowledge.edit'
  | 'knowledge.ai_draft'
  | 'knowledge.governance'
  | 'knowledge.bulk_governance'
  | 'knowledge.rollback'
  | 'backup.export'
  | 'backup.import'
  | 'pms.configure'
  | 'pms.test'
  | 'report.upload'
  | 'report.toggle_ai'
  | 'report.delete'
  | 'briefing.generate'
  | 'briefing.schedule'
  | 'attention.update'
  | 'arrival.checkin'
  | 'departure.checkout'
  | 'task.update'
  | 'automation.create'
  | 'automation.delete'
  | 'property.park_sites'
  | 'survey.update'
  | 'survey.analyze'
  | 'comms.sync'
  | 'comms.entry_create'
  | 'comms.entry_update'
  | 'maintenance.sync'
  | 'maintenance.entry_create'
  | 'maintenance.entry_update'
  | 'chat.report_generate'
  | 'user.create'
  | 'user.update'
  | 'user.delete'
  | 'auth.signin';

export interface AuditLogEntry {
  id: string;
  action: AuditLogAction;
  actorUid: string;
  actorName: string;
  propertyId: string;
  targetId: string;
  targetTitle: string;
  detail: string;
  createdAt: string;
}

export type PmsAdapterProvider = 'NewBook' | 'RMS' | 'Synthetic';

export interface PropertyPmsConfig {
  propertyId: PropertyId;
  pmsProvider: PmsAdapterProvider;
  siteCode: string;
  syncMode: 'read-only' | 'synthetic-fallback';
  refreshIntervalMinutes: number;
  credentialsConfigured: boolean;
  connectionStatus: ConnectionStatus;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface PmsAdapterTestResult {
  propertyId: PropertyId;
  provider: PmsAdapterProvider;
  ok: boolean;
  liveConnected: boolean;
  status: ConnectionStatus;
  message: string;
  testedAt: string;
  latencyMs: number;
}

export interface KnowledgeBackupBundle {
  schemaVersion: number;
  exportedAt: string;
  exportedBy: string;
  propertyScope: string;
  checksumSha256: string;
  categories: string[];
  sources: KnowledgeSource[];
  revisionsBySource: Record<string, KnowledgeRevision[]>;
}

export type ReportCategory =
  | 'Arrivals & Departures'
  | 'Occupancy & Revenue'
  | 'In-House Guests'
  | 'Staff Communication'
  | 'Maintenance & Tasks'
  | 'Financial / EOD'
  | 'Guest Surveys'
  | 'General Report';

export interface SavedReportFile {
  id: string;
  propertyId: PropertyId;
  fileName: string;
  title: string;
  category: ReportCategory;
  sourceSystem: 'NewBook' | 'Manual Upload';
  reportDate: string;
  mimeType: string;
  sizeBytes: number;
  rowCount?: number;
  pageCount?: number;
  aiEnabled: boolean;
  uploadedBy: string;
  uploadedAt: string;
  updatedAt: string;
  sourceTimestamp?: string;
  reportSeriesKey?: string;
  isLatestVersion?: boolean;
  supersededByFileName?: string;
  notes?: string;
  contentText?: string;
  previewHeaders?: string[];
  previewRows?: string[][];
}

export interface ReportDirectorySummary {
  directoryLabel: string;
  totalFiles: number;
  aiEnabledCount: number;
  latestActiveCount?: number;
  supersededCount?: number;
  totalSizeBytes: number;
}

export type AnswerSourceClassification =
  | 'HBA Operational Data'
  | 'Approved Work Knowledge'
  | 'External Web Information'
  | 'General AI Knowledge'
  | 'Combined Answer'
  | 'Unsupported / Policy Gap'
  | 'Access Denied';

export type ReasoningMode = 'fast' | 'deep';

export type AssistantAgentId =
  | 'quick-lite'
  | 'standard-hydrogen'
  | 'analyst-neon'
  | 'deep-carbon'
  | 'deep-research'
  | 'deep-research-max';

export interface AssistantAgentDefinition {
  id: AssistantAgentId;
  rank: number;
  name: string;
  shortName: string;
  costTier: '$' | '$$' | '$$$' | '$$$$' | '$$$$$' | '$$$$$$';
  costLabel: string;
  modelId: string;
  executionMode: 'model' | 'agent';
  speedLabel: string;
  description: string;
  recommended?: boolean;
}

export type AudioState =
  | 'idle'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'paused'
  | 'stopped'
  | 'muted'
  | 'error';

export interface CitationReference {
  citationId: string;
  sourceId: string;
  title: string;
  authority: string;
  version: string;
  propertyScope: string;
  approvalStatus: KnowledgeApprovalStatus;
  whyRelevant: string;
  extract: string;
  retrievalMethod:
    | 'HBA Governance Filter + Local'
    | 'HBA Governance Filter + Gemini File Search'
    | 'Attached Chat Reference (Auto-Saved to Knowledge Library)';
}

export interface WebSourceReference {
  id: string;
  title: string;
  uri: string;
  domain: string;
}

export interface ProposedActionIntent {
  actionType: string;
  targetEntity: string;
  summary: string;
  executionStatus: 'Blocked (Read-Only Assistant)';
  requiredBackendFlow: string;
}

export interface ChatAttachmentRef {
  sourceId: string;
  citationId: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  category: string;
  propertyScope: 'Organisation-wide' | PropertyId;
  approvalStatus: KnowledgeApprovalStatus;
  groundingEligible: boolean;
}

export type ReportExportFormat = 'docx' | 'xlsx' | 'csv' | 'html';

export type AssistantReportOutputMode = 'auto' | 'docx' | 'xlsx' | 'csv';

export interface GeneratedChatReport {
  reportId: string;
  title: string;
  subtitle?: string;
  propertyId: PropertyId;
  propertyName: string;
  generatedAt: string;
  primaryFormat: ReportExportFormat;
  availableFormats: ReportExportFormat[];
  sectionCount: number;
  tableCount: number;
  rowCount: number;
  fileNameBase: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  modality: 'text' | 'voice';
  content: string;
  timestamp: string;
  isStreaming?: boolean;
  isInterrupted?: boolean;
  error?: string;
  classification?: AnswerSourceClassification;
  citations?: CitationReference[];
  webSources?: WebSourceReference[];
  webSearchQueries?: string[];
  operationalModulesUsed?: string[];
  proposedAction?: ProposedActionIntent | null;
  reasoningMode?: ReasoningMode;
  agentId?: AssistantAgentId;
  agentName?: string;
  agentCostTier?: string;
  agentModelId?: string;
  agentSteps?: string[];
  attachments?: ChatAttachmentRef[];
  requestedReportFormat?: ReportExportFormat | null;
  generatedReport?: GeneratedChatReport | null;
}

export type OperationalResolutionStatus = 'Open' | 'Investigated' | 'Done';

export interface DailyBriefingAttentionItem {
  id: string;
  severity: 'High' | 'Medium' | 'Low';
  title: string;
  detail: string;
  category: string;
  sourceReport?: string;
  receivedDate: string;
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface DailyBriefingTaskItem {
  id: string;
  title: string;
  area: string;
  urgency: 'High' | 'Medium' | 'Low';
  status: string;
  relatedRef?: string;
  receivedDate: string;
  resolutionStatus: OperationalResolutionStatus;
  notes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface DailyBriefingAutomationItem {
  id: string;
  title: string;
  currentBehaviour: string;
  proposedBehaviour: string;
  supportingRecords: number;
  requiredModule: HbaCapability;
  evidenceNote: string;
  isManual?: boolean;
  status?: 'Proposed' | 'Active' | 'Paused';
  createdBy?: string;
  createdAt?: string;
}

export interface SurveyScores {
  overall?: number | null;
  staffService?: number | null;
  cleanliness?: number | null;
  amenities?: number | null;
  layout?: number | null;
  access?: number | null;
  pricing?: number | null;
}

export interface SurveyIssueItem {
  id: string;
  bookingRef?: string;
  guestName?: string;
  site?: string;
  category: string;
  title?: string;
  issueDescription: string;
  recommendedAction?: string;
  severity: 'High' | 'Medium' | 'Low';
  overallScore?: number | null;
  lowestCategoryLabel?: string;
  scores?: SurveyScores;
  receivedDate: string;
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
  sourceReport?: string;
}

export interface SurveyPraiseItem {
  id: string;
  bookingRef?: string;
  guestName?: string;
  site?: string;
  rating?: string | number;
  overallScore?: number | null;
  staffServiceScore?: number | null;
  praiseComment: string;
  staffMentioned?: string;
  category: string;
  receivedDate: string;
  sourceReport?: string;
}

export interface SurveyResponseEntry {
  id: string;
  bookingRef?: string;
  guestId?: string;
  guestName: string;
  site?: string;
  answeredAt: string;
  answeredDate: string;
  scores: SurveyScores;
  averageScore: number | null;
  lowestScore: number | null;
  comment: string;
  hasIssue: boolean;
  hasPraise: boolean;
  sourceReport: string;
}

export interface SurveyAnalysisSummary {
  propertyId: PropertyId;
  propertyName: string;
  sourceReportNames: string[];
  reportPeriodLabel?: string;
  printedAtLabel?: string;
  aiAnalyzedAt?: string | null;
  aiExecutiveSummary?: string | null;
  totalResponses: number;
  commentsCount: number;
  issuesCount: number;
  openIssuesCount: number;
  highSeverityOpenCount: number;
  praisesCount: number;
  staffMentionsCount: number;
  averages: {
    overall: number | null;
    staffService: number | null;
    cleanliness: number | null;
    amenities: number | null;
    layout: number | null;
    access: number | null;
    pricing: number | null;
    scaleMax: number;
  };
  issues: SurveyIssueItem[];
  praises: SurveyPraiseItem[];
  responses: SurveyResponseEntry[];
}

export type OperationalLogType = 'communications' | 'maintenance';

export interface CommunicationAttachmentRef {
  name: string;
  url?: string;
  mimeType?: string;
}

export interface StaffCommunicationEntry {
  id: string;
  date: string;
  time?: string;
  enteredBy?: string;
  staffMember: string;
  channelOrType: string;
  guestOrSite?: string;
  subject: string;
  message: string;
  information?: string;
  files?: CommunicationAttachmentRef[];
  replyOrAdditionalInfo?: string;
  priority: 'High' | 'Medium' | 'Low';
  followUpRequired: boolean;
  completed?: boolean;
  completedDate?: string;
  completedBy?: string;
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
  sourceFile: string;
  sheetName?: string;
  isManual?: boolean;
}

export interface MaintenanceLogEntry {
  id: string;
  dateReported: string;
  time?: string;
  loggedBy?: string;
  locationOrSite: string;
  category: string;
  issueTitle: string;
  description: string;
  information?: string;
  files?: CommunicationAttachmentRef[];
  replyOrAdditionalInfo?: string;
  reportedBy?: string;
  assignedTo?: string;
  priority: 'High' | 'Medium' | 'Low';
  costExGst?: number | null;
  completed?: boolean;
  resolutionStatus: OperationalResolutionStatus;
  resolutionNotes?: string;
  completedDate?: string;
  completedBy?: string;
  updatedBy?: string;
  updatedAt?: string;
  sourceFile: string;
  sheetName?: string;
  isManual?: boolean;
}

export interface StaffCommunicationLogSummary {
  propertyId: PropertyId;
  propertyName: string;
  sharePointUrl: string;
  sharePointFileName: string;
  lastSyncedAt?: string | null;
  lastSyncStatus?: string | null;
  sourceReportNames: string[];
  sheets: KnowledgeSpreadsheetSheet[];
  totalEntries: number;
  openCount: number;
  highPriorityOpenCount: number;
  investigatedCount: number;
  doneCount: number;
  aiAnalyzedAt?: string | null;
  aiSummary?: string | null;
  entries: StaffCommunicationEntry[];
}

export interface MaintenanceLogSummary {
  propertyId: PropertyId;
  propertyName: string;
  sharePointUrl: string;
  sharePointFileName: string;
  lastSyncedAt?: string | null;
  lastSyncStatus?: string | null;
  sourceReportNames: string[];
  sheets: KnowledgeSpreadsheetSheet[];
  totalEntries: number;
  openCount: number;
  highPriorityOpenCount: number;
  investigatedCount: number;
  doneCount: number;
  totalEstimatedCostExGst?: number | null;
  aiAnalyzedAt?: string | null;
  aiSummary?: string | null;
  entries: MaintenanceLogEntry[];
}

export interface BriefingScheduleStatus {
  enabled: boolean;
  timezone: string;
  emailTimes: string[];
  offsetMinutes: number;
  briefingTimes: string[];
  currentSlotKey: string | null;
  currentSlotLabel: string | null;
  nextBriefingAtLabel: string;
  nextEmailRunLabel: string;
  lastAutoRunSlot?: string | null;
  lastAutoRunAt?: string | null;
  lastAutoRunSummary?: string | null;
}

export interface DailyBriefingArrivalItem {
  id: string;
  guestName: string;
  site: string;
  arrivalTime: string;
  status: string;
  note: string;
  checkedIn?: boolean;
  checkedInAt?: string;
  checkedInBy?: string;
}

export interface DailyBriefingDepartureItem {
  id: string;
  guestName: string;
  site: string;
  departureTime: string;
  status: string;
  checkedOut?: boolean;
  checkedOutAt?: string;
  checkedOutBy?: string;
}

export type StayingSiteGroup = 'powered_unpowered' | 'annual' | 'other_onsite' | 'waitlist';

export interface StayingGuestRecord {
  id: string;
  bookingRef?: string;
  name: string;
  site: string;
  category?: string;
  siteGroup?: StayingSiteGroup;
  guestsCount?: number;
  adults?: number;
  children?: number;
  infants?: number;
  pets?: number;
  paxBreakdown?: string;
  mobilePhone?: string;
  phone?: string;
  email?: string;
  carRego?: string;
  isAnnual?: boolean;
  isWaitlist?: boolean;
  groupName?: string;
  stayDates: string;
  followUpNeeded: boolean;
  note: string;
}

export interface DailyReportBriefing {
  propertyId: PropertyId;
  propertyName: string;
  briefingDate: string;
  generatedAt: string;
  generatedBy: string;
  triggerSlot?: string;
  sourceReportIds: string[];
  sourceReportNames: string[];
  excludedSupersededReportNames?: string[];
  executiveSummary: string;
  metrics: {
    arrivalsCount: number;
    checkedInCount?: number;
    departuresCount: number;
    checkedOutCount?: number;
    potentialTotalGuestsCount?: number;
    totalGuestsCount?: number;
    annualGuestsCount?: number;
    annualSitesCount?: number;
    inHouseCount: number;
    stayingListBookingsCount?: number;
    annualBookingsCount?: number;
    inHouseBookingsCount?: number;
    onsitePotentialGuestsCount?: number;
    onsiteBookingsCount?: number;
    poweredUnpoweredGuestsCount?: number;
    poweredUnpoweredBookingsCount?: number;
    annualPhysicalSiteGuestsCount?: number;
    annualPhysicalSitesCount?: number;
    waitlistGuestsExcludedCount?: number;
    waitlistBookingsExcludedCount?: number;
    stayingListSourceName?: string | null;
    stayingListReportDate?: string | null;
    stayingListContactReferenceName?: string | null;
    stayingListContactMatchedCount?: number;
    stayingListGroupBookingsCount?: number;
    stayingListUsingFallback?: boolean;
    bookedSitesCount?: number;
    totalParkSites?: number;
    occupancyPercent?: number | null;
    enquiriesCount: number;
    tasksCount: number;
    highUrgencyCount: number;
    staffCommsCount?: number;
    staffCommsOpenCount?: number;
    maintenanceLogCount?: number;
    maintenanceOpenCount?: number;
    occupancyLabel?: string;
    revenueLabel?: string;
    financialTaxBasis?: 'Ex-GST';
  };
  attentionItems: DailyBriefingAttentionItem[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
  guests: StayingGuestRecord[];
  enquiries: Array<{ id: string; contactName: string; topic: string; priority: 'High' | 'Normal'; status: string; summary: string }>;
  tasks: DailyBriefingTaskItem[];
  automations: DailyBriefingAutomationItem[];
  surveyIssues: SurveyIssueItem[];
  surveyPraises: SurveyPraiseItem[];
  staffCommunications?: StaffCommunicationEntry[];
  maintenanceLog?: MaintenanceLogEntry[];
}

export interface OperationalSummary {
  propertyId: PropertyId;
  propertyName: string;
  isSynthetic: boolean;
  dataSourceLabel?: string;
  briefingDate?: string | null;
  briefingGeneratedAt?: string | null;
  briefingSchedule?: BriefingScheduleStatus;
  executiveSummary?: string | null;
  sourceReportNames?: string[];
  excludedSupersededReportNames?: string[];
  activeReportsCount?: number;
  occupancyLabel?: string | null;
  occupancyPercent?: number | null;
  bookedSitesCount?: number | null;
  totalParkSites?: number | null;
  configuredFullParkSites?: number | null;
  revenueLabel?: string | null;
  financialTaxBasis?: 'Ex-GST';
  arrivalsCount: number;
  checkedInCount: number;
  departuresCount: number;
  checkedOutCount: number;
  potentialTotalGuestsCount?: number;
  totalGuestsCount?: number;
  annualGuestsCount?: number;
  annualSitesCount?: number;
  guestsCount: number;
  stayingListBookingsCount?: number;
  annualBookingsCount?: number;
  inHouseBookingsCount?: number;
  onsitePotentialGuestsCount?: number;
  onsiteBookingsCount?: number;
  poweredUnpoweredGuestsCount?: number;
  poweredUnpoweredBookingsCount?: number;
  annualPhysicalSiteGuestsCount?: number;
  annualPhysicalSitesCount?: number;
  waitlistGuestsExcludedCount?: number;
  waitlistBookingsExcludedCount?: number;
  stayingListSourceName?: string | null;
  stayingListReportDate?: string | null;
  stayingListContactReferenceName?: string | null;
  stayingListContactMatchedCount?: number;
  stayingListGroupBookingsCount?: number;
  stayingListUsingFallback?: boolean;
  enquiriesCount: number;
  tasksCount: number;
  highUrgencyCount: number;
  staffCommsCount?: number;
  staffCommsOpenCount?: number;
  maintenanceLogCount?: number;
  maintenanceOpenCount?: number;
  automationRecommendationsCount: number;
  automationSupportingRecordsCount: number;
  attentionItems?: DailyBriefingAttentionItem[];
  arrivals: DailyBriefingArrivalItem[];
  departures: DailyBriefingDepartureItem[];
  guests: StayingGuestRecord[];
  enquiries: Array<{ id: string; contactName: string; topic: string; priority: 'High' | 'Normal'; status: string; summary: string }>;
  tasks: DailyBriefingTaskItem[];
  automations: DailyBriefingAutomationItem[];
  surveyIssues: SurveyIssueItem[];
  surveyPraises: SurveyPraiseItem[];
  staffCommunications?: StaffCommunicationEntry[];
  maintenanceLog?: MaintenanceLogEntry[];
  staffCommsSharePointUrl?: string;
  maintenanceSharePointUrl?: string;
  deniedModules: string[];
}

export type DashboardSnapshotSlotKey = '07:00' | '12:00' | '16:00';

export interface DashboardSlotSnapshot {
  slot: DashboardSnapshotSlotKey;
  slotLabel: '07:00 Morning' | '12:00 Midday' | '16:00 Afternoon';
  capturedAt: string;
  capturedDateLocal: string;
  capturedTimeLocal: string;
  capturedBy: string;
  captureSource: 'auto' | 'manual' | 'briefing';
  briefingGeneratedAt: string;
  shortStayBooked: number;
  totalShortStaySites: number;
  shortStayOccupancyPercent: number | null;
  bookedSitesCount: number | null;
  totalParkSites: number | null;
  fullParkOccupancyPercent: number | null;
  annualSitesCount: number;
  annualGuestsCount: number;
  inHouseGuests: number;
  inHouseBookingsCount: number;
  potentialTotalGuests: number;
  stayingListBookingsCount: number;
  arrivalsCount: number;
  checkedInCount: number;
  departuresCount: number;
  checkedOutCount: number;
  revenueLabel: string;
  revenueExGst: number | null;
  attentionOpenCount: number;
  tasksOpenCount: number;
  highUrgencyCount: number;
  staffCommsOpenCount: number;
  maintenanceOpenCount: number;
  activeReportsCount: number;
  sourceReportNames: string[];
  executiveSummary: string;
}

export interface DailyDashboardReport {
  id: string;
  propertyId: PropertyId;
  propertyName: string;
  reportDate: string;
  timezone: string;
  latestSlot: DashboardSnapshotSlotKey;
  slot0700?: DashboardSlotSnapshot;
  slot1200?: DashboardSlotSnapshot;
  slot1600?: DashboardSlotSnapshot;
  updatedByUid: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export type BscpMirrorSyncSource =
  | 'Gmail Email JSON (Auto)'
  | 'BSCP Navigator Push'
  | 'BSCP Navigator Pull'
  | 'BSCP JSON URL (Auto)'
  | 'Google Drive JSON (Auto)'
  | 'BSCP JSON Bundle'
  | 'Window Bridge'
  | 'HBA Synced Logs';

export type BscpMirrorScope = 'office' | 'maintenance' | 'full-app';

export interface BscpStaffCommunicationsMirror {
  propertyId: PropertyId;
  propertyName: string;
  masterUrl: string;
  officeUrl: string;
  maintenanceUrl: string;
  fullAppUrl: string;
  officeJsonUrl: string;
  maintenanceJsonUrl: string;
  driveOfficeFileMatch: string;
  driveMaintenanceFileMatch: string;
  gmailInboxAddress: string;
  lastOfficeEmailId: string | null;
  lastMaintenanceEmailId: string | null;
  lastEmailSubject: string | null;
  lastEmailReceivedAt: string | null;
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  lastAutoSyncAt: string | null;
  nextAutoSyncAt: string | null;
  lastAutoSyncStatus: string | null;
  lastSyncedAt: string | null;
  lastSyncSource: BscpMirrorSyncSource | null;
  lastSyncNote: string | null;
  staffAuthConfigured: boolean;
  officeEntries: StaffCommunicationEntry[];
  maintenanceEntries: MaintenanceLogEntry[];
  officeOpenCount: number;
  officeHighPriorityOpenCount: number;
  officeDoneCount: number;
  maintenanceOpenCount: number;
  maintenanceHighPriorityOpenCount: number;
  maintenanceDoneCount: number;
  totalEntries: number;
  openCount: number;
  highPriorityOpenCount: number;
  doneCount: number;
}

export type ActiveWorkspaceView =
  | 'dashboard'
  | 'today'
  | 'history'
  | 'enquiries'
  | 'guests'
  | 'tasks'
  | 'communications'
  | 'maintenance'
  | 'park-map'
  | 'notes'
  | 'bscp-navigator'
  | 'surveys'
  | 'assistant'
  | 'workspace'
  | 'knowledge'
  | 'reports'
  | 'automations'
  | 'marketing'
  | 'mapping'
  | 'capture'
  | 'status'
  | 'budget-recommendations';
