import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { RoomManager } from './rooms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);

// Uploads de foto viajam pelo socket (até 10 MB + folga).
const io = new Server(server, { maxHttpBufferSize: 12 * 1024 * 1024 });
const rooms = new RoomManager(io);

app.disable('x-powered-by');
// Sempre revalida os arquivos do jogo, para ninguém ficar com código velho depois de uma atualização.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  extensions: ['html'],
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

// A foto só existe nesta URL enquanto a fase permitir (token muda a cada fase).
app.get('/foto/:code/:token', (req, res) => rooms.servePhoto(req, res));

// Versão do servidor: muda a cada publicação. A página compara e se recarrega se o servidor mudou.
const VERSION = process.env.RENDER_GIT_COMMIT || Date.now().toString(36);
io.on('connection', (socket) => {
  socket.emit('versao', VERSION);
  rooms.handle(socket);
});

const PORT = Number(process.env.PORT) || Number(process.argv[2]) || 3000;
server.listen(PORT, () => {
  console.log(`Rabisco de Memória rodando em http://localhost:${PORT}`);
  if (!process.env.PEXELS_API_KEY && !process.env.UNSPLASH_ACCESS_KEY) {
    console.log('Sem PEXELS_API_KEY/UNSPLASH_ACCESS_KEY: o modo Aleatório usa loremflickr/picsum.');
  }
});
