import type {
  HbaCapability,
  HbaIdentity,
  HbaProperty,
  KnowledgeSource,
  OperationalSummary,
  PropertyId,
} from '../../src/types/hba.ts';
import { getAutomationsForProperty } from '../../src/hub/data/automationsData.js';
import { getEnquiriesForProperty } from '../../src/hub/data/enquiryData.js';
import { getGuestsForProperty } from '../../src/hub/data/guestData.js';
import { getTasksForProperty } from '../../src/hub/data/tasksData.js';
import { getTodayDataForProperty } from '../../src/hub/data/todayData.js';

export const HBA_PROPERTIES: HbaProperty[] = [
  {
    id: 'BSCP',
    name: 'Bridport Seaside Caravan Park',
    shortCode: 'BSCP',
    pmsProvider: 'NewBook',
    pmsStatus: 'Not connected',
    location: 'Bridport, Tasmania',
    timezone: 'Australia/Hobart',
  },
  {
    id: 'DEMO-RMS',
    name: 'Demo RMS Holiday Park',
    shortCode: 'DEMO-RMS',
    pmsProvider: 'RMS',
    pmsStatus: 'Not connected',
    location: 'Devonport, Tasmania',
    timezone: 'Australia/Hobart',
  },
];

export const HBA_IDENTITIES: HbaIdentity[] = [
  {
    id: 'phil',
    name: 'Phil',
    role: 'admin',
    profileTitle: 'Administrator / Manager (Demonstration)',
    note: 'Full multi-property demonstration profile with all HBA Admin Hub modules and Knowledge governance.',
    identityMode: 'Demonstration',
    assignedProperties: ['BSCP', 'DEMO-RMS'],
    capabilities: [
      'dashboard.view',
      'today.view',
      'guests.view',
      'enquiries.view',
      'tasks.view',
      'reports.view',
      'assistant.view',
      'automations.view',
      'settings.view',
      'knowledge.view',
      'knowledge.manage',
      'mapping.view',
      'marketing.view',
    ],
  },
  {
    id: 'morgan',
    name: 'Morgan',
    role: 'manager',
    profileTitle: 'Park Operations Manager — BSCP Only (Demonstration)',
    note: 'Assigned solely to Bridport Seaside Caravan Park (BSCP). Cross-property access to DEMO-RMS fails closed.',
    identityMode: 'Demonstration',
    assignedProperties: ['BSCP'],
    capabilities: [
      'dashboard.view',
      'today.view',
      'guests.view',
      'enquiries.view',
      'tasks.view',
      'reports.view',
      'assistant.view',
      'automations.view',
      'knowledge.view',
      'settings.view',
    ],
  },
  {
    id: 'casey',
    name: 'Casey',
    role: 'viewer',
    profileTitle: 'Front Desk / Reception — No Reports Access (Demonstration)',
    note: 'Assigned to BSCP with reception modules and Knowledge viewing, without reports.view or knowledge.manage.',
    identityMode: 'Demonstration',
    assignedProperties: ['BSCP'],
    capabilities: [
      'dashboard.view',
      'today.view',
      'guests.view',
      'enquiries.view',
      'tasks.view',
      'assistant.view',
      'knowledge.view',
      'settings.view',
    ],
  },
  {
    id: 'riley',
    name: 'Riley',
    role: 'viewer',
    profileTitle: 'Grounds & Maintenance — Restricted (Demonstration)',
    note: 'Assigned to BSCP with Today and Tasks only. Lacks knowledge.view, guests.view, enquiries.view, and reports.view.',
    identityMode: 'Demonstration',
    assignedProperties: ['BSCP'],
    capabilities: ['today.view', 'tasks.view', 'assistant.view'],
  },
  {
    id: 'jamie',
    name: 'Jamie',
    role: 'viewer',
    profileTitle: 'Planning-Only User — BSCP (Demonstration)',
    note: 'Assistant and Automation planning access without operational source modules (Today, Guests, Enquiries, Tasks).',
    identityMode: 'Demonstration',
    assignedProperties: ['BSCP'],
    capabilities: ['assistant.view', 'automations.view', 'settings.view'],
  },
  {
    id: 'avery',
    name: 'Avery',
    role: 'viewer',
    profileTitle: 'Unassigned Staff Profile (Demonstration)',
    note: 'Has no assigned properties. Demonstrates fail-closed property boundary enforcement.',
    identityMode: 'Demonstration',
    assignedProperties: [],
    capabilities: ['assistant.view', 'knowledge.view', 'settings.view'],
  },
  {
    id: 'unknown',
    name: 'Unauthenticated Identity',
    profileTitle: 'No HBA User Mapping',
    note: 'Unmapped or unauthenticated caller. Fails closed across all properties and modules.',
    identityMode: 'Unauthenticated',
    assignedProperties: [],
    capabilities: [],
  },
];

