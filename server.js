// Servidor para Render: sirve el juego y reenvía posiciones entre jugadores
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const head = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0}[hidden]{display:none!important}</style>';

// Busca el juego en esta carpeta o en la de arriba, con cualquiera de estos nombres
function findGame() {
  for (const dir of [__dirname, path.join(__dirname, '..')]) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => /\.html?$/i.test(n)); } catch {}
    // da igual mayúsculas o minúsculas; prefiere nombres que contengan "drone" o "index"
    names.sort((a, b) => /drone|index/i.test(b) - /drone|index/i.test(a));
    if (names.length) return path.join(dir, names[0]);
  }
  return null;
}

const server = http.createServer((req, res) => {
  const file = findGame();
  if (!file) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Falta el archivo del juego. Sube drone-tycoon.html (o index.html) junto a server.js. Archivos aqui: ' + fs.readdirSync(__dirname).join(', '));
  }
  let html = fs.readFileSync(file, 'utf8');
  if (!/^\s*<!doctype/i.test(html)) html = head + html; // index.html ya trae su cabecera
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

const wss = new WebSocketServer({ server, maxPayload: 1024 });
const MAX_PLAYERS = 5, SLOTS = 5; // cada jugador toma la base de un bot (hay 5 bots)
let nextId = 1;
const players = new Map(); // ws -> { id, slot }
const send = (from, data) => {
  const text = JSON.stringify(data);
  for (const c of wss.clients) if (c !== from && c.readyState === 1) c.send(text);
};
const nums = a => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite);
const pair = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && a[1] > 0;
function randomFreeSlot() {
  const used = new Set([...players.values()].map(p => p.slot));
  const free = [...Array(SLOTS).keys()].filter(i => !used.has(i));
  return free.length ? free[Math.floor(Math.random() * free.length)] : -1;
}

wss.on('connection', ws => {
  const slot = randomFreeSlot();
  if (players.size >= MAX_PLAYERS || slot < 0) return ws.close(); // servidor lleno
  const me = { id: nextId++, slot };
  players.set(ws, me);
  ws.send(JSON.stringify({ you: { id: me.id, slot } }));
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    // golpe a la base de otro jugador: solo le llega a su dueño
    if (m.hit && Number.isFinite(m.hit.to) && Number.isFinite(m.hit.d)) {
      const target = [...players].find(([, p]) => p.id === m.hit.to);
      if (target && target[0].readyState === 1)
        target[0].send(JSON.stringify({ hitBy: { n: String(m.n || 'Jugador').slice(0, 16), d: Math.max(0, Math.min(1500, m.hit.d)) } }));
      return;
    }
    if (!nums(m.p)) return;
    send(ws, { id: me.id, s: me.slot, n: String(m.n).slice(0, 16), p: m.p, h: pair(m.h) ? m.h : null, d: nums(m.d) ? m.d : null });
  });
  ws.on('close', () => { players.delete(ws); send(ws, { left: me.id }); });
  ws.on('error', () => {});
});

server.listen(process.env.PORT || 3000, () => console.log('Servidor listo'));
