const express = require('express');
const http = require('http');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const cors = require('cors');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-demo-key';
const DB_FILE = process.env.DB_FILE || './demo.db';

// --- DB setup & migrations ---
const db = new Database(DB_FILE);

function migrate() {
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // create 3 default rooms if they don't exist
  const countRooms = db.prepare('SELECT COUNT(*) AS c FROM rooms').get().c;
  if (countRooms === 0) {
    const insert = db.prepare('INSERT INTO rooms (name) VALUES (?)');
    insert.run('general');
    insert.run('random');
    insert.run('help');
    console.log('Inserted default rooms: general, random, help');
  }
}

migrate();

// --- helpers ---
const createUserStmt = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)');
const getUserByUsername = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?');
const getUserById = db.prepare('SELECT id, username FROM users WHERE id = ?');

function generateToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
}

function verifyTokenFromHeader(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Missing token' });
  const token = auth.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// --- Express setup ---
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Demo ---
app.get('/demo', async (req, resp) => {
  resp.sendFile(path.join(__dirname, './public/index.html'));
})


// --- Auth routes ---
app.post('/signup', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  try {
    const hash = await bcrypt.hash(password, 10);
    const info = createUserStmt.run(username, hash);
    const user = { id: info.lastInsertRowid, username };
    const token = generateToken(user);
    res.json({ user, token });
  } catch (e) {
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'username taken' });
    console.error(e);
    res.status(500).json({ error: 'internal' });
  }
});

app.post('/signin', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  const row = getUserByUsername.get(username);
  if (!row) return res.status(401).json({ error: 'invalid credentials' });
  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return res.status(401).json({ error: 'invalid credentials' });
  const user = { id: row.id, username: row.username };
  const token = generateToken(user);
  res.json({ user, token });
});

// --- API: rooms & messages ---
app.get('/rooms', (req, res) => {
  const rows = db.prepare('SELECT id, name FROM rooms ORDER BY id').all();
  res.json(rows);
});

app.get('/rooms/:id/messages', (req, res) => {
  const roomId = Number(req.params.id);
  if (!roomId) return res.status(400).json({ error: 'invalid room id' });
  const rows = db.prepare(`
    SELECT m.id, m.room_id, m.user_id, u.username, m.content, m.created_at
    FROM messages m
    JOIN users u ON u.id = m.user_id
    WHERE m.room_id = ?
    ORDER BY m.created_at ASC
  `).all(roomId);
  res.json(rows);
});

// --- HTTP server & Socket.IO ---
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Middleware to authenticate sockets using same JWT method
io.use((socket, next) => {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication error: token required'));
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    socket.user = { id: payload.id, username: payload.username };
    return next();
  } catch (e) {
    return next(new Error('Authentication error: invalid token'));
  }
});

io.on('connection', (socket) => {
  console.log('socket connected', socket.id, 'user', socket.user.username);

  // client should join rooms by sending 'room:join' with roomId
  socket.on('room:join', (roomId, cb) => {
    try {
      roomId = Number(roomId);
      const room = db.prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
      if (!room) return cb && cb({ error: 'room not found' });
      socket.join('room:' + roomId);
      cb && cb({ ok: true });
    } catch (e) {
      cb && cb({ error: 'failed to join' });
    }
  });

  // sending a message via websocket
  socket.on('message:send', (payload, cb) => {
    // payload: { roomId, content }
    try {
      const roomId = Number(payload.roomId);
      const content = String(payload.content || '').trim();
      if (!roomId || !content) return cb && cb({ error: 'roomId and content required' });
      // ensure room exists
      const room = db.prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
      if (!room) return cb && cb({ error: 'room not found' });
      const insert = db.prepare('INSERT INTO messages (room_id, user_id, content) VALUES (?, ?, ?)');
      const info = insert.run(roomId, socket.user.id, content);
      const message = db.prepare(`SELECT m.id, m.room_id, m.user_id, u.username, m.content, m.created_at
        FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?`).get(info.lastInsertRowid);
      // broadcast to room
      io.to('room:' + roomId).emit('message:new', message);
      cb && cb({ ok: true, message });
    } catch (e) {
      console.error('message:send error', e);
      cb && cb({ error: 'failed' });
    }
  });

  // delete a message via websocket
  socket.on('message:delete', (payload, cb) => {
    // payload: { messageId }
    try {
      const messageId = Number(payload.messageId);
      if (!messageId) return cb && cb({ error: 'messageId required' });
      const message = db.prepare('SELECT id, user_id, room_id FROM messages WHERE id = ?').get(messageId);
      if (!message) return cb && cb({ error: 'message not found' });
      // allow only owner to delete in demo
      if (message.user_id !== socket.user.id) return cb && cb({ error: 'not allowed' });
      db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);
      io.to('room:' + message.room_id).emit('message:deleted', { id: messageId });
      cb && cb({ ok: true });
    } catch (e) {
      console.error('message:delete error', e);
      cb && cb({ error: 'failed' });
    }
  });

  socket.on('disconnect', (reason) => {
    console.log('socket disconnected', socket.id, reason);
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  console.log('Open public/index.html to try the demo');
});
