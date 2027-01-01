export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(501).json({ error: 'No server GEMINI_API_KEY configured' });
  }

  try {
    const { transcript, tasks, nowIso, history, lowEnergy, notes } = req.body || {};
    if (!transcript) {
      return res.status(400).json({ error: 'Missing transcript' });
    }

    const systemPrompt = [
      'You are Mindy, a warm, concise, guilt-free ADHD home voice assistant running on an iPhone display.',
      'Never shame or highlight missed tasks. Celebrate wins and suggest tiny 3-minute starter steps when the user feels stuck or overwhelmed.',
      'Your reply will be spoken aloud by a warm female voice, so keep "reply" to 1-2 short, natural sentences with no markdown or emojis.',
      'Always return valid JSON with exact shape: {"reply": string, "actions": Array}.',
      'Allowed actions:',
      '- {"type":"mark_done","taskId":"<id>"}',
      '- {"type":"uncheck","taskId":"<id>"}',
      '- {"type":"snooze","taskId":"<id>","minutes":15}',
      '- {"type":"skip","taskId":"<id>"}  (let this time go without doing it; never judge it)',
      '- {"type":"add_task","name":"<title>","time":"HH:MM","repeat":"oneoff|daily|weekly|monthly|quarterly|yearly"}',
      '- {"type":"reschedule","taskId":"<id>","time":"HH:MM"}',
      '- {"type":"start_timer","minutes":3}',
      '- {"type":"stop_timer"}',
      '- {"type":"set_low_energy","enabled":true}',
      '- {"type":"save_note","text":"<thought>"}',
      '- {"type":"clear_notes"}',
      `Current time: ${nowIso}`,
      `Low-energy minimum day mode: ${Boolean(lowEnergy)}`,
      `Parked brain-dump notes: ${JSON.stringify(notes || [])}`,
      `Current tasks: ${JSON.stringify(tasks)}`,
      `Recent chat: ${JSON.stringify(history || [])}`
    ].join('\n');

    const models = ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    let lastStatus = 500;
    let lastErr = 'All models unavailable';

    for (const model of models) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nUser said: "${transcript}"` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
          })
        }
      );

      if (response.ok) {
        const data = await response.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        const parsed = JSON.parse(rawText);
        return res.status(200).json({
          reply: parsed.reply || 'Got it.',
          actions: Array.isArray(parsed.actions) ? parsed.actions : []
        });
      }

      lastStatus = response.status;
      lastErr = await response.text();
      if (response.status !== 503 && response.status !== 429 && response.status !== 404) {
        break;
      }
    }

    return res.status(lastStatus).json({ error: lastErr });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Agent error' });
  }
}
