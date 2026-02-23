/**
 * Twilio SMS send/receive helpers
 */

const twilio = require('twilio');

let client = null;

function getClient() {
  if (!client) {
    client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  }
  return client;
}

async function sendSMS(to, body) {
  const twilioClient = getClient();
  
  try {
    const message = await twilioClient.messages.create({
      body,
      from: process.env.TWILIO_PHONE_NUMBER,
      to,
      statusCallback: `${process.env.BASE_URL || ''}/twilio/status`
    });
    
    console.log(`[SMS] Sent to ${to}: ${body.substring(0, 50)}... (SID: ${message.sid})`);
    return { success: true, sid: message.sid, status: message.status };
  } catch (error) {
    console.error(`[SMS] Failed to send to ${to}:`, error.message);
    return { success: false, error: error.message };
  }
}

function validateTwilioSignature(req) {
  const signature = req.headers['x-twilio-signature'];
  const url = `${process.env.BASE_URL || ''}${req.originalUrl}`;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  
  if (!signature || !authToken) return false;
  
  return twilio.validateRequest(authToken, signature, url, req.body);
}

module.exports = { sendSMS, validateTwilioSignature, getClient };
