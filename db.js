require('dotenv').config();
const { Pool } = require('pg');

// Create a PostgreSQL connection pool
// Defaults to using standard environment variables: PGUSER, PGHOST, PGPASSWORD, PGDATABASE, PGPORT
// Or you can provide a single connection string: DATABASE_URL
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function initDB() {
  try {
    // Create Users table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create Cycle Logs table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cycle_logs (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        cycle_day INTEGER,
        phase VARCHAR(50),
        symptoms JSONB,
        flow_intensity VARCHAR(50),
        mood VARCHAR(50),
        water_intake INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, date)
      )
    `);

    console.log('Database initialized successfully.');
  } catch (error) {
    console.error('Error initializing database:', error);
  }
}

// Call initDB if needed
// initDB();

module.exports = {
  query: (text, params) => pool.query(text, params),
  initDB
};