export const INITIAL_KNOWLEDGE_CATEGORIES: string[] = [
  'Operations',
  'WHS',
  'Emergency Management',
  'Guest Service',
  'PMS Guidance',
  'Management',
  'Training',
  'HBA System Guidance',
];

const BASELINE_TIMESTAMP = '2026-11-01T00:00:00.000Z';

export const INITIAL_KNOWLEDGE_SOURCES: KnowledgeSource[] = [
  {
    id: 'KB-HBA-001',
    title: 'HBA Operational AI Governance & Read-Only Boundary Guide',
    category: 'HBA System Guidance',
    authority: 'HBA Platform Governance (Demonstration Sample)',
    sourceType: 'System Governance Reference',
    propertyScope: 'Organisation-wide',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: 'v1.3',
    owner: 'HBA Administration',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-HBA-001',
    citationLabel: 'HBA Operational AI Governance & Read-Only Boundary Guide, v1.3',
    summary:
      'Defines read-only operational AI boundaries, fail-closed property isolation, and the mandatory distinction between available Knowledge and approved AI grounding sources.',
    contentText: `# HBA Operational AI Governance & Read-Only Boundary Guide (v1.3)

**Notice:** Demonstration governance sample for HBA Admin Hub.

## 1. Authority & Security Boundaries
- HBA Admin Hub controls identity, property assignment, module capabilities, approved Knowledge, and permitted actions.
- HBA AI never grants itself additional permissions and fails closed whenever identity, property assignment, or required module capability is missing.
- Knowledge sources scoped to a specific property (for example BSCP or DEMO-RMS) are strictly isolated and never exposed across property boundaries.

## 2. Read-Only Operational Boundary
- HBA AI may summarise, analyse, compare, explain, draft, and prioritise operational workload.
- HBA AI must NOT modify PMS reservations, edit guest profiles, complete tasks, process refunds or payments, send guest emails/SMS, or execute automations.
- Any requested write action must be returned as a read-only proposed action intent for future HBA backend verification and human confirmation.

## 3. AI Grounding Eligibility Rule
A Knowledge document may only be used as authoritative AI grounding when all five conditions hold:
1. The active identity has permission to view the source.
2. The active identity is assigned to the relevant property (or the source is Organisation-wide).
3. Approval status is set to Approved.
4. Grounding eligibility is explicitly enabled (Yes).
5. Review status is Current (not Draft, Review due, or Superseded).

## 4. Source Attribution
Responses must distinguish clearly between Saved NewBook/PMS Reports, Synthetic HBA Operational Data, Approved Work Knowledge, External Web Information, and General AI Knowledge.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-BSCP-002',
    title: 'BSCP Emergency & Severe Weather Triage Quick-Reference',
    category: 'Emergency Management',
    authority: 'BSCP Park Management (Demonstration Sample)',
    sourceType: 'Emergency Quick-Reference',
    propertyScope: 'BSCP',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: 'v2.1',
    owner: 'BSCP Park Manager',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-BSCP-002',
    citationLabel: 'BSCP Emergency & Severe Weather Triage Quick-Reference, v2.1',
    summary:
      'Demonstration sample emergency triage checklist for Bridport Seaside Caravan Park covering severe coastal wind alerts, power isolation, and primary assembly area verification.',
    contentText: `# BSCP Emergency & Severe Weather Triage Quick-Reference (v2.1)

**Notice:** Controlled demonstration sample for Bridport Seaside Caravan Park (BSCP). Replace with Council-approved site emergency plan before live operational reliance.

## 1. Immediate Life-Safety Escalation
- Call 000 immediately for fire, medical emergency, or life-threatening incidents.
- Notify the On-Duty Park Manager and confirm site access gates are clear for emergency vehicles.

## 2. Coastal Severe Wind & Storm Checklist
- Monitor Bureau of Meteorology (BOM) coastal warnings and Tasmania SES advisories.
- Inspect foreshore powered sites and unpowered tent pads for unsecured awnings, annexes, and loose equipment.
- Advise incoming guests on exposed foreshore sites of wind conditions during check-in and consider relocating light tents where safe capacity permits.
- Confirm emergency lighting in amenities blocks and test backup communications prior to dusk.

## 3. Assembly & Roll Verification
- Primary assembly point: Front Reception Forecourt / Main Entry Carpark (unless directed otherwise by emergency services).
- Use the current In-House Guests report from NewBook to assist emergency responders with occupancy checks.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-BSCP-003',
    title: 'BSCP Guest Check-In, Late Arrival & Site Allocation Procedure',
    category: 'Guest Service',
    authority: 'BSCP Front Office (Demonstration Sample)',
    sourceType: 'Operating Procedure',
    propertyScope: 'BSCP',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: 'v1.4',
    owner: 'BSCP Reception Lead',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-BSCP-003',
    citationLabel: 'BSCP Guest Check-In, Late Arrival & Site Allocation Procedure, v1.4',
    summary:
      'Demonstration sample guest service workflow covering standard check-in verification, after-hours key-safe handovers, and caravan length/power compatibility checks at BSCP.',
    contentText: `# BSCP Guest Check-In, Late Arrival & Site Allocation Procedure (v1.4)

**Notice:** Demonstration sample operating procedure for Bridport Seaside Caravan Park (BSCP).

## 1. Pre-Arrival Verification (09:00–11:00)
- Review the daily Arrivals list and verify caravan/motorhome overall length (including drawbar) against allocated powered or drive-through sites.
- Confirm any pet-friendly site flags, accessibility requests (such as step-free cabin access), or linked family group bookings before noon.
- Flag unpaid balances or missing vehicle registration details for front-desk follow-up prior to arrival.

## 2. Standard Check-In (14:00 onwards)
- Confirm guest contact mobile number, vehicle registration, and number of adults/children/pets.
- Issue boom-gate PIN, site map highlighting nearest amenities and dump point, and quiet-hours reminder (22:00–07:00).

## 3. After-Hours / Late Arrivals (After 17:30)
- Contact guests arriving after reception close by 16:00 to confirm estimated arrival time and balance settlement.
- Place welcome pack, cabin key (if applicable), and site directions in the Reception Late Arrival Safe and send the safe code via the park's authorised messaging workflow.
- Log late-arrival handovers in the evening shift notes for the morning reception check.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-HBA-004',
    title: 'HBA Caravan Park WHS Hazard Reporting & Contractor Sign-In Standard',
    category: 'WHS',
    authority: 'HBA Operations & Safety (Demonstration Sample)',
    sourceType: 'WHS Reference',
    propertyScope: 'Organisation-wide',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: 'v1.2',
    owner: 'HBA Safety Coordinator',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-HBA-004',
    citationLabel: 'HBA Caravan Park WHS Hazard Reporting & Contractor Sign-In Standard, v1.2',
    summary:
      'Organisation-wide demonstration WHS checklist covering electrical pedestal faults, slip/trip isolation, and mandatory contractor induction sign-in before work commences.',
    contentText: `# HBA Caravan Park WHS Hazard Reporting & Contractor Sign-In Standard (v1.2)

**Notice:** Demonstration WHS reference for HBA multi-property operations.

## 1. Immediate Hazard Make-Safe
- Electrical pedestals, power outlet faults, water main leaks, fallen limbs, or cabin structural defects must be isolated immediately with cones/barrier tape and tagged out of service.
- Do not allow guest check-in onto a site with an unresolved electrical or safety defect; reassign the booking and log a High Urgency maintenance task.

## 2. Contractor Sign-In & Induction
- All external trades (electrical, plumbing, gas, tree works) must sign in at Reception prior to entering guest areas.
- Verify current trade licence and public liability insurance certificate before issuing master keys or permitting work near occupied sites.

## 3. Incident Escalation
- Any guest or staff injury, near-miss involving electricity/gas, or notifiable incident must be escalated immediately to the Park Manager and documented in the WHS Incident Register on the same shift.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-BSCP-005',
    title: 'NewBook Daily Export & End-of-Day Reconciliation Notes (Draft)',
    category: 'PMS Guidance',
    authority: 'BSCP Administration (Draft — Not Approved)',
    sourceType: 'Working Draft',
    propertyScope: 'BSCP',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Draft',
    groundingEligible: false,
    reviewStatus: 'Draft',
    version: 'v0.4-draft',
    owner: 'BSCP Office Admin',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-BSCP-005',
    citationLabel: 'NewBook Daily Export & End-of-Day Reconciliation Notes (Draft), v0.4-draft',
    summary:
      'Unapproved working draft describing manual CSV/PDF export steps from NewBook into the HBA Reports Directory. Excluded from AI grounding until formally approved.',
    contentText: `# NewBook Daily Export & End-of-Day Reconciliation Notes (v0.4-draft)

**Status:** Working draft — NOT approved for authoritative AI grounding.

## Proposed Daily Export Routine
1. Open NewBook via the HBA Reports & NewBook workspace.
2. Export Arrivals/Departures, In-House Guests, and End-of-Day Banking Summary as CSV or PDF.
3. Upload the exported files into the property Reports Directory so authorised managers can review and ground operational analysis on real figures.

*Pending final finance sign-off on GST coding and trust-account variance thresholds.*`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-BSCP-006',
    title: 'BSCP Peak Season Cabin Turnaround & Housekeeping Roster',
    category: 'Operations',
    authority: 'BSCP Housekeeping Lead (Review Due)',
    sourceType: 'Operations Manual',
    propertyScope: 'BSCP',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Review due',
    groundingEligible: false,
    reviewStatus: 'Review due',
    version: 'v1.0',
    owner: 'BSCP Housekeeping Supervisor',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-BSCP-006',
    citationLabel: 'BSCP Peak Season Cabin Turnaround & Housekeeping Roster, v1.0',
    summary:
      'Prior-season cabin cleaning turnaround checklist currently flagged Review due. Excluded from AI grounding until updated for the upcoming summer peak roster.',
    contentText: `# BSCP Peak Season Cabin Turnaround & Housekeeping Roster (v1.0)

**Status:** Review due — excluded from AI grounding until seasonal timings are re-approved.

- Standard checkout: 10:00; standard cabin check-in: 14:00.
- Prioritise same-day back-to-back cabin arrivals before deep cleans on vacant units.
- Verify smoke alarm test indicator, kitchenette inventory, and deck safety latch during every turnaround.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-HBA-007',
    title: 'Multi-Property Occupancy & Yield Benchmarking Reference Notes',
    category: 'Management',
    authority: 'HBA Management (Reference Only)',
    sourceType: 'Reference Document',
    propertyScope: 'Organisation-wide',
    accessScope: ['knowledge.view', 'reports.view'],
    approvalStatus: 'Reference only',
    groundingEligible: false,
    reviewStatus: 'Current',
    version: 'v1.1',
    owner: 'HBA Portfolio Manager',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-HBA-007',
    citationLabel: 'Multi-Property Occupancy & Yield Benchmarking Reference Notes, v1.1',
    summary:
      'Management-restricted background notes on seasonal occupancy tracking and RevPAR comparisons. Marked Reference only and not eligible for authoritative AI grounding.',
    contentText: `# Multi-Property Occupancy & Yield Benchmarking Reference Notes (v1.1)

**Status:** Reference only — restricted to profiles with reports.view and excluded from authoritative AI grounding.

- Track powered sites, unpowered sites, and self-contained cabins separately when comparing shoulder-season occupancy.
- Pair saved NewBook/RMS Occupancy & Revenue exports with local coastal event calendars before adjusting seasonal tariff bands.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
  {
    id: 'KB-RMS-001',
    title: 'Demo RMS Property Front Desk & Daily Movement Overview',
    category: 'PMS Guidance',
    authority: 'Demo RMS Management (Demonstration Sample)',
    sourceType: 'Operating Procedure',
    propertyScope: 'DEMO-RMS',
    accessScope: ['knowledge.view'],
    approvalStatus: 'Approved',
    groundingEligible: true,
    reviewStatus: 'Current',
    version: 'v1.0',
    owner: 'Demo RMS Manager',
    retrievalStatus: 'Indexed (Local text)',
    citationId: 'CIT-RMS-001',
    citationLabel: 'Demo RMS Property Front Desk & Daily Movement Overview, v1.0',
    summary:
      'Property-isolated demonstration guidance for Demo RMS Holiday Park covering RMS daily movement checks and morning shift handover.',
    contentText: `# Demo RMS Property Front Desk & Daily Movement Overview (v1.0)

**Notice:** Demonstration sample scoped exclusively to Demo RMS Holiday Park (DEMO-RMS).

## Morning Shift Checklist
- Review RMS Arrivals & Departures movement sheet by 08:30.
- Confirm cabin housekeeping readiness and verify any balance-due flags before guest arrival.
- Escalate urgent maintenance or utility faults to the Duty Supervisor before reallocating sites.`,
    isDemonstrationSample: true,
    updatedAt: BASELINE_TIMESTAMP,
  },
];

function mapSourceModuleToCapability(sourceModule: string): HbaCapability {
  switch (sourceModule) {
    case 'Today':
      return 'today.view';
    case 'Enquiries':
      return 'enquiries.view';
    case 'Guests':
      return 'guests.view';
    case 'Tasks':
      return 'tasks.view';
    case 'Reports':
      return 'reports.view';
    default:
      return 'today.view';
  }
}

/**
 * Builds the BSCP operational summary directly from the unified HBA Admin Hub
 * V0.3/V0.4/V0.5/V0.6/V0.9 selectors so HBA AI and all Hub views share a single
 * source of truth for synthetic operational records.
 */
function buildBscpOperationalFromHub(): OperationalSummary {
  const scope = {
    organisationId: 'hospitality-business-assist',
    propertyId: 'bridport-seaside',
    pmsProvider: 'newbook' as const,
  };

  const today = getTodayDataForProperty(scope);
  const guestsData = getGuestsForProperty(scope);
  const enquiriesData = getEnquiriesForProperty(scope);
  const tasksData = getTasksForProperty(scope);
  const automationsData = getAutomationsForProperty(scope);

  const arrivals = (today.arrivals || []).map((a: Record<string, unknown>) => ({
    id: String(a.externalReference || a.id || ''),
    guestName: String(a.guestDisplayName || ''),
    site: `${String(a.accommodationName || '')} (${String(a.accommodationCategory || '')})`,
    arrivalTime: `${String(a.estimatedArrivalTime || 'TBD')}${a.isLateArrival ? ' (Late Arrival)' : ''}`,
    status: `${String(a.checkInStatus || '')}${a.hasBalance ? ` · Balance ${String(a.balanceDisplay || '')}` : ''}${!a.siteReady ? ' · Site Not Ready' : ''}`,
    note: String(a.specialRequirements || a.operationalNotes || 'Standard arrival.'),
  }));

  const departures = (today.departures || []).map((d: Record<string, unknown>) => ({
    id: String(d.externalReference || d.id || ''),
    guestName: String(d.guestDisplayName || ''),
    site: `${String(d.accommodationName || '')} (${String(d.accommodationCategory || '')})`,
    departureTime: String(d.dueOutTime || '10:00'),
    status: `${String(d.bookingStatus || '')}${d.hasBalance ? ` · Balance ${String(d.balanceDisplay || '')}` : ''}`,
  }));

  const guests = (guestsData.guests || []).map((g: Record<string, unknown>) => {
    const activeBooking = (g.currentBooking || (Array.isArray(g.futureBookings) ? g.futureBookings[0] : null)) as Record<string, unknown> | null;
    const balance = g.currentBalanceSummary as { hasBalance?: boolean; balanceDisplay?: string } | undefined;
    const openEnquiries = Array.isArray(g.openEnquiries) ? g.openEnquiries : [];
    const notesParts: string[] = [];
    if (balance?.hasBalance) notesParts.push(`Balance ${balance.balanceDisplay ?? 'outstanding'}`);
    if (g.accessibilityNotesPresent) notesParts.push('Accessibility requirement noted');
    if (openEnquiries.length > 0) notesParts.push(`${openEnquiries.length} open enquir${openEnquiries.length === 1 ? 'y' : 'ies'}`);
    if (g.repeatGuest) notesParts.push('Repeat guest');
    return {
      id: String(g.id || ''),
      name: String(g.displayName || ''),
      site: activeBooking ? String(activeBooking.accommodationName || 'Unassigned') : 'No active site',
      stayDates: activeBooking
        ? `${String(activeBooking.arrivalDate || '')} → ${String(activeBooking.departureDate || '')}`
        : String(g.stayStatusLabel || 'No active booking'),
      followUpNeeded: Boolean(g.requiresAttention || balance?.hasBalance || openEnquiries.length > 0),
      note: notesParts.join(' · ') || 'No outstanding follow-up flags.',
    };
  });

  const enquiries = (enquiriesData.enquiries || []).map((e: Record<string, unknown>) => ({
    id: String(e.id || ''),
    contactName: String(e.guestDisplayName || ''),
    topic: `${String(e.category || '')}: ${String(e.subject || '')}`,
    priority: (e.priority === 'Urgent' || e.priority === 'High' ? 'High' : 'Normal') as 'High' | 'Normal',
    status: String(e.status || ''),
    summary: String(e.summary || e.messagePreview || ''),
  }));

  const tasks = (tasksData.tasks || []).map((t: Record<string, unknown>) => ({
    id: String(t.id || ''),
    title: String(t.title || ''),
    area: String(t.category || t.source || 'Operations'),
    urgency: (t.urgency === 'high' ? 'High' : t.urgency === 'medium' ? 'Medium' : 'Low') as 'High' | 'Medium' | 'Low',
    status: String(t.status || ''),
    relatedRef: typeof t.linkedBookingReference === 'string' ? t.linkedBookingReference : undefined,
    receivedDate: typeof t.createdDate === 'string' ? t.createdDate : new Date().toISOString().slice(0, 10),
    resolutionStatus: (String(t.status || '').toLowerCase() === 'complete' ? 'Done' : 'Open') as 'Open' | 'Investigated' | 'Done',
  }));

  const automations = (automationsData.recommendations || []).map((rec: Record<string, unknown>) => ({
    id: String(rec.id || ''),
    title: String(rec.title || ''),
    currentBehaviour: String(rec.problem || ''),
    proposedBehaviour: String(rec.futureAction || ''),
    supportingRecords: Number(rec.supportingCount || 0),
    requiredModule: mapSourceModuleToCapability(String(rec.sourceModule || 'Today')),
    evidenceNote: `${String(rec.readiness || '')} · ${String(rec.limitations || '')}`,
  }));

  const highUrgencyCount = tasks.filter((t: { urgency: string; status: string }) => t.urgency === 'High' && t.status !== 'Complete').length;

  return {
    propertyId: 'BSCP',
    propertyName: 'Bridport Seaside Caravan Park',
    isSynthetic: true,
    dataSourceLabel: 'Synthetic Hub V1.3 Baseline · Use Reports & NewBook tab to save live reports',
    arrivalsCount: arrivals.length,
    checkedInCount: arrivals.filter((a: { status: string }) => /checked[\s-]?in/i.test(a.status)).length,
    departuresCount: departures.length,
    checkedOutCount: departures.filter((d: { status: string }) => /checked[\s-]?out|departed/i.test(d.status)).length,
    guestsCount: guests.length,
    enquiriesCount: enquiries.length,
    tasksCount: tasks.length,
    highUrgencyCount,
    automationRecommendationsCount: automations.length,
    automationSupportingRecordsCount: automations.reduce(
      (sum: number, item: { supportingRecords: number }) => sum + item.supportingRecords,
      0
    ),
    arrivals,
    departures,
    guests,
    enquiries,
    tasks,
    automations,
    surveyIssues: [],
    surveyPraises: [],
    deniedModules: [],
  };
}

export const SYNTHETIC_OPERATIONAL_DATA: Record<PropertyId, OperationalSummary> = {
  BSCP: buildBscpOperationalFromHub(),
  'DEMO-RMS': {
    propertyId: 'DEMO-RMS',
    propertyName: 'Demo RMS Holiday Park',
    isSynthetic: true,
    dataSourceLabel: 'Limited RMS Demonstration State · No BSCP records carried across',
    arrivalsCount: 0,
    checkedInCount: 0,
    departuresCount: 0,
    checkedOutCount: 0,
    guestsCount: 0,
    enquiriesCount: 0,
    tasksCount: 0,
    highUrgencyCount: 0,
    automationRecommendationsCount: 0,
    automationSupportingRecordsCount: 0,
    arrivals: [],
    departures: [],
    guests: [],
    enquiries: [],
    tasks: [],
    automations: [],
    surveyIssues: [],
    surveyPraises: [],
    deniedModules: [],
  },
};
