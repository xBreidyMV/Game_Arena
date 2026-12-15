'use strict';
const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');
const Room = require('./src/Room');
const Matchmaker = require('./src/Matchmaker');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const BOT_FILL = process.env.BOT_FILL !== undefined
  ? Math.max(0, parseInt(process.env.BOT_FILL, 10) || 0)
  : 4; // los bots rellenan la sala hasta este número de jugadores
const MAX_ROOMS = 50;

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 2e4,
  perMessageDeflate: false,
  pingInterval: 10000,
  pingTimeout: 8000,
});

const rooms = new Map();
const matchmakingQueue = new Map();
const reconnectTimers = new Map();

app.use(express.static(path.join(__dirname, 'public')));
app.get('/shared.js', (req, res) => res.sendFile(path.join(__dirname, 'shared', 'shared.js')));
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/rooms', (req, res) => {
  const list = [...rooms.values()].map((r) => r.info()).sort((a, b) => b.players - a.players);
  res.json(list);
});

function sanitizeRoom(raw) {
  const id = String(raw == null ? '' : raw).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
  return id || 'arena';
}

function createRoom(roomId, options = {}) {
  return new Room(roomId, io, {
    botFill: options.botFill === undefined ? BOT_FILL : options.botFill,
    killLimit: options.killLimit,
    maxPlayers: options.maxPlayers,
  });
}

const matchmaker = new Matchmaker({
  rooms,
  createRoom,
  maxRooms: MAX_ROOMS,
  maxPlayers: Room.CFG.maxPlayers,
});

function joinRoom(socket, data, ack) {
  const reply = typeof ack === 'function' ? ack : () => {};
  try {
    if (socket.data.player) return reply({ ok: false, error: 'Ya estás dentro de una partida' });
    const d = data && typeof data === 'object' ? data : {};
    const roomId = sanitizeRoom(d.room);
    let room = rooms.get(roomId);
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return reply({ ok: false, error: 'Servidor lleno, inténtalo más tarde' });
      const killLimit = Number(d.killLimit);
      const maxPlayers = Number(d.maxPlayers);
      const botFill = Number(d.botFill);
      room = createRoom(roomId, {
        killLimit: Number.isFinite(killLimit) ? killLimit : undefined,
        maxPlayers: Number.isFinite(maxPlayers) ? maxPlayers : undefined,
        botFill: Number.isFinite(botFill) ? botFill : undefined,
      });
      rooms.set(roomId, room);
      room.start();
    }
    const sessionId = typeof d.sessionId === 'string' ? d.sessionId.replace(/[^a-z0-9_-]/gi, '').slice(0, 64) : '';
    let player = null;
    if (sessionId) {
      for (const candidate of room.players.values()) {
        if (!candidate.isBot && candidate.sessionId === sessionId) {
          player = candidate;
          break;
        }
      }
    }
    if (player) {
      clearTimeout(reconnectTimers.get(sessionId));
      reconnectTimers.delete(sessionId);
      player.socket = socket;
      player.connected = true;
      socket.join(room.channel);
      socket.data.room = room;
      socket.data.player = player;
      reply({ ok: true, reconnected: true, id: player.id, room: roomId, cfg: room.publicConfig(), sessionId });
      room.boardDirty = true;
      return;
    }
    if (room.humanCount() >= room.maxPlayers) return reply({ ok: false, error: 'La sala está llena' });
    const playerId = sessionId || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    player = room.addHuman(socket, d.name, d.color, d.team, playerId);
    socket.data.room = room;
    socket.data.player = player;
    reply({ ok: true, id: player.id, room: roomId, cfg: room.publicConfig(), sessionId: playerId });
  } catch (err) {
    console.error('join error:', err);
    reply({ ok: false, error: 'Error interno del servidor' });
  }
}

function leave(socket) {
  matchmakingQueue.delete(socket.id);
  const room = socket.data.room;
  const player = socket.data.player;
  if (!room || !player) return;
  socket.leave(room.channel);
  room.removePlayer(player.id);
  socket.data.room = null;
  socket.data.player = null;
  if (room.humanCount() === 0) {
    room.stop();
    if (rooms.get(room.id) === room) rooms.delete(room.id);
  }
}

io.on('connection', (socket) => {
  socket.data.room = null;
  socket.data.player = null;

  socket.on('join', (data, ack) => {
    matchmakingQueue.delete(socket.id);
    joinRoom(socket, data, ack);
  });

  socket.on('matchmake', (data, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (socket.data.player) return reply({ ok: false, error: 'Ya estás dentro de una partida' });
    if (matchmakingQueue.has(socket.id)) return reply({ ok: true, searching: true });
    matchmakingQueue.set(socket.id, {
      socket,
      name: data && typeof data === 'object' ? data.name : '',
      color: data && typeof data === 'object' ? data.color : '',
      team: data && typeof data === 'object' ? data.team : 'free',
      sessionId: data && typeof data === 'object' ? data.sessionId : '',
      queuedAt: Date.now(),
      ack: reply,
    });
    reply({ ok: true, searching: true });
  });

  socket.on('cancel_matchmake', () => {
    matchmakingQueue.delete(socket.id);
  });

  socket.on('input', (arr) => {
    const { room, player } = socket.data;
    if (!room || !player) return;
    try { room.pushInputs(player, arr); } catch (err) { console.error('input error:', err); }
  });

  socket.on('chat', (text) => {
    const { room, player } = socket.data;
    if (!room || !player) return;
    try { room.chat(player, text); } catch (err) { console.error('chat error:', err); }
  });

  socket.on('ping', (cb) => { if (typeof cb === 'function') cb(); });

  socket.on('leave', () => leave(socket));
  socket.on('disconnect', () => {
    matchmakingQueue.delete(socket.id);
    const room = socket.data.room;
    const player = socket.data.player;
    if (!room || !player) return;
    socket.data.room = null;
    socket.data.player = null;
    player.socket = null;
    player.connected = false;
    room.syncBots();

    if (!player.sessionId) return;
    const sessionId = player.sessionId;
    clearTimeout(reconnectTimers.get(sessionId));
    reconnectTimers.set(sessionId, setTimeout(() => {
      reconnectTimers.delete(sessionId);
      room.removePlayer(player.id);
      if (room.humanCount() === 0) {
        room.stop();
        if (rooms.get(room.id) === room) rooms.delete(room.id);
      }
    }, 20000));
  });
});

const matchmakingTimer = setInterval(() => {
  const now = Date.now();
  for (const [socketId, request] of matchmakingQueue) {
    if (!request.socket.connected) {
      matchmakingQueue.delete(socketId);
      continue;
    }
    if (now - request.queuedAt < 400) continue;

    const room = matchmaker.assign();
    matchmakingQueue.delete(socketId);
    if (!room) {
      request.ack({ ok: false, error: 'Servidor lleno, inténtalo más tarde' });
      continue;
    }
    joinRoom(request.socket, {
      name: request.name,
      color: request.color,
      team: request.team,
      sessionId: request.sessionId,
      room: room.id,
    }, (res) => {
      request.socket.emit('matchmaking_result', res);
    });
  }
}, 200);
matchmakingTimer.unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Arena Blaster escuchando en http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) console.log(`  En tu red local:        http://${ni.address}:${PORT}`);
    }
  }
  console.log(`  Bots de relleno: ${BOT_FILL} (variable BOT_FILL)\n`);
});

function shutdown() {
  console.log('\nCerrando servidor…');
  for (const r of rooms.values()) r.stop();
  io.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
