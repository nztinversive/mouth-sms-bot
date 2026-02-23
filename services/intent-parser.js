/**
 * OpenAI-powered intent parser
 * Extracts structured intent + slots from natural language SMS
 */

const OpenAI = require('openai');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const SYSTEM_PROMPT = `You are an intent parser for a spa booking SMS bot. Extract the customer's intent and any relevant details from their message.

Available services: Facial ($120), Deep Tissue Massage ($150), Body Wrap ($100), Chemical Peel ($180), Hot Stone Massage ($140), Hydrating Facial ($135), Aromatherapy Massage ($130).

Location: Downtown Spa

Current date/time: {{CURRENT_DATETIME}}

{{CONTEXT}}

Respond with ONLY a JSON object (no markdown, no explanation):
{
  "intent": "book|reschedule|cancel|confirm|decline|availability|recommendation|greeting|unknown",
  "confidence": 0.0-1.0,
  "slots": {
    "service": "extracted service name or null",
    "date": "YYYY-MM-DD or relative like 'next tuesday' resolved to actual date, or null",
    "time": "HH:MM AM/PM or null",
    "time_preference": "morning|afternoon|evening|null",
    "selection": "number if picking from options, or null"
  },
  "raw_text": "original message"
}

Rules:
- Resolve relative dates to actual dates based on current date
- "1", "2", "3" alone usually mean selecting from numbered options
- "yes", "yeah", "sure", "ok" map to "confirm"
- "no", "nah", "nevermind" map to "decline"
- If the message is ambiguous, set confidence below 0.6
- For greetings like "hi", "hello", use intent "greeting"`;

async function parseIntent(messageBody, conversationContext = {}) {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', { 
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'America/Chicago'
  });
  
  let contextStr = '';
  if (conversationContext.current_intent) {
    contextStr += `\nCustomer is currently in a "${conversationContext.current_intent}" flow.`;
  }
  if (conversationContext.pending_slots) {
    contextStr += `\nPending info needed: ${JSON.stringify(conversationContext.pending_slots)}`;
  }
  if (conversationContext.last_options) {
    contextStr += `\nLast options presented: ${JSON.stringify(conversationContext.last_options)}`;
  }
  if (conversationContext.appointments) {
    contextStr += `\nCustomer's upcoming appointments: ${JSON.stringify(conversationContext.appointments)}`;
  }
  
  const prompt = SYSTEM_PROMPT
    .replace('{{CURRENT_DATETIME}}', dateStr)
    .replace('{{CONTEXT}}', contextStr);

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-5-mini',
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: messageBody }
      ],
      max_completion_tokens: 300,
    });

    const content = response.choices[0]?.message?.content?.trim();
    
    // Strip markdown fences if present
    const cleaned = content.replace(/^```json?\n?/, '').replace(/\n?```$/, '');
    return JSON.parse(cleaned);
  } catch (error) {
    console.error('Intent parse error:', error);
    return {
      intent: 'unknown',
      confidence: 0,
      slots: {},
      raw_text: messageBody,
      error: error.message
    };
  }
}

module.exports = { parseIntent };
