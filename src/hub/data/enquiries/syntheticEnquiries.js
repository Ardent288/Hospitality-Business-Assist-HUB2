/**
 * Synthetic enquiry source data (V0.4).
 *
 * Every value is a SYNTHETIC DEMONSTRATION VALUE. No real guest, contact, booking or message data exists here, and
 * nothing was read from NewBook, Outlook, Microsoft 365 or any phone/website/social channel.
 *
 * Field categories:
 *   [NB]  NewBook-aligned concept (documented NewBook areas include leads, lead activity history, lead sources,
 *         lead statuses, booking sources and contact templates). HBA does NOT claim these records match any NewBook API object.
 *   [HBA] HBA Admin Hub operational field (category, priority, assigned role, review flags, draft template).
 *   [SYN] Synthetic value.
 *
 * Raw codes here are mapped to HBA terminology by enquiryMapper.js. Components must not import this file;
 * access goes through src/data/enquiryData.js, which enforces property context.
 *
 * guestId links to an existing synthetic guest (V0.3). linkedBookingReference links to an existing V0.3 synthetic
 * booking reference; bookings are never copied into enquiry data. Both may be null for prospective guests.
 */

export const SYNTHETIC_ENQUIRY_DATASET = Object.freeze({
  organisationId: 'hospitality-business-assist',
  propertyId: 'bridport-seaside',
  pmsProvider: 'newbook'
});

const msg = (type, channel, dayOffset, time, body) => ({ type, channel, dayOffset, time, body });

const enquiry = (n, fields) => ({
  id: `ENQ-DEMO-${n}`,
  guestId: null,
  prospectName: '',
  prospectContact: null,
  linkedBookingReference: null,
  priorityCode: 'normal',
  assignedRole: 'Reception',
  requiresReply: false,
  requiresManagerReview: false,
  requiresPmsCheck: false,
  communicationPreference: 'Email',
  tags: [],
  ...fields
});

const prospect = (name, n) => ({ prospectName: name, prospectContact: { mobileMasked: `04•• ••• 1${n}`, emailMasked: `${name[0].toLowerCase()}•••@example.invalid` } });

