/**
 * Conversation state machine
 * Manages booking flows, slot filling, and response generation
 */

const { parseIntent } = require('./intent-parser');
const { findService, getAvailability, getAllServices, LOCATION } = require('./boulevard-mock');
const db = require('../db/queries');

// Resolve relative dates
function resolveDate(dateStr) {
  if (!dateStr) return null;
  
  // If already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  
  const now = new Date();
  const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
  const lower = dateStr.toLowerCase();
  
  if (lower === 'today') return now.toISOString().split('T')[0];
  if (lower === 'tomorrow') {
    now.setDate(now.getDate() + 1);
    return now.toISOString().split('T')[0];
  }
  
  // "next tuesday" etc
  for (let i = 0; i < days.length; i++) {
    if (lower.includes(days[i])) {
      const target = i;
      const current = now.getDay();
      let daysAhead = target - current;
      if (daysAhead <= 0) daysAhead += 7;
      if (lower.includes('next') && daysAhead < 7) daysAhead += 7;
      now.setDate(now.getDate() + daysAhead);
      return now.toISOString().split('T')[0];
    }
  }
  
  return dateStr; // Return as-is, let it fail gracefully
}

function formatDate(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

async function handleMessage(customer, messageBody) {
  // Get or create active conversation
  let conversation = await db.getActiveConversation(customer.id);
  if (!conversation) {
    conversation = await db.createConversation(customer.id);
  }
  
  // Get customer's appointments for context
  const appointments = await db.getCustomerAppointments(customer.id);
  
  // Build context for intent parser
  const context = {
    current_intent: conversation.current_intent,
    pending_slots: conversation.pending_slots,
    last_options: conversation.context?.last_options,
    appointments: appointments.map(a => ({
      service: a.service, date: a.date, time: a.time, status: a.status
    }))
  };
  
  // Parse intent
  const parsed = await parseIntent(messageBody, context);
  console.log('[Intent]', JSON.stringify(parsed));
  
  let response;
  
  // Handle based on intent (or continue current flow)
  const intent = parsed.intent;
  
  switch (intent) {
    case 'greeting':
      response = `Hey there! 👋 I'm your booking assistant at ${LOCATION}. You can:\n\n• Book an appointment — just tell me what you'd like!\n• Check availability\n• Reschedule or cancel\n\nWhat can I help with?`;
      await db.updateConversation(conversation.id, { current_intent: null, pending_slots: {}, context: {} });
      break;
      
    case 'book':
      response = await handleBooking(customer, conversation, parsed);
      break;
      
    case 'confirm':
      response = await handleConfirm(customer, conversation, parsed);
      break;
      
    case 'decline':
      response = "No problem! Let me know if you'd like to try different times or a different service.";
      await db.updateConversation(conversation.id, { current_intent: null, pending_slots: {}, context: {} });
      break;
      
    case 'reschedule':
      response = await handleReschedule(customer, conversation, parsed);
      break;
      
    case 'cancel':
      response = await handleCancel(customer, conversation, parsed);
      break;
      
    case 'availability':
      response = await handleAvailability(customer, conversation, parsed);
      break;
      
    case 'recommendation':
      const services = getAllServices();
      const list = services.map(s => `• ${s.name} — $${s.price} (${s.duration} min)`).join('\n');
      response = `Here are our services:\n\n${list}\n\nWant to book any of these?`;
      break;
      
    default:
      // Check if we're in an active flow
      if (conversation.current_intent === 'book' || conversation.current_intent === 'selecting_time') {
        response = await handleBooking(customer, conversation, parsed);
      } else if (conversation.current_intent === 'confirm_cancel') {
        response = await handleCancel(customer, conversation, parsed);
      } else {
        response = "I'm not sure I understood that. You can:\n• Book an appointment (e.g., \"Book me a facial Tuesday\")\n• Reschedule or cancel an existing booking\n• Ask what services we offer\n\nOr reply HELP for more options.";
      }
  }
  
  return response;
}

async function handleBooking(customer, conversation, parsed) {
  const slots = { ...conversation.pending_slots, ...parsed.slots };
  
  // Need service
  if (!slots.service) {
    const services = getAllServices();
    const list = services.map((s, i) => `${i+1}️⃣ ${s.name} — $${s.price}`).join('\n');
    await db.updateConversation(conversation.id, { 
      current_intent: 'book', 
      pending_slots: slots,
      context: { last_options: services.map(s => s.name) }
    });
    return `What service would you like to book?\n\n${list}`;
  }
  
  // Resolve service name (could be a number selection)
  let service = findService(slots.service);
  if (!service && slots.selection) {
    const services = getAllServices();
    const idx = parseInt(slots.selection) - 1;
    if (idx >= 0 && idx < services.length) {
      service = services[idx];
      slots.service = service.name;
    }
  }
  if (!service) {
    service = findService(slots.service);
  }
  if (!service) {
    return `I couldn't find a service matching "${slots.service}". Reply with the service name or number from our menu, or say "services" to see options.`;
  }
  
  // Need date
  if (!slots.date) {
    await db.updateConversation(conversation.id, { 
      current_intent: 'book', 
      pending_slots: { ...slots, service: service.name }
    });
    return `Great choice! When would you like your ${service.name}? (e.g., "next Tuesday", "tomorrow", "March 5th")`;
  }
  
  const resolvedDate = resolveDate(slots.date);
  
  // Get availability
  const available = getAvailability(service, resolvedDate, slots.time_preference);
  
  if (available.length === 0) {
    return `Sorry, no availability for ${service.name} on ${formatDate(resolvedDate)}. Want to try a different day?`;
  }
  
  // If in selecting_time flow and got a selection number
  if (conversation.current_intent === 'selecting_time' && (parsed.slots?.selection || parsed.intent === 'confirm')) {
    const options = conversation.context?.last_options || [];
    const sel = parseInt(parsed.slots?.selection || parsed.raw_text) - 1;
    if (sel >= 0 && sel < options.length) {
      const selected = options[sel];
      // Book it
      const appointment = await db.createAppointment(customer.id, {
        service: conversation.pending_slots.service || service.name,
        date: conversation.pending_slots.resolved_date || resolvedDate,
        time: selected.time || selected,
        location: LOCATION,
        price: service.price
      });
      
      await db.updateConversation(conversation.id, { 
        status: 'closed', current_intent: null, pending_slots: {}, context: {} 
      });
      
      return `Booked! ✨\n\n📋 ${service.name}\n📅 ${formatDate(appointment.date)} at ${appointment.time}\n📍 ${LOCATION}\n💰 $${service.price}\n\nSee you then! Reply anytime to reschedule or cancel.`;
    }
  }
  
  // Present options
  const optionsList = available.map((slot, i) => `${i+1}️⃣ ${slot.time}`).join('\n');
  
  await db.updateConversation(conversation.id, { 
    current_intent: 'selecting_time', 
    pending_slots: { ...slots, service: service.name, resolved_date: resolvedDate },
    context: { last_options: available }
  });
  
  return `I found ${available.length} openings for ${service.name} on ${formatDate(resolvedDate)}:\n\n${optionsList}\n\nWhich time works? (reply with the number)`;
}

async function handleConfirm(customer, conversation, parsed) {
  // If confirming a time selection
  if (conversation.current_intent === 'selecting_time') {
    return await handleBooking(customer, conversation, { ...parsed, intent: 'confirm' });
  }
  
  // If confirming a cancellation
  if (conversation.current_intent === 'confirm_cancel') {
    const apptId = conversation.context?.cancel_appointment_id;
    if (apptId) {
      await db.updateAppointment(apptId, { status: 'cancelled' });
      await db.updateConversation(conversation.id, { 
        status: 'closed', current_intent: null, pending_slots: {}, context: {} 
      });
      return "Your appointment has been cancelled. 💆 Text anytime to rebook!";
    }
  }
  
  return "What would you like to confirm? You can book, reschedule, or cancel an appointment.";
}

async function handleReschedule(customer, conversation, parsed) {
  const appointments = await db.getCustomerAppointments(customer.id);
  const upcoming = appointments.filter(a => a.status === 'booked');
  
  if (upcoming.length === 0) {
    return "You don't have any upcoming appointments to reschedule. Want to book a new one?";
  }
  
  if (upcoming.length === 1) {
    const appt = upcoming[0];
    // Cancel old, start new booking
    await db.updateAppointment(appt.id, { status: 'rescheduled' });
    
    const newDate = parsed.slots?.date;
    if (newDate) {
      const service = findService(appt.service);
      const resolvedDate = resolveDate(newDate);
      const available = getAvailability(service || { name: appt.service, price: 0, duration: 60 }, resolvedDate, parsed.slots?.time_preference);
      
      const optionsList = available.map((slot, i) => `${i+1}️⃣ ${slot.time}`).join('\n');
      
      await db.updateConversation(conversation.id, {
        current_intent: 'selecting_time',
        pending_slots: { service: appt.service, date: newDate, resolved_date: resolvedDate },
        context: { last_options: available }
      });
      
      return `Moving your ${appt.service}. Here's what's available on ${formatDate(resolvedDate)}:\n\n${optionsList}\n\nWhich time?`;
    }
    
    await db.updateConversation(conversation.id, {
      current_intent: 'book',
      pending_slots: { service: appt.service },
      context: {}
    });
    
    return `I'll reschedule your ${appt.service} (was ${formatDate(appt.date)} at ${appt.time}). When would you like the new appointment?`;
  }
  
  // Multiple appointments — ask which one
  const list = upcoming.map((a, i) => `${i+1}️⃣ ${a.service} — ${formatDate(a.date)} at ${a.time}`).join('\n');
  return `Which appointment would you like to reschedule?\n\n${list}`;
}

async function handleCancel(customer, conversation, parsed) {
  // If confirming cancel
  if (conversation.current_intent === 'confirm_cancel' && (parsed.intent === 'confirm' || parsed.raw_text?.toLowerCase() === 'yes')) {
    return await handleConfirm(customer, conversation, parsed);
  }
  
  const appointments = await db.getCustomerAppointments(customer.id);
  const upcoming = appointments.filter(a => a.status === 'booked');
  
  if (upcoming.length === 0) {
    return "You don't have any upcoming appointments to cancel.";
  }
  
  const appt = upcoming[0]; // Take the nearest one
  
  await db.updateConversation(conversation.id, {
    current_intent: 'confirm_cancel',
    pending_slots: {},
    context: { cancel_appointment_id: appt.id }
  });
  
  return `Cancel your ${appt.service} on ${formatDate(appt.date)} at ${appt.time}? Reply YES to confirm.`;
}

async function handleAvailability(customer, conversation, parsed) {
  const service = findService(parsed.slots?.service);
  const date = resolveDate(parsed.slots?.date);
  
  if (!service) {
    return "Which service are you interested in? (e.g., Facial, Deep Tissue Massage, Chemical Peel)";
  }
  
  if (!date) {
    return `When were you thinking for your ${service.name}? (e.g., \"next Tuesday\", \"this weekend\")`;
  }
  
  const available = getAvailability(service, date, parsed.slots?.time_preference);
  
  if (available.length === 0) {
    return `No availability for ${service.name} on ${formatDate(date)}. Want to try another day?`;
  }
  
  const list = available.map(s => `• ${s.time}`).join('\n');
  return `Available times for ${service.name} on ${formatDate(date)}:\n\n${list}\n\nWant to book one of these?`;
}

module.exports = { handleMessage };
