-- Mouth SMS Bot Schema

CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(20) UNIQUE NOT NULL,
  name VARCHAR(255),
  consent_status VARCHAR(20) DEFAULT 'opt_in' CHECK (consent_status IN ('opt_in', 'opt_out', 'unknown')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id),
  status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'closed', 'escalated')),
  current_intent VARCHAR(50),
  pending_slots JSONB DEFAULT '{}',
  context JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id),
  conversation_id UUID REFERENCES conversations(id),
  direction VARCHAR(3) NOT NULL CHECK (direction IN ('in', 'out')),
  body TEXT NOT NULL,
  twilio_sid VARCHAR(50),
  status VARCHAR(20) DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'undelivered', 'received')),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES customers(id),
  service VARCHAR(100) NOT NULL,
  service_price DECIMAL(10,2),
  date DATE NOT NULL,
  time TIME NOT NULL,
  location VARCHAR(255) DEFAULT 'Downtown Spa',
  provider VARCHAR(255),
  status VARCHAR(20) DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled', 'rescheduled', 'completed')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(50) NOT NULL,
  idempotency_key VARCHAR(100) UNIQUE,
  payload JSONB NOT NULL,
  status VARCHAR(20) DEFAULT 'received' CHECK (status IN ('received', 'processed', 'failed')),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_conversations_customer ON conversations(customer_id);
CREATE INDEX idx_messages_conversation ON messages(conversation_id);
CREATE INDEX idx_appointments_customer ON appointments(customer_id);
CREATE INDEX idx_webhook_events_idempotency ON webhook_events(idempotency_key);
