// Parses email text or iOS Shortcut Mail webhook payloads to detect interviews, meetings, or shopping items.

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const { subject = '', body = '', nowIso = new Date().toISOString() } = req.body || {};
  const combined = `${subject}\n${body}`.trim();
  if (!combined) {
    return res.status(400).json({ error: 'Missing email content' });
  }

  if (!apiKey) {
    // Lightweight regex fallback if no server key
    const lower = combined.toLowerCase();
    const isInterview = /\b(interview|screening|recruiter|hiring)\b/.test(lower);
    const isMeeting = /\b(meeting|zoom|google meet|teams|call|appointment)\b/.test(lower);
    const timeMatch = combined.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
    let time = '10:00';
    if (timeMatch) {
      let h = parseInt(timeMatch[1], 10);
      const m = timeMatch[2];
      const ap = (timeMatch[3] || '').toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      time = `${String(h).padStart(2, '0')}:${m}`;
    }
    return res.status(200).json({
      detected: isInterview || isMeeting,
      tasks: isInterview || isMeeting
        ? [{ name: subject || 'Scheduled Meeting', emoji: isInterview ? '🎯' : '📅', time, important: true }]
        : [],
      groceries: []
    });
  }

  try {
    const prompt = [
      'Extract any scheduled interview, appointment, meeting, sync-up, Zoom/Meet/Teams invite, or shopping/grocery items from this message.',
      'Return valid JSON with exact shape:',
      '{"detected": boolean, "tasks": [{"name": string, "emoji": "🎯"|"🏥"|"🔄"|"📅", "time": "HH:MM", "important": true, "platform": string}], "groceries": [string]}',
      'Use "🎯" for interviews, "🏥" for appointments, "🔄" for sync-ups, and "📅" for meetings. Keep task names concise (under 45 chars).',
      `Current time: ${nowIso}`,
      `Message:\n${combined.slice(0, 3500)}`
    ].join('\n');

    const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    for (const model of models) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
          })
        }
      );
      if (response.ok) {
        const data = await response.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const parsed = JSON.parse(raw);
        return res.status(200).json({
          detected: Boolean(parsed.detected),
          tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
          groceries: Array.isArray(parsed.groceries) ? parsed.groceries : []
        });
      }
    }
    return res.status(503).json({ error: 'Parser temporarily busy' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Parse error' });
  }
}
