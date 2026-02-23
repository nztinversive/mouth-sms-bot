/**
 * Mouth SMS Bot — Express server
 * Two-way SMS conversational bot for spa booking
 */

require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const db = require('./db/queries');
const { sendSMS } = require('./services/sms');
const { checkCompliance, canSendMessage } = require('./services/compliance');
const { handleMessage } = require('./services/conversation');

const app = express();
app.use(express.urlencoded({ extended: false })); // Twilio sends form-encoded
app.use(express.json()); // Brain webhooks send JSON

// ─── Health check ────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'mouth-sms-bot', timestamp: new Date().toISOString() });
});

// ─── Twilio Inbound SMS ──────────────────────────────────
app.post('/twilio/inbound', async (req, res) => {
  const startTime = Date.now();
  
  try {
    const { From: from, Body: body, MessageSid: sid } = req.body;
    
    if (!from || !body) {
      return res.status(400).send('<Response></Response>');
    }
    
    console.log(`[Inbound] ${from}: ${body}`);
    
    // Get or create customer
    let customer = await db.getCustomerByPhone(from);
    if (!customer) {
      customer = await db.createCustomer(from);
    }
    
    // Save inbound message
    const conversation = await db.getActiveConversation(customer.id) || await db.createConversation(customer.id);
    await db.saveMessage(customer.id, conversation.id, 'in', body, sid, 'received');
    
    // Check compliance keywords first (STOP/START/HELP)
    const complianceResult = checkCompliance(body);
    if (complianceResult) {
      if (complianceResult.type === 'stop') {
        await db.updateCustomerConsent(customer.id, 'opt_out');
      } else if (complianceResult.type === 'start') {
        await db.updateCustomerConsent(customer.id, 'opt_in');
      }
      
      // Send compliance response
      const result = await sendSMS(from, complianceResult.response);
      await db.saveMessage(customer.id, conversation.id, 'out', complianceResult.response, result.sid, 'sent');
      
      console.log(`[Compliance] ${complianceResult.type} for ${from} (${Date.now() - startTime}ms)`);
      return res.type('text/xml').send('<Response></Response>');
    }
    
    // Check consent
    if (!canSendMessage(customer)) {
      console.log(`[Blocked] ${from} is opted out`);
      return res.type('text/xml').send('<Response></Response>');
    }
    
    // Process through conversation engine
    const response = await handleMessage(customer, body);
    
    // Send response
    const result = await sendSMS(from, response);
    await db.saveMessage(customer.id, conversation.id, 'out', response, result.sid, 'sent');
    
    console.log(`[Responded] ${from} in ${Date.now() - startTime}ms`);
    
    // Return empty TwiML (we send via API, not TwiML response)
    res.type('text/xml').send('<Response></Response>');
    
  } catch (error) {
    console.error('[Error] Inbound processing failed:', error);
    res.type('text/xml').send('<Response></Response>');
  }
});

// ─── Twilio Status Callback ─────────────────────────────
app.post('/twilio/status', async (req, res) => {
  try {
    const { MessageSid: sid, MessageStatus: status } = req.body;
    if (sid && status) {
      await db.updateMessageStatus(sid, status);
      console.log(`[Status] ${sid}: ${status}`);
    }
    res.sendStatus(200);
  } catch (error) {
    console.error('[Error] Status callback failed:', error);
    res.sendStatus(200);
  }
});

