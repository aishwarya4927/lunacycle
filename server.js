require('dotenv').config();
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET is not set');

// Middleware
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize DB schema on start
db.initDB();

// Authentication Middleware
const authenticateToken = (req, res, next) => {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Access denied' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
};

// --- AUTH ROUTES ---

// Register
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password || password.length < 8) {
      return res.status(400).json({ error: 'Enter a name, an email and a password of at least 8 characters' });
    }
    
    // Check if user exists
    const existingUser = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: 'User already exists' });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Insert user
    const newUser = await db.query(
      'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email',
      [name, email, passwordHash]
    );

    // Create token
    const token = jwt.sign({ id: newUser.rows[0].id, name: newUser.rows[0].name }, JWT_SECRET, { expiresIn: '7d' });
    
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    res.status(201).json({ user: newUser.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Login
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Find user
    const user = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    if (user.rows.length === 0) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    // Check password
    const validPassword = await bcrypt.compare(password, user.rows[0].password_hash);
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    // Create token
    const token = jwt.sign({ id: user.rows[0].id, name: user.rows[0].name }, JWT_SECRET, { expiresIn: '7d' });
    
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    res.json({ user: { id: user.rows[0].id, name: user.rows[0].name, email: user.rows[0].email } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Logout
app.post('/api/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ message: 'Logged out successfully' });
});

// Get Current User
app.get('/api/me', authenticateToken, async (req, res) => {
  try {
    const user = await db.query('SELECT id, name, email FROM users WHERE id = $1', [req.user.id]);
    if (user.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ user: user.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- DATA ROUTES ---

// Get all cycle logs for the user
app.get('/api/logs', authenticateToken, async (req, res) => {
  try {
    const result = await db.query(
      "SELECT id, to_char(date, 'YYYY-MM-DD') as date, cycle_day, phase, symptoms, flow_intensity, mood, water_intake, created_at FROM cycle_logs WHERE user_id = $1 ORDER BY date DESC",
      [req.user.id]
    );
    res.json({ logs: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Save or update today's log
app.post('/api/logs', authenticateToken, async (req, res) => {
  try {
    const { date, symptoms, flow_intensity, mood, water_intake } = req.body;
    
    // Upsert logic for PostgreSQL
    const query = `
      INSERT INTO cycle_logs (user_id, date, symptoms, flow_intensity, mood, water_intake)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (user_id, date) 
      DO UPDATE SET 
        symptoms = EXCLUDED.symptoms,
        flow_intensity = EXCLUDED.flow_intensity,
        mood = EXCLUDED.mood,
        water_intake = EXCLUDED.water_intake
      RETURNING *;
    `;
    
    const result = await db.query(query, [
      req.user.id, 
      date, 
      JSON.stringify(symptoms || {}), 
      flow_intensity || null, 
      mood || null, 
      water_intake || 0
    ]);
    
    res.json({ log: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Toggle period status for a specific date
app.post('/api/period-toggle', authenticateToken, async (req, res) => {
  try {
    const { date, isPeriod } = req.body;
    const flow = isPeriod ? 'medium' : null;
    
    // We only update flow_intensity. If row doesn't exist, we create it.
    const query = `
      INSERT INTO cycle_logs (user_id, date, flow_intensity)
      VALUES ($1, $2, $3)
      ON CONFLICT (user_id, date) 
      DO UPDATE SET flow_intensity = EXCLUDED.flow_intensity
      RETURNING *;
    `;
    
    const result = await db.query(query, [req.user.id, date, flow]);
    res.json({ log: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Log a range of period dates
app.post('/api/period-range', authenticateToken, async (req, res) => {
  try {
    const { startDate, endDate } = req.body;
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    if (start > end) {
      return res.status(400).json({ error: 'Start date must be before end date' });
    }

    // Iterate through dates and upsert
    const query = `
      INSERT INTO cycle_logs (user_id, date, flow_intensity)
      VALUES ($1, $2, 'medium')
      ON CONFLICT (user_id, date) 
      DO UPDATE SET flow_intensity = 'medium';
    `;
    
    // Use a transaction or just loop sequentially
    let curr = new Date(start);
    while (curr <= end) {
      const dateStr = curr.toISOString().split('T')[0];
      await db.query(query, [req.user.id, dateStr]);
      curr.setDate(curr.getDate() + 1);
    }
    
    res.json({ message: 'Period range logged successfully' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Fallback route for SPA
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
