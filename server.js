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

// reloj y clima comunes: lo decide el servidor y todos lo ven igual
const WEATHER = ['clear', 'rain', 'fog', 'wind', 'storm'], T0 = Date.now(), DAY_SECONDS = 360;
const world = { w: process.env.W0 || 'clear', until: Date.now() + 40000, wd: Math.random() * Math.PI * 2 };
const worldMsg = () => ({ world: { h: (10 + (Date.now() - T0) / 1000 * 24 / DAY_SECONDS) % 24, w: world.w, wt: Math.max(1, (world.until - Date.now()) / 1000), wd: world.wd } });
setInterval(() => {
  if (Date.now() >= world.until) {
    const list = WEATHER.filter(k => k !== world.w);
    world.w = list[Math.floor(Math.random() * list.length)];
    world.until = Date.now() + (45 + Math.random() * 40) * 1000;
    world.wd = Math.random() * Math.PI * 2;
  }
  send(null, worldMsg());
}, 15000);
// rayos: en tormenta el servidor decide dónde caen y todos los ven a la vez
let nextBolt = 0;
setInterval(() => {
  if (world.w !== 'storm' || Date.now() < nextBolt || wss.clients.size === 0) return;
  nextBolt = Date.now() + 4000 + Math.random() * 9000;
  send(null, { bolt: { x: Math.round(Math.random() * 300 - 150), z: Math.round(Math.random() * 300 - 190), s: Math.floor(Math.random() * 4e9) } });
}, 500);

wss.on('connection', ws => {
  const slot = randomFreeSlot();
  if (players.size >= MAX_PLAYERS || slot < 0) return ws.close(); // servidor lleno
  const me = { id: nextId++, slot };
  players.set(ws, me);
  ws.send(JSON.stringify({ you: { id: me.id, slot } }));
  ws.send(JSON.stringify(worldMsg()));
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
    // explosión de un dron: se la enseña a todos los demás (en coordenadas comunes)
    if (Array.isArray(m.x) && m.x.length === 4 && m.x.every(Number.isFinite)) {
      return send(ws, { id: me.id, s: me.slot, x: [m.x[0], m.x[1], m.x[2], Math.max(.5, Math.min(2.6, m.x[3]))] });
    }
    // base arrasada
    if (m.dead) return send(ws, { id: me.id, dead: 1 });
    // inhibidor sobre el dron de otro jugador: solo le llega a su dueño
    if (m.jam && Number.isFinite(m.jam.to)) {
      const target = [...players].find(([, p]) => p.id === m.jam.to);
      if (target && target[0].readyState === 1) target[0].send(JSON.stringify({ jamBy: { n: String(m.n || 'Jugador').slice(0, 16) } }));
      return;
    }
    if (!nums(m.p)) return;
    send(ws, { id: me.id, s: me.slot, n: String(m.n).slice(0, 16), p: m.p, h: pair(m.h) ? m.h : null, d: nums(m.d) ? m.d : null });
  });
  ws.on('close', () => { players.delete(ws); send(ws, { left: me.id }); });
  ws.on('error', () => {});
});

server.listen(process.env.PORT || 3000, () => console.log('Servidor listo'));
