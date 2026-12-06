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
let nextId = 1;
const send = (from, data) => {
  const text = JSON.stringify(data);
  for (const c of wss.clients) if (c !== from && c.readyState === 1) c.send(text);
};
const nums = a => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite);

wss.on('connection', ws => {
  if (wss.clients.size > 6) return ws.close(); // máximo 6 jugadores
  const id = nextId++;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || !nums(m.p)) return;
    send(ws, { id, n: String(m.n).slice(0, 16), p: m.p, d: nums(m.d) ? m.d : null });
  });
  ws.on('close', () => send(ws, { left: id }));
  ws.on('error', () => {});
});

server.listen(process.env.PORT || 3000, () => console.log('Servidor listo'));
