/**
 * Mock Boulevard booking system
 * Generates realistic availability and handles booking operations
 */

const SERVICES = [
  { name: 'Facial', price: 120, duration: 60 },
  { name: 'Deep Tissue Massage', price: 150, duration: 90 },
  { name: 'Body Wrap', price: 100, duration: 60 },
  { name: 'Chemical Peel', price: 180, duration: 45 },
  { name: 'Hot Stone Massage', price: 140, duration: 75 },
  { name: 'Hydrating Facial', price: 135, duration: 60 },
  { name: 'Aromatherapy Massage', price: 130, duration: 60 },
];

const LOCATION = 'Downtown Spa';

const TIME_SLOTS = [
  '9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM',
  '12:00 PM', '12:30 PM', '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM',
  '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM'
];

function findService(query) {
  if (!query) return null;
  const q = query.toLowerCase();
  return SERVICES.find(s => s.name.toLowerCase().includes(q)) || null;
}

function getAvailability(service, dateStr, timePreference) {
  // Generate 2-4 realistic slots for the requested date
  const available = [];
  const slots = [...TIME_SLOTS];
  
  // Filter by time preference
  if (timePreference === 'morning') {
    slots.splice(6); // before noon
  } else if (timePreference === 'afternoon') {
    slots.splice(0, 6); // noon onwards
  } else if (timePreference === 'evening') {
    slots.splice(0, 12); // 3pm onwards
  }
  
  // Pick 2-3 random slots
  const count = Math.min(slots.length, 2 + Math.floor(Math.random() * 2));
  const shuffled = slots.sort(() => Math.random() - 0.5);
  
  for (let i = 0; i < count; i++) {
    available.push({
      time: shuffled[i],
      date: dateStr,
      service: service.name,
      price: service.price,
      duration: service.duration,
      location: LOCATION,
      provider: 'Available'
    });
  }
  
  // Sort by time
  available.sort((a, b) => {
    const timeA = new Date(`2026-01-01 ${a.time}`);
    const timeB = new Date(`2026-01-01 ${b.time}`);
    return timeA - timeB;
  });
  
  return available;
}

function getAllServices() {
  return SERVICES;
}

module.exports = { findService, getAvailability, getAllServices, LOCATION, SERVICES };
