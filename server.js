const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};

function generateRoomCode() {
  let code;
  do {
    code = Math.floor(1000 + Math.random() * 9000).toString();
  } while (rooms[code]);
  return code;
}

io.on('connection', (socket) => {
  socket.on('createRoom', (nickname) => {
    const code = generateRoomCode();
    rooms[code] = {
      code,
      round: 1,
      status: 'waiting', // waiting, playing, break, finished
      timer: 60, // 60 detik per ronde
      ropePos: 0, // -100 (Biru Menang) sampai +100 (Merah Menang)
      interval: null,
      players: {
        blue: { id: socket.id, name: nickname.slice(0, 20) || 'Biru', ready: false, clicks: 0, wins: 0 },
        red: null
      }
    };
    socket.join(code);
    socket.emit('roomJoined', { code, team: 'blue', room: sanitizeRoom(rooms[code]) });
  });

  socket.on('joinRoom', ({ code, nickname }) => {
    const room = rooms[code];
    if (!room) return socket.emit('errorMsg', 'Kode room tidak ditemukan!');
    if (room.players.red) return socket.emit('errorMsg', 'Room sudah penuh!');
    if (room.status !== 'waiting') return socket.emit('errorMsg', 'Pertandingan sudah berjalan!');

    room.players.red = {
      id: socket.id,
      name: nickname.slice(0, 20) || 'Merah',
      ready: false,
      clicks: 0,
      wins: 0
    };
    socket.join(code);
    socket.emit('roomJoined', { code, team: 'red', room: sanitizeRoom(room) });
    io.to(code).emit('updateState', sanitizeRoom(room));
  });

  socket.on('playerReady', ({ code, team }) => {
    const room = rooms[code];
    if (!room || !room.players[team]) return;
    room.players[team].ready = true;

    if (room.players.blue && room.players.red && room.players.blue.ready && room.players.red.ready) {
      startRound(code);
    } else {
      io.to(code).emit('updateState', sanitizeRoom(room));
    }
  });

  socket.on('pull', ({ code, team }) => {
    const room = rooms[code];
    if (!room || room.status !== 'playing') return;
    const player = room.players[team];
    if (!player || player.id !== socket.id) return;

    player.clicks += 1;
    // Setiap klik menarik tali sebesar 4 poin
    if (team === 'blue') {
      room.ropePos -= 4;
    } else if (team === 'red') {
      room.ropePos += 4;
    }

    // Cek apakah tali sudah melewati batas menang (-100 atau +100)
    if (room.ropePos <= -100) {
      room.ropePos = -100;
      endRound(code, 'blue');
    } else if (room.ropePos >= 100) {
      room.ropePos = 100;
      endRound(code, 'red');
    } else {
      io.to(code).emit('pullUpdate', {
        ropePos: room.ropePos,
        team,
        blueClicks: room.players.blue.clicks,
        redClicks: room.players.red.clicks
      });
    }
  });

  socket.on('disconnect', () => {
    for (const code in rooms) {
      const room = rooms[code];
      if (room.players.blue?.id === socket.id || room.players.red?.id === socket.id) {
        clearInterval(room.interval);
        io.to(code).emit('opponentLeft');
        delete rooms[code];
      }
    }
  });
});

function startRound(code) {
  const room = rooms[code];
  if (!room) return;
  room.status = 'playing';
  room.timer = 60;
  room.ropePos = 0;

  ['blue', 'red'].forEach((t) => {
    room.players[t].clicks = 0;
  });

  io.to(code).emit('updateState', sanitizeRoom(room));

  clearInterval(room.interval);
  room.interval = setInterval(() => {
    room.timer -= 1;
    if (room.timer <= 0) {
      // Tie-breaker waktu habis: pemenang dilihat dari posisi tali saat ini
      const roundWinner = room.ropePos <= 0 ? 'blue' : 'red';
      endRound(code, roundWinner);
    } else {
      io.to(code).emit('timerTick', room.timer);
    }
  }, 1000);
}

function endRound(code, roundWinner) {
  const room = rooms[code];
  if (!room || room.status !== 'playing') return;
  clearInterval(room.interval);

  room.players[roundWinner].wins += 1;

  // Cek pemenang BO3 (2 kemenangan ronde)
  if (room.players[roundWinner].wins >= 2) {
    room.status = 'finished';
    io.to(code).emit('matchEnded', { winner: roundWinner, room: sanitizeRoom(room) });
  } else {
    room.status = 'break';
    io.to(code).emit('roundBreak', { winner: roundWinner, room: sanitizeRoom(room) });
    setTimeout(() => {
      if (rooms[code]) {
        room.round += 1;
        startRound(code);
      }
    }, 3500);
  }
}

function sanitizeRoom(room) {
  return {
    code: room.code,
    round: room.round,
    status: room.status,
    timer: room.timer,
    ropePos: room.ropePos,
    players: {
      blue: room.players.blue ? { ...room.players.blue } : null,
      red: room.players.red ? { ...room.players.red } : null
    }
  };
}

const PORT = 3000;
server.listen(PORT, () => console.log(`Server Tarik Tambang berjalan di port ${PORT}`));
