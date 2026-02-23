/**
 * Database queries — PostgreSQL
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('localhost') ? false : { rejectUnauthorized: false }
});

// Initialize schema
async function initDB() {
  const fs = require('fs');
  const path = require('path');
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);
  console.log('[DB] Schema initialized');
}

// Customers
async function getCustomerByPhone(phone) {
  const res = await pool.query('SELECT * FROM customers WHERE phone = $1', [phone]);
  return res.rows[0] || null;
}

async function createCustomer(phone, name) {
  const res = await pool.query(
    'INSERT INTO customers (phone, name) VALUES ($1, $2) ON CONFLICT (phone) DO UPDATE SET updated_at = NOW() RETURNING *',
    [phone, name || null]
  );
  return res.rows[0];
}

async function updateCustomerConsent(customerId, status) {
  await pool.query(
    'UPDATE customers SET consent_status = $1, updated_at = NOW() WHERE id = $2',
    [status, customerId]
  );
}

// Conversations
async function getActiveConversation(customerId) {
  const res = await pool.query(
    'SELECT * FROM conversations WHERE customer_id = $1 AND status = $2 ORDER BY updated_at DESC LIMIT 1',
    [customerId, 'active']
  );
  return res.rows[0] || null;
}

async function createConversation(customerId) {
  const res = await pool.query(
    'INSERT INTO conversations (customer_id) VALUES ($1) RETURNING *',
    [customerId]
  );
  return res.rows[0];
}

async function updateConversation(conversationId, updates) {
  const { current_intent, pending_slots, context, status } = updates;
  await pool.query(
    `UPDATE conversations SET 
      current_intent = COALESCE($1, current_intent),
      pending_slots = COALESCE($2, pending_slots),
      context = COALESCE($3, context),
      status = COALESCE($4, status),
      updated_at = NOW()
    WHERE id = $5`,
    [current_intent, JSON.stringify(pending_slots), JSON.stringify(context), status, conversationId]
  );
}

// Messages
async function saveMessage(customerId, conversationId, direction, body, twilioSid, status) {
  const res = await pool.query(
    'INSERT INTO messages (customer_id, conversation_id, direction, body, twilio_sid, status) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [customerId, conversationId, direction, body, twilioSid, status || 'received']
  );
  return res.rows[0];
}

async function updateMessageStatus(twilioSid, status) {
  await pool.query(
    'UPDATE messages SET status = $1 WHERE twilio_sid = $2',
    [status, twilioSid]
  );
}

// Appointments
async function getCustomerAppointments(customerId) {
  const res = await pool.query(
    'SELECT * FROM appointments WHERE customer_id = $1 AND status IN ($2, $3) AND date >= CURRENT_DATE ORDER BY date ASC, time ASC',
    [customerId, 'booked', 'rescheduled']
  );
  return res.rows;
}

async function createAppointment(customerId, data) {
  const res = await pool.query(
    'INSERT INTO appointments (customer_id, service, service_price, date, time, location) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [customerId, data.service, data.price, data.date, data.time, data.location]
  );
  return res.rows[0];
}

async function updateAppointment(appointmentId, updates) {
  if (updates.status) {
    await pool.query('UPDATE appointments SET status = $1, updated_at = NOW() WHERE id = $2', [updates.status, appointmentId]);
  }
}

// Webhook events
async function checkWebhookProcessed(idempotencyKey) {
  const res = await pool.query('SELECT * FROM webhook_events WHERE idempotency_key = $1', [idempotencyKey]);
  return res.rows[0] || null;
}

async function saveWebhookEvent(eventType, idempotencyKey, payload) {
  const res = await pool.query(
    'INSERT INTO webhook_events (event_type, idempotency_key, payload) VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *',
    [eventType, idempotencyKey, JSON.stringify(payload)]
  );
  return res.rows[0];
}

async function markWebhookProcessed(id) {
  await pool.query('UPDATE webhook_events SET status = $1, processed_at = NOW() WHERE id = $2', ['processed', id]);
}

// Conversation history (debug)
async function getConversationHistory(phone) {
  const res = await pool.query(
    `SELECT m.direction, m.body, m.status, m.created_at, c.phone
     FROM messages m 
     JOIN customers c ON m.customer_id = c.id 
     WHERE c.phone = $1 
     ORDER BY m.created_at ASC 
     LIMIT 50`,
    [phone]
  );
  return res.rows;
}

module.exports = {
  pool, initDB,
  getCustomerByPhone, createCustomer, updateCustomerConsent,
  getActiveConversation, createConversation, updateConversation,
  saveMessage, updateMessageStatus,
  getCustomerAppointments, createAppointment, updateAppointment,
  checkWebhookProcessed, saveWebhookEvent, markWebhookProcessed,
  getConversationHistory
};
