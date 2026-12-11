import { google } from 'googleapis';

function sanitizeCell(val) {
  const str = String(val || '').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function validateInquiry({ name = '', contactNumber = '', email = '', city = '' }) {
  if (name.length < 2 || name.length > 80) return 'Enter your full name.';
  if (contactNumber && !/^[+()\d\s.-]{4,24}$/.test(contactNumber)) return 'Enter a valid contact number (4 to 24 digits).';
  if (!validEmail(email) || email.length > 254) return 'Enter a valid email address (e.g., name@example.com).';
  if (city.length < 2 || city.length > 80) return 'Enter your city.';
  return '';
}

export default async function handler(req, res) {
  // CORS configuration
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const name = String(body.name || '').trim();
    const contactNumber = String(body.contactNumber || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const city = String(body.city || '').trim();
    const company = String(body.company || '').trim();

    // Honeypot bot protection
    if (company) {
      return res.status(201).json({ ok: true });
    }

    const validationError = validateInquiry({ name, contactNumber, email, city });
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const cleanEnv = (v) => String(v || '').trim().replace(/^["']|["']$/g, '');
    const serviceAccountEmail = cleanEnv(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL);
    const rawPrivateKey = process.env.GOOGLE_PRIVATE_KEY;
    const spreadsheetId = cleanEnv(process.env.GOOGLE_SPREADSHEET_ID);
    const sheetName = cleanEnv(process.env.GOOGLE_SHEET_TAB_NAME) || 'Inquiries';

    if (!serviceAccountEmail || !rawPrivateKey || !spreadsheetId) {
      console.error('Missing Google Sheets credentials in environment variables.');
      return res.status(503).json({ error: 'The form is temporarily unavailable. Missing configuration.' });
    }

    const privateKey = rawPrivateKey.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
    const auth = new google.auth.JWT({
      email: serviceAccountEmail,
      key: privateKey,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });

    const sheets = google.sheets({ version: 'v4', auth });
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const rowValues = [
      timestamp,
      sanitizeCell(name),
      sanitizeCell(contactNumber || 'N/A'),
      sanitizeCell(email),
      sanitizeCell(city),
    ];

    try {
      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: `${sheetName}!A:E`,
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [rowValues] },
      });
    } catch (sheetErr) {
      if (sheetErr.message && sheetErr.message.includes('Unable to parse range')) {
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: 'A:E',
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: { values: [rowValues] },
        });
      } else {
        throw sheetErr;
      }
    }

    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error('Google Sheets submission error:', error);
    return res.status(500).json({ error: 'The form is temporarily unavailable. Please try again shortly.' });
  }
}
