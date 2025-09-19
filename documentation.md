# Chat App Documentation

This is a demo chat application built with **Express.js**, **SQLite**, **JWT authentication**, and **Socket.IO**.  
It supports user authentication, chat rooms, and real-time messaging.

---

## Table of Contents

- [Setup](#setup)
- [Authentication](#authentication)
- [REST API](#rest-api)
  - [POST /signup](#post-signup)
  - [POST /signin](#post-signin)
  - [GET /rooms](#get-rooms)
  - [GET /rooms/:id/messages](#get-roomsidmessages)
- [Socket.IO Events](#socketio-events)
  - [Connection Authentication](#connection-authentication)
  - [room:join](#roomjoin)
  - [message:send](#messagesend)
  - [message:delete](#messagedelete)
  - [message:new](#messagenew)
  - [message:deleted](#messagedeleted)
- [Database Schema](#database-schema)

---

## Setup

```bash
npm install
node server.js
```

Server runs on **http://localhost:3000**.

---

## Authentication

This app uses **JWT tokens**.  
- When signing up or signing in, the server returns a token.  
- Include the token in **Socket.IO handshake** or API `Authorization` header.

### Example HTTP Header:

```
Authorization: Bearer <token>
```

### Example Socket.IO Connection:

```js
const socket = io("http://localhost:3000", {
  auth: { token: "<jwt>" }
});
```

---

## REST API

### POST `/signup`

Register a new user.

**Request Body:**

```json
{
  "username": "alice",
  "password": "mypassword"
}
```

**Response:**

```json
{
  "user": { "id": 1, "username": "alice" },
  "token": "<jwt>"
}
```

Errors:
- `400` → missing fields
- `409` → username taken

---

### POST `/signin`

Log in an existing user.

**Request Body:**

```json
{
  "username": "alice",
  "password": "mypassword"
}
```

**Response:**

```json
{
  "user": { "id": 1, "username": "alice" },
  "token": "<jwt>"
}
```

Errors:
- `400` → missing fields
- `401` → invalid credentials

---

### GET `/rooms`

List all available chat rooms.

**Response:**

```json
[
  { "id": 1, "name": "general" },
  { "id": 2, "name": "random" },
  { "id": 3, "name": "help" }
]
```

---

### GET `/rooms/:id/messages`

Fetch all messages in a room.

**Response:**

```json
[
  {
    "id": 1,
    "room_id": 1,
    "user_id": 1,
    "username": "alice",
    "content": "Hello world",
    "created_at": "2025-09-20T12:34:56Z"
  }
]
```

Errors:
- `400` → invalid room id

---

## Socket.IO Events

### Connection Authentication

Clients must provide a valid JWT when connecting:

```js
const socket = io("http://localhost:3000", {
  auth: { token: "<jwt>" }
});
```

If authentication fails, the connection is rejected.

---

### `room:join`

Join a room to start receiving messages.

**Emit:**

```js
socket.emit("room:join", 1, (response) => {
  console.log(response);
});
```

- `1` = room ID.

**Callback Response:**

```json
{ "ok": true }
```

Errors:
```json
{ "error": "room not found" }
```

---

### `message:send`

Send a message to a room.

**Emit:**

```js
socket.emit("message:send", { roomId: 1, content: "Hello!" }, (response) => {
  console.log(response);
});
```

**Callback Response:**

```json
{
  "ok": true,
  "message": {
    "id": 1,
    "room_id": 1,
    "user_id": 1,
    "username": "alice",
    "content": "Hello!",
    "created_at": "2025-09-20T12:34:56Z"
  }
}
```

Errors:
```json
{ "error": "roomId and content required" }
```

---

### `message:delete`

Delete a message (only the sender can delete their own).

**Emit:**

```js
socket.emit("message:delete", { messageId: 1 }, (response) => {
  console.log(response);
});
```

**Callback Response:**

```json
{ "ok": true }
```

Errors:
```json
{ "error": "not allowed" }
```

---

### `message:new` (Broadcast)

When a new message is sent, all users in the room receive this event.

**Received:**

```json
{
  "id": 1,
  "room_id": 1,
  "user_id": 1,
  "username": "alice",
  "content": "Hello!",
  "created_at": "2025-09-20T12:34:56Z"
}
```

---

### `message:deleted` (Broadcast)

When a message is deleted, all users in the room receive:

```json
{ "id": 1 }
```

---

## Database Schema

### Users

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Rooms

```sql
CREATE TABLE rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL
);
```

### Messages

```sql
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(room_id) REFERENCES rooms(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
```

---

## Notes

- Default rooms: `general`, `random`, `help`
- Tokens expire in **7 days**
- Only message authors can delete their messages

---

