// Multi-account .ics Calendar Sync (Google Calendar, Apple iCloud, Outlook)
// Parses VEVENT blocks for today & next 24h, tagging interviews and meetings.

function unfoldIcs(raw) {
  return raw.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
}

function parseIcsDate(val) {
  if (!val) return null;
  // Format: YYYYMMDD or YYYYMMDDTHHMMSS(Z)
  const clean = val.trim();
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, hh = '09', mm = '00', ss = '00', z] = m;
  if (z === 'Z') {
    return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
  }
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
}

function parseEvents(icsText, nowMs, windowEndMs) {
  const unfolded = unfoldIcs(icsText);
  const blocks = unfolded.split('BEGIN:VEVENT').slice(1);
  const events = [];

  for (const block of blocks) {
    const endIdx = block.indexOf('END:VEVENT');
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const lines = body.split(/\r?\n/);

    let summary = '';
    let dtstart = '';
    let uid = '';
    let location = '';
    let description = '';

    for (const line of lines) {
      if (line.startsWith('SUMMARY')) summary = line.split(':').slice(1).join(':').trim();
      else if (line.startsWith('DTSTART')) dtstart = line.split(':').slice(1).join(':').trim();
      else if (line.startsWith('UID')) uid = line.split(':').slice(1).join(':').trim();
      else if (line.startsWith('LOCATION')) location = line.split(':').slice(1).join(':').trim();
      else if (line.startsWith('DESCRIPTION')) description = line.split(':').slice(1).join(':').trim();
    }

    if (!summary || !dtstart) continue;
    const startDate = parseIcsDate(dtstart);
    if (!startDate) continue;

    const ts = startDate.getTime();
    // Include events from 2 hours ago up to 24 hours ahead
    if (ts < nowMs - 2 * 3600 * 1000 || ts > windowEndMs) continue;

    const fullText = `${summary} ${location} ${description}`;
    const lower = fullText.toLowerCase();
    const isInterview = /\b(interview|screening|technical round|hr round|hiring|recruiter|panel)\b/.test(lower);
    const isAppointment = /\b(appointment|doctor|dentist|clinic|hospital|visa|salon|service)\b/.test(lower);
    const isSync = /\b(sync|syncup|sync-up|standup|1:1|catchup)\b/.test(lower);
    const isMeeting = /\b(meeting|call|zoom|meet|teams|review|demo|webinar)\b/.test(lower);

    const platform = lower.includes('zoom.us')
      ? 'Zoom'
      : lower.includes('meet.google.com')
        ? 'Google Meet'
        : lower.includes('teams.microsoft.com')
          ? 'Teams'
          : 'Calendar';

    const urlMatch = fullText.match(/https?:\/\/[^\s\\]+/);
    const joinUrl = urlMatch ? urlMatch[0] : '';

    const hh = String(startDate.getHours()).padStart(2, '0');
    const mm = String(startDate.getMinutes()).padStart(2, '0');
    const y = startDate.getFullYear();
    const mo = String(startDate.getMonth() + 1).padStart(2, '0');
    const day = String(startDate.getDate()).padStart(2, '0');

    events.push({
      id: `cal_${(uid || summary + dtstart).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`,
      name: summary.replace(/\\,/g, ',').replace(/\\n/g, ' ').slice(0, 64),
      emoji: isInterview ? '🎯' : isAppointment ? '🏥' : isSync ? '🔄' : isMeeting ? '📅' : '🗓️',
      time: `${hh}:${mm}`,
      onlyDate: `${y}-${mo}-${day}`,
      important: isInterview || isMeeting || isAppointment || isSync,
      platform,
      joinUrl,
      kind: isInterview ? 'interview' : isAppointment ? 'appointment' : isSync ? 'syncup' : isMeeting ? 'meeting' : 'event'
    });
  }
  return events;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { urls } = req.body || {};
    if (!Array.isArray(urls) || urls.length === 0) {
      return res.status(200).json({ events: [], errors: [] });
    }

    const nowMs = Date.now();
    const windowEndMs = nowMs + 24 * 3600 * 1000;
    const allEvents = [];
    const errors = [];

    for (const rawUrl of urls.slice(0, 8)) {
      const url = String(rawUrl || '').trim().replace(/^webcal:\/\//i, 'https://');
      if (!url.startsWith('https://') && !url.startsWith('http://')) {
        errors.push(`Invalid URL skipped: ${url.slice(0, 32)}`);
        continue;
      }
      try {
        const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!resp.ok) {
          errors.push(`Calendar fetch failed (${resp.status})`);
          continue;
        }
        const text = await resp.text();
        allEvents.push(...parseEvents(text, nowMs, windowEndMs));
      } catch (e) {
        errors.push(e.message || 'Calendar fetch error');
      }
    }

    return res.status(200).json({ events: allEvents, errors });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Sync error' });
  }
}