// ─── Brain Webhook Receiver ─────────────────────────────
app.post('/brain/webhook', async (req, res) => {
  try {
    // Validate HMAC signature
    const signature = req.headers['x-signature'];
    const eventId = req.headers['x-event-id'];
    const secret = process.env.BRAIN_WEBHOOK_SECRET;
    
    if (secret && signature) {
      const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(req.body)).digest('hex');
      if (signature !== expected) {
        console.error('[Webhook] Invalid signature');
        return res.status(401).json({ error: 'Invalid signature' });
      }
    }
    
    // Idempotency check
    if (eventId) {
      const existing = await db.checkWebhookProcessed(eventId);
      if (existing && existing.status === 'processed') {
        console.log(`[Webhook] Duplicate event ${eventId}, skipping`);
        return res.json({ status: 'already_processed' });
      }
    }
    
    const { eventType, customer, messageContext, personalization } = req.body;
    
    // Save webhook event
    const event = await db.saveWebhookEvent(eventType, eventId, req.body);
    
    // Get or create customer
    let dbCustomer = await db.getCustomerByPhone(customer.phone);
    if (!dbCustomer) {
      dbCustomer = await db.createCustomer(customer.phone, customer.firstName);
    }
    
    // Check consent before sending
    if (!canSendMessage(dbCustomer)) {
      console.log(`[Webhook] ${customer.phone} is opted out, skipping`);
      if (event) await db.markWebhookProcessed(event.id);
      return res.json({ status: 'skipped_opt_out' });
    }
    
    // Generate message based on event type
    let message;
    
    switch (eventType) {
      case 'APPOINTMENT_REMINDER':
        message = `Hi ${customer.firstName || 'there'}! 💆 Reminder: your ${messageContext.serviceName} is ${formatWebhookDate(messageContext.startsAt)} at ${messageContext.locationName || 'Downtown Spa'}. Reply CONFIRM or RESCHEDULE.`;
        break;
        
      case 'APPOINTMENT_CONFIRMATION':
        message = `Your ${messageContext.serviceName} is confirmed for ${formatWebhookDate(messageContext.startsAt)}. See you then! ✨`;
        break;
        
      case 'POST_APPOINTMENT':
        message = `Thanks for visiting ${messageContext.locationName || 'us'} today! How was your ${messageContext.serviceName}? We'd love your feedback. 💛`;
        break;
        
      case 'LOYALTY_MILESTONE':
        message = `🎉 ${customer.firstName || 'Hey'}! ${messageContext.message || "You're close to a reward!"} ${personalization?.recommendedAddOn ? `\nTry our ${personalization.recommendedAddOn} next time!` : ''}`;
        break;
        
      case 'REORDER_PROMPT':
        message = `Hi ${customer.firstName || 'there'}! Time to restock your ${messageContext.productName || 'favorite product'}? Reply YES to reorder or LATER to be reminded next week.`;
        break;
        
      default:
        message = messageContext?.message || `Hi ${customer.firstName || 'there'}! We have an update for you. Reply HELP for options.`;
    }
    
    // Send the message
    const conversation = await db.getActiveConversation(dbCustomer.id) || await db.createConversation(dbCustomer.id);
    const result = await sendSMS(customer.phone, message);
    await db.saveMessage(dbCustomer.id, conversation.id, 'out', message, result.sid, 'sent');
    
    if (event) await db.markWebhookProcessed(event.id);
    
    console.log(`[Webhook] ${eventType} -> ${customer.phone}`);
    res.json({ status: 'sent', messageSid: result.sid });
    
  } catch (error) {
    console.error('[Error] Webhook processing failed:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

function formatWebhookDate(isoString) {
  if (!isoString) return 'soon';
  const d = new Date(isoString);
  return d.toLocaleDateString('en-US', { 
    weekday: 'long', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit'
  });
}

// ─── Debug: Conversation History ────────────────────────
app.get('/conversations/:phone', async (req, res) => {
  try {
    const phone = req.params.phone.startsWith('+') ? req.params.phone : `+${req.params.phone}`;
    const history = await db.getConversationHistory(phone);
    res.json({ phone, messages: history, count: history.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── Start Server ───────────────────────────────────────
const PORT = process.env.PORT || 3000;

async function start() {
  try {
    await db.initDB();
    app.listen(PORT, () => {
      console.log(`\n🦷 Mouth SMS Bot running on port ${PORT}`);
      console.log(`   Health:  http://localhost:${PORT}/health`);
      console.log(`   Inbound: POST /twilio/inbound`);
      console.log(`   Status:  POST /twilio/status`);
      console.log(`   Webhook: POST /brain/webhook`);
      console.log(`   Debug:   GET /conversations/:phone\n`);
    });
  } catch (error) {
    console.error('Failed to start:', error);
    process.exit(1);
  }
}

start();