export const syntheticEnquiries = [
  enquiry(5001, {
    ...prospect('Avery Dunn', '01'), channelCode: 'website', categoryCode: 'new_booking', statusCode: 'new',
    subject: 'Powered site for four nights in January', receivedDayOffset: 0, receivedTime: '08:42',
    requiresReply: true, requiresPmsCheck: true, tags: ['Powered site', 'Caravan'],
    messageBody: 'Hello, we are hoping to stay four nights in mid-January with a 7 metre caravan and two adults. Do you have a powered site available? We have not stayed with you before.',
    thread: [msg('guest', 'Website', 0, '08:42', 'Hello, we are hoping to stay four nights in mid-January with a 7 metre caravan and two adults. Do you have a powered site available? We have not stayed with you before.')]
  }),
  enquiry(5002, {
    ...prospect('Harper Lowe', '02'), channelCode: 'email', categoryCode: 'availability', statusCode: 'in_review',
    subject: 'Cabin availability over school holidays', receivedDayOffset: -1, receivedTime: '16:10',
    requiresReply: true, requiresPmsCheck: true, tags: ['Cabin', 'School holidays'],
    messageBody: 'Hi, could you let me know if a cabin might be free for a week during the school holidays? Family of four.',
    thread: [
      msg('guest', 'Email', -1, '16:10', 'Hi, could you let me know if a cabin might be free for a week during the school holidays? Family of four.'),
      msg('staff-note', 'Internal', 0, '09:05', 'Dates not yet provided. Need exact dates before checking the booking system.')
    ]
  }),
  enquiry(5003, {
    guestId: 'NBG-DEMO-2001', channelCode: 'phone', categoryCode: 'existing_booking', statusCode: 'awaiting_staff',
    linkedBookingReference: 'NB-DEMO-1001', subject: 'Adding a second vehicle to the booking', receivedDayOffset: 0, receivedTime: '07:55',
    requiresReply: true, requiresPmsCheck: true, communicationPreference: 'Email', tags: ['Existing booking', 'Vehicle'],
    messageBody: 'Phone message taken by reception: guest would like to bring a second vehicle on arrival today and asked whether that is possible.',
    thread: [
      msg('guest', 'Phone', 0, '07:55', 'Phone message taken by reception: guest would like to bring a second vehicle on arrival today and asked whether that is possible.'),
      msg('staff-note', 'Internal', 0, '08:20', 'Check the booking and park vehicle conditions before calling back.')
    ]
  }),
  enquiry(5004, {
    guestId: 'NBG-DEMO-2004', channelCode: 'website', categoryCode: 'existing_booking', statusCode: 'awaiting_staff',
    linkedBookingReference: 'NB-DEMO-1004', priorityCode: 'urgent', subject: 'Same-day late arrival after office hours', receivedDayOffset: 0, receivedTime: '09:30',
    requiresReply: true, communicationPreference: 'SMS', tags: ['Late arrival', 'Same day'],
    messageBody: 'We are running behind and expect to reach the park around 5:40pm today. Is there a way to get our site details after the office closes?',
    thread: [
      msg('guest', 'Website', 0, '09:30', 'We are running behind and expect to reach the park around 5:40pm today. Is there a way to get our site details after the office closes?'),
      msg('staff-note', 'Internal', 0, '09:42', 'Arrival pack for the late arrival is already on the Today task list.')
    ]
  }),
  enquiry(5005, {
    guestId: 'NBG-DEMO-2005', channelCode: 'phone', categoryCode: 'accessibility', statusCode: 'escalated',
    linkedBookingReference: 'NB-DEMO-1005', priorityCode: 'urgent', subject: 'Confirm step-free access to the cabin', receivedDayOffset: 0, receivedTime: '08:15',
    assignedRole: 'Manager', requiresReply: true, requiresManagerReview: true, communicationPreference: 'Phone', tags: ['Accessibility', 'Cabin', 'Same day'],
    messageBody: 'Phone message taken by reception: guest needs step-free access to the cabin today and would like the pathway and parking confirmed before they travel.',
    thread: [
      msg('guest', 'Phone', 0, '08:15', 'Phone message taken by reception: guest needs step-free access to the cabin today and would like the pathway and parking confirmed before they travel.'),
      msg('staff-note', 'Internal', 0, '08:30', 'Escalated to the manager. Pathway inspection is on the Today task list.')
    ]
  }),
  enquiry(5006, {
    guestId: 'NBG-DEMO-2002', channelCode: 'email', categoryCode: 'cancellation', statusCode: 'in_review',
    linkedBookingReference: 'NB-DEMO-1002', priorityCode: 'high', subject: 'Request to shorten stay', receivedDayOffset: -1, receivedTime: '19:20',
    assignedRole: 'Manager', requiresReply: true, requiresManagerReview: true, requiresPmsCheck: true, communicationPreference: 'SMS', tags: ['Cancellation', 'Part stay'],
    messageBody: 'Something has come up and we may need to leave a day early. What happens to the booking and the balance?',
    thread: [
      msg('guest', 'Email', -1, '19:20', 'Something has come up and we may need to leave a day early. What happens to the booking and the balance?'),
      msg('staff-note', 'Internal', 0, '08:50', 'Conditions for shortening a stay must be reviewed by the manager. Do not promise any outcome.')
    ]
  }),
  enquiry(5007, {
    ...prospect('Rowan Ellis', '07'), channelCode: 'social', categoryCode: 'park_rules', statusCode: 'new',
    subject: 'Are dogs welcome at the park?', receivedDayOffset: 0, receivedTime: '06:48',
    requiresReply: true, tags: ['Pets'],
    messageBody: 'Hi! Do you allow dogs on site, and are there any rules we should know about before booking?',
    thread: [msg('guest', 'Social media', 0, '06:48', 'Hi! Do you allow dogs on site, and are there any rules we should know about before booking?')]
  }),
  enquiry(5008, {
    guestId: 'NBG-DEMO-2009', channelCode: 'email', categoryCode: 'park_rules', statusCode: 'resolved',
    linkedBookingReference: 'NB-DEMO-1009', subject: 'Campfire rules during the stay', receivedDayOffset: -2, receivedTime: '11:25',
    tags: ['Campfires'],
    messageBody: 'Are campfires allowed in the park during our stay?',
    thread: [
      msg('guest', 'Email', -2, '11:25', 'Are campfires allowed in the park during our stay?'),
      msg('historical-reply', 'Email', -2, '14:00', 'Synthetic historical reply: reception pointed the guest to the park rules provided at check-in.')
    ]
  }),
  enquiry(5009, {
    ...prospect('Pat Hollis', '09'), channelCode: 'email', categoryCode: 'group_booking', statusCode: 'awaiting_guest',
    subject: 'Caravan club gathering of eight vans', receivedDayOffset: -4, receivedTime: '10:05',
    priorityCode: 'high', assignedRole: 'Manager', requiresManagerReview: true, requiresPmsCheck: true, tags: ['Group', 'Caravan club'],
    messageBody: 'We are organising a caravan club weekend for about eight vans in autumn. Can you cater for a group and is there a group arrangement?',
    thread: [
      msg('guest', 'Email', -4, '10:05', 'We are organising a caravan club weekend for about eight vans in autumn. Can you cater for a group and is there a group arrangement?'),
      msg('historical-reply', 'Email', -3, '09:00', 'Synthetic historical reply: reception asked for preferred dates and the number of sites needed.'),
      msg('staff-note', 'Internal', -3, '09:10', 'Waiting on the guest for dates. Group arrangements need manager review.')
    ]
  }),
  enquiry(5010, {
    guestId: 'NBG-DEMO-2010', channelCode: 'in_person', categoryCode: 'local_information', statusCode: 'resolved',
    linkedBookingReference: 'NB-DEMO-1010', subject: 'Walking tracks near the park', receivedDayOffset: -1, receivedTime: '15:40',
    communicationPreference: 'SMS', tags: ['Local information'],
    messageBody: 'Guest asked at the office about easy walking tracks nearby.',
    thread: [
      msg('guest', 'In person', -1, '15:40', 'Guest asked at the office about easy walking tracks nearby.'),
      msg('staff-note', 'Internal', -1, '15:50', 'Provided the printed visitor information. Nothing further required.')
    ]
  }),
  enquiry(5011, {
    guestId: 'NBG-DEMO-2003', channelCode: 'email', categoryCode: 'accounts', statusCode: 'awaiting_staff',
    linkedBookingReference: 'NB-DEMO-1003', subject: 'Receipt for the booking deposit', receivedDayOffset: -1, receivedTime: '13:15',
    requiresReply: true, requiresPmsCheck: true, tags: ['Receipt'],
    messageBody: 'Could you please send me a receipt for the deposit I paid earlier?',
    thread: [msg('guest', 'Email', -1, '13:15', 'Could you please send me a receipt for the deposit I paid earlier?')]
  }),
  enquiry(5012, {
    guestId: 'NBG-DEMO-2008', channelCode: 'phone', categoryCode: 'accounts', statusCode: 'in_review',
    linkedBookingReference: 'NB-DEMO-1008', priorityCode: 'high', subject: 'Question about an extra charge', receivedDayOffset: 0, receivedTime: '07:20',
    assignedRole: 'Manager', requiresReply: true, requiresManagerReview: true, requiresPmsCheck: true, communicationPreference: 'SMS', tags: ['Invoice', 'Charge query'],
    messageBody: 'Phone message taken by reception: guest asked about a firewood charge on the account before they check out.',
    thread: [
      msg('guest', 'Phone', 0, '07:20', 'Phone message taken by reception: guest asked about a firewood charge on the account before they check out.'),
      msg('staff-note', 'Internal', 0, '07:35', 'The charge is already flagged on the Today list. Manager to review before any response.')
    ]
  }),
  enquiry(5013, {
    ...prospect('Sam Ortega', '13'), channelCode: 'website', categoryCode: 'general', statusCode: 'new',
    subject: 'General question about arriving at the park', receivedDayOffset: -1, receivedTime: '20:05',
    requiresReply: true, tags: ['General'],
    messageBody: 'Hello, we have not booked yet but would like to know what time we can usually arrive and whether the office is staffed in the evening.',
    thread: [msg('guest', 'Website', -1, '20:05', 'Hello, we have not booked yet but would like to know what time we can usually arrive and whether the office is staffed in the evening.')]
  }),
  enquiry(5014, {
    guestId: 'NBG-DEMO-2007', channelCode: 'email', categoryCode: 'existing_booking', statusCode: 'awaiting_guest',
    linkedBookingReference: 'NB-DEMO-1099', subject: 'Question about my booking (reference quoted)', receivedDayOffset: -3, receivedTime: '12:00',
    requiresPmsCheck: true, tags: ['Existing booking', 'Reference not found'],
    messageBody: 'I am not sure my booking went through. The reference I was given is NB-DEMO-1099.',
    thread: [
      msg('guest', 'Email', -3, '12:00', 'I am not sure my booking went through. The reference I was given is NB-DEMO-1099.'),
      msg('staff-note', 'Internal', -3, '12:20', 'The quoted reference was not found for this property. Asked the guest for more details.')
    ]
  }),
  enquiry(5015, {
    ...prospect('Lee Marsh', '15'), channelCode: 'phone', categoryCode: 'availability', statusCode: 'resolved',
    subject: 'Peak weekend availability', receivedDayOffset: -6, receivedTime: '14:30', tags: ['Availability'],
    messageBody: 'Caller asked whether a site might be available for a peak weekend.',
    thread: [
      msg('guest', 'Phone', -6, '14:30', 'Caller asked whether a site might be available for a peak weekend.'),
      msg('historical-reply', 'Phone', -6, '14:45', 'Synthetic historical reply: reception advised the caller to submit dates so availability could be checked.')
    ]
  })
];
