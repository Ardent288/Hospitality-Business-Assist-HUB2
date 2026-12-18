/**
 * Deterministic Suggested Draft templates (V0.4). Pure template logic: no AI service, no network, no Microsoft 365.
 * The same enquiry always produces the same text. Drafts never state live availability, prices, cancellation
 * entitlements, refund amounts, policies, opening hours or booking confirmation as fact.
 */

const firstName = (displayName) => (displayName.split(' ')[0] || 'there');

const CATEGORY_BODY = {
  new_booking: 'Thank you for your enquiry about staying with us. We have not yet checked what is available for your dates, so we cannot confirm a site or a price in this message. A member of our team will check and come back to you.',
  availability: 'Thank you for asking about availability. Availability must be checked by our team before we can confirm anything, so please treat this message as an acknowledgement only. It would help to have your preferred arrival and departure dates and the type of accommodation you are interested in.',
  existing_booking: 'Thank you for getting in touch about your booking. We are checking the details and will confirm any change with you directly. Nothing about your booking has been changed by this message.',
  cancellation: 'Thank you for letting us know. We have received your request and a member of our team will review your booking and the applicable conditions before replying. We are not able to confirm any cancellation outcome, refund or charge in this message.',
  park_rules: '[Synthetic demonstration wording] Thank you for your question about our park rules. Our rules are provided to guests when they book and check in. A staff member should confirm the current wording for this topic before this reply is sent.',
  accessibility: 'Thank you for telling us about your access requirements. We take these seriously and a member of our team will confirm what we can arrange for you before your arrival. We will not confirm any specific arrangement until it has been verified.',
  group_booking: 'Thank you for your group enquiry. Group arrangements are reviewed by our management team, so we cannot confirm availability, pricing or special arrangements yet. Please let us know your preferred dates and the number and type of sites required.',
  local_information: '[Synthetic demonstration wording] Thank you for asking about the local area. Our team can point you to verified local information. Please check opening hours and conditions directly with the relevant provider, as we have not verified them here.',
  accounts: 'Thank you for your account query. A member of our team will check the relevant account details and reply to you. We cannot confirm any amount, charge or receipt in this message.',
  general: 'Thank you for your message. A member of our team will review your question and reply. We have not confirmed any operational details in this message.'
};

/**
 * @param {object} enquiry Normalised HBA enquiry.
 * @param {{propertyName: string, pmsProviderName: string}} context
 * @returns {string}
 */
export function buildSuggestedDraft(enquiry, context) {
  const key = enquiry.draftReplyId.replace('DRAFT-TPL-', '');
  const lines = [`Hi ${firstName(enquiry.guestDisplayName)},`, '', CATEGORY_BODY[key] || CATEGORY_BODY.general];

  if (enquiry.linkedBooking.state === 'found') {
    lines.push('', `We have noted that your enquiry relates to booking ${enquiry.linkedBooking.reference}.`);
  } else if (enquiry.linkedBooking.state === 'unavailable') {
    lines.push('', `We could not find booking ${enquiry.linkedBooking.reference} for this property. Could you please check the reference or send us the name and dates of the booking?`);
  } else if (key === 'existing_booking') {
    lines.push('', 'Could you please send us the name and dates on your booking so we can find it?');
  }

  if (enquiry.requiresPmsCheck) lines.push('', `[Staff note: verify in ${context.pmsProviderName} before sending. Nothing has been checked automatically.]`);
  if (enquiry.requiresManagerReview) lines.push('', '[Staff note: manager review is required before this reply is sent.]');

  lines.push('', 'Kind regards,', `Reception team, ${context.propertyName}`);
  return lines.join('\n');
}
