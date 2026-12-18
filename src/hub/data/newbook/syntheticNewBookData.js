/**
 * SyntheticNewBookDataProvider source data (V0.3).
 *
 * Every value here is a SYNTHETIC DEMONSTRATION VALUE. Nothing is real guest, booking, account or financial data,
 * and nothing was retrieved from NewBook. The shapes are informed by documented NewBook operational concepts
 * (bookings, guests, accommodation categories, sites, balances/charges, tasks) but do NOT reproduce NewBook API payloads.
 *
 * Field categories used in comments:
 *   [NB]  NewBook-aligned concept
 *   [HBA] HBA operational field introduced by HBA Admin Hub
 *   [SYN] Synthetic demonstration value
 *
 * Components must not import this file. Access goes through src/data/todayData.js, which enforces property context.
 */

export const SYNTHETIC_NEWBOOK_DATASET = Object.freeze({
  organisationId: 'hospitality-business-assist',
  propertyId: 'bridport-seaside',
  pmsProvider: 'newbook'
});

// [NB] guest concept; [SYN] values; contact details are masked and obviously fictional.
export const syntheticGuests = [
  { id: 'NBG-DEMO-2001', displayName: 'Taylor Morgan', mobileMasked: '04•• ••• 001', emailMasked: 't•••@example.invalid', repeatGuest: true, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2002', displayName: 'Casey Rivers', mobileMasked: '04•• ••• 002', emailMasked: 'c•••@example.invalid', repeatGuest: false, communicationPreference: 'SMS', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2003', displayName: 'Jordan Lee', mobileMasked: '04•• ••• 003', emailMasked: 'j•••@example.invalid', repeatGuest: true, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2004', displayName: 'Alex Quinn', mobileMasked: '04•• ••• 004', emailMasked: 'a•••@example.invalid', repeatGuest: false, communicationPreference: 'SMS', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2005', displayName: 'Morgan Blake', mobileMasked: '04•• ••• 005', emailMasked: 'm•••@example.invalid', repeatGuest: false, communicationPreference: 'Phone', accessibilityNotesPresent: true },
  { id: 'NBG-DEMO-2006', displayName: 'Riley Hart', mobileMasked: '04•• ••• 006', emailMasked: 'r•••@example.invalid', repeatGuest: false, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2007', displayName: 'Drew Sutton', mobileMasked: '04•• ••• 007', emailMasked: 'd•••@example.invalid', repeatGuest: true, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2008', displayName: 'Kai Nguyen', mobileMasked: '04•• ••• 008', emailMasked: 'k•••@example.invalid', repeatGuest: false, communicationPreference: 'SMS', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2009', displayName: 'Sky Warren', mobileMasked: '04•• ••• 009', emailMasked: 's•••@example.invalid', repeatGuest: true, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2010', displayName: 'Jesse Park', mobileMasked: '04•• ••• 010', emailMasked: 'j•••@example.invalid', repeatGuest: false, communicationPreference: 'SMS', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2011', displayName: 'Quinn Avery', mobileMasked: '04•• ••• 011', emailMasked: 'q•••@example.invalid', repeatGuest: false, communicationPreference: 'Email', accessibilityNotesPresent: false },
  { id: 'NBG-DEMO-2012', displayName: 'Blair Cole', mobileMasked: '04•• ••• 012', emailMasked: 'b•••@example.invalid', repeatGuest: true, communicationPreference: 'Phone', accessibilityNotesPresent: false }
];

// [NB] site/accommodation + category concepts. operationalStatus/cleanStatus/occupancyStatus are [HBA] reception views.
const site = (number, category, occupancyStatus, cleanStatus, operationalStatus = 'Available') => ({
  id: `NBS-DEMO-${number}`,
  siteNumber: number,
  displayName: `Site ${number}`,
  category,
  occupancyStatus,
  cleanStatus,
  operationalStatus
});

export const syntheticSites = [
  site('A12', 'Powered Site', 'Vacant', 'Ready'),
  site('B07', 'Powered Site', 'Vacant', 'Ready'),
  site('C04', 'Powered Site', 'Vacant', 'Ready'),
  site('D11', 'Unpowered Site', 'Vacant', 'Ready'),
  site('E02', 'Cabin', 'Vacant', 'Cleaning required'),
  site('A03', 'Powered Site', 'Occupied', 'Ready'),
  site('B15', 'Powered Site', 'Vacant', 'Cleaning required'),
  site('C09', 'Powered Site', 'Occupied', 'Ready'),
  site('F05', 'Powered Site', 'Occupied', 'Ready'),
  site('F08', 'Powered Site', 'Occupied', 'Ready'),
  site('G01', 'Unpowered Site', 'Occupied', 'Ready'),
  site('G06', 'Powered Site', 'Occupied', 'Ready', 'Maintenance review'),
  site('A01', 'Powered Site', 'Vacant', 'Ready'),
  site('A02', 'Powered Site', 'Vacant', 'Ready'),
  site('B01', 'Powered Site', 'Vacant', 'Ready'),
  site('B02', 'Powered Site', 'Vacant', 'Ready'),
  site('C01', 'Powered Site', 'Vacant', 'Ready'),
  site('D01', 'Unpowered Site', 'Vacant', 'Ready'),
  site('E01', 'Cabin', 'Vacant', 'Ready'),
  site('G02', 'Unpowered Site', 'Vacant', 'Ready')
];

// [NB] booking concept. Dates are day offsets from the operational date [HBA]; balances are cents [SYN].
const booking = (n, guestNumber, siteNumber, fields) => ({
  reference: `NB-DEMO-${n}`,
  guestId: `NBG-DEMO-${guestNumber}`,
  siteId: `NBS-DEMO-${siteNumber}`,
  adults: 2,
  children: 0,
  infants: 0,
  vehicles: 1,
  balanceCents: 0,
  source: 'Direct (synthetic)',
  requirements: '',
  notes: '',
  etaTime: '',
  dueOutTime: '',
  isLateArrival: false,
  ...fields
});

export const syntheticBookings = [
  booking(1001, 2001, 'A12', { arrivalOffset: 0, departureOffset: 3, etaTime: '12:30', status: 'Confirmed', checkInStatus: 'Ready for arrival', source: 'Website (synthetic)' }),
  booking(1002, 2002, 'B07', { arrivalOffset: 0, departureOffset: 2, etaTime: '14:00', status: 'Confirmed', checkInStatus: 'Not started', balanceCents: 18400, children: 2, notes: 'Balance to be reviewed by reception on arrival.' }),
  booking(1003, 2003, 'C04', { arrivalOffset: 0, departureOffset: 4, etaTime: '15:15', status: 'Confirmed', checkInStatus: 'Online check-in started', source: 'Online travel agent (synthetic)' }),
  booking(1004, 2004, 'D11', { arrivalOffset: 0, departureOffset: 1, etaTime: '17:40', status: 'Confirmed', checkInStatus: 'Not started', balanceCents: 9200, isLateArrival: true, notes: 'Guest advised arrival after office closes; arrival pack to be prepared.' }),
  booking(1005, 2005, 'E02', { arrivalOffset: 0, departureOffset: 5, etaTime: '16:00', status: 'Confirmed', checkInStatus: 'Not started', adults: 1, requirements: 'Step-free access to cabin; guest requests a clear pathway and a close parking space.' }),
  booking(1006, 2006, 'A03', { arrivalOffset: -3, departureOffset: 0, dueOutTime: '10:00', status: 'Departing', checkInStatus: 'Checked in', notes: 'Guest has not yet left the site.' }),
  booking(1007, 2007, 'B15', { arrivalOffset: -2, departureOffset: 0, dueOutTime: '10:00', status: 'Departed', checkInStatus: 'Checked in', adults: 1 }),
  booking(1008, 2008, 'C09', { arrivalOffset: -4, departureOffset: 0, dueOutTime: '10:00', status: 'Departing', checkInStatus: 'Checked in', balanceCents: 4500, notes: 'Extra firewood charge to be reviewed at check-out.' }),
  booking(1009, 2009, 'F05', { arrivalOffset: -2, departureOffset: 3, status: 'In house', checkInStatus: 'Checked in', children: 1 }),
  booking(1010, 2010, 'F08', { arrivalOffset: -1, departureOffset: 4, status: 'In house', checkInStatus: 'Checked in', source: 'Phone (synthetic)' }),
  booking(1011, 2011, 'G01', { arrivalOffset: -4, departureOffset: 1, status: 'In house', checkInStatus: 'Checked in', adults: 3 }),
  booking(1012, 2012, 'G06', { arrivalOffset: -3, departureOffset: 2, status: 'In house', checkInStatus: 'Checked in', notes: 'Guest reported a power outlet fault.' })
];

// [HBA] task summary (loosely related to the [NB] task concept); all [SYN] values.
export const syntheticTasks = [
  { id: 'HBA-TASK-DEMO-3001', linkedBookingReference: 'NB-DEMO-1012', category: 'Maintenance', title: 'Inspect power outlet at Site G06', priority: 'High', status: 'Open', dueTime: '11:00', assignedRole: 'Maintenance', notes: 'Guest-reported fault.' },
  { id: 'HBA-TASK-DEMO-3002', linkedBookingReference: 'NB-DEMO-1007', category: 'Housekeeping', title: 'Clean Site B15 after departure', priority: 'High', status: 'In progress', dueTime: '11:30', assignedRole: 'Housekeeping', notes: '' },
  { id: 'HBA-TASK-DEMO-3003', linkedBookingReference: 'NB-DEMO-1005', category: 'Housekeeping', title: 'Clean and prepare Cabin E02 before 16:00 arrival', priority: 'High', status: 'Open', dueTime: '14:30', assignedRole: 'Housekeeping', notes: '' },
  { id: 'HBA-TASK-DEMO-3004', linkedBookingReference: 'NB-DEMO-1002', category: 'Guest follow-up', title: 'Review balance with Casey Rivers on arrival', priority: 'Normal', status: 'Open', dueTime: '14:00', assignedRole: 'Reception', notes: 'Staff review only; no payment is processed in HBA.' },
  { id: 'HBA-TASK-DEMO-3005', linkedBookingReference: 'NB-DEMO-1004', category: 'Reception', title: 'Prepare late-arrival pack for Site D11', priority: 'Normal', status: 'Open', dueTime: '16:30', assignedRole: 'Reception', notes: '' },
  { id: 'HBA-TASK-DEMO-3006', linkedBookingReference: 'NB-DEMO-1005', category: 'Maintenance', title: 'Check step-free pathway to Cabin E02', priority: 'Normal', status: 'Complete', dueTime: '09:00', assignedRole: 'Maintenance', notes: '' },
  { id: 'HBA-TASK-DEMO-3007', linkedBookingReference: 'NB-DEMO-1006', category: 'Reception', title: 'Confirm Site A03 vacated', priority: 'Normal', status: 'Open', dueTime: '10:30', assignedRole: 'Reception', notes: '' }
];

// [HBA] attention items.
export const syntheticAttentionItems = [
  { id: 'HBA-ATT-DEMO-4001', linkedBookingReference: 'NB-DEMO-1004', type: 'Late arrival', severity: 'Medium', title: 'Late arrival at Site D11', description: 'ETA 17:40, after office hours.', recommendedReview: 'Prepare arrival pack and confirm access instructions.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4002', linkedBookingReference: 'NB-DEMO-1002', type: 'Balance', severity: 'Medium', title: 'Balance requires review: Site B07', description: 'Synthetic balance of $184.00 recorded.', recommendedReview: 'Staff review before or on arrival.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4003', linkedBookingReference: 'NB-DEMO-1005', type: 'Special requirements', severity: 'High', title: 'Access requirement at Cabin E02', description: 'Step-free access requested.', recommendedReview: 'Confirm pathway and parking before 16:00.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4004', linkedBookingReference: 'NB-DEMO-1005', type: 'Site not ready', severity: 'High', title: 'Cabin E02 not ready', description: 'Cleaning required before arrival.', recommendedReview: 'Confirm housekeeping completion.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4005', linkedBookingReference: 'NB-DEMO-1012', type: 'Maintenance', severity: 'Medium', title: 'Maintenance review at Site G06', description: 'Guest-reported power outlet fault.', recommendedReview: 'Maintenance inspection due 11:00.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4006', linkedBookingReference: 'NB-DEMO-1006', type: 'Departure still in site', severity: 'Low', title: 'Site A03 still occupied after due-out', description: 'Departure due 10:00.', recommendedReview: 'Reception to confirm departure.', status: 'Open' },
  { id: 'HBA-ATT-DEMO-4007', linkedBookingReference: 'NB-DEMO-1008', type: 'Departure still in site', severity: 'Medium', title: 'Site C09 still occupied; balance to review', description: 'Departure due 10:00; synthetic balance of $45.00.', recommendedReview: 'Review balance at check-out.', status: 'Open' }
];
