/**
 * SMS Compliance handling — STOP/START/HELP
 * TCPA-oriented, handles keywords before any AI processing
 */

const STOP_KEYWORDS = ['stop', 'unsubscribe', 'cancel', 'end', 'quit'];
const START_KEYWORDS = ['start', 'subscribe', 'unstop', 'yes'];
const HELP_KEYWORDS = ['help', 'info'];

function checkCompliance(messageBody) {
  const normalized = messageBody.trim().toLowerCase();
  
  if (STOP_KEYWORDS.includes(normalized)) {
    return { type: 'stop', response: "You've been unsubscribed and won't receive any more messages. Reply START anytime to resubscribe." };
  }
  
  if (START_KEYWORDS.includes(normalized) && normalized !== 'yes') {
    return { type: 'start', response: "Welcome back! You've been resubscribed. Reply BOOK to schedule an appointment or HELP for options." };
  }
  
  if (HELP_KEYWORDS.includes(normalized)) {
    return { type: 'help', response: "Here's what I can do:\n• BOOK — Schedule an appointment\n• RESCHEDULE — Change your booking\n• CANCEL — Cancel an appointment\n• STOP — Unsubscribe from messages\n\nOr just tell me what you need in plain English! For live support, call (555) 123-4567." };
  }
  
  return null;
}

function canSendMessage(customer) {
  return customer.consent_status !== 'opt_out';
}

module.exports = { checkCompliance, canSendMessage };
