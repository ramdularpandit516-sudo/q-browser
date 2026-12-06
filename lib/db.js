const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const defaultDb = () => ({
  users: [],
  apiKeys: [],
  usage: [] // { keyId, date, count }
});

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) fs.writeFileSync(DB_PATH, JSON.stringify(defaultDb(), null, 2));
}

function read() {
  ensure();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const data = JSON.parse(raw);
    return { ...defaultDb(), ...data };
  } catch (e) {
    return defaultDb();
  }
}

let writeLock = Promise.resolve();
function write(data) {
  ensure();
  // serialize writes to avoid corruption
  writeLock = writeLock.then(() => {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
  }).catch(() => {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
  });
  return writeLock;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = { read, write, today, DB_PATH };
