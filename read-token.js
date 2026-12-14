// read-token.js: shows what is inside a JWT (done). Reading needs no secret, which is exactly why the
// payload must never hold anything private. Use this instead of pasting a token into a website: whoever
// has a token is signed in as its owner until it ends.
//
//   node read-token.js PASTE-THE-TOKEN

const token = (process.argv[2] || '').trim();
const parts = token.split('.');
if (parts.length !== 3) {
  console.log('Usage: node read-token.js PASTE-THE-TOKEN');
  console.log('A JWT has three parts separated by dots. Copy it from F12, Application, Cookies, "token".');
  process.exit(1);
}

let header;
let payload;
try {
  header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
} catch {
  console.log('That does not look like a JWT: its first two parts should be JSON written in base64url.');
  process.exit(1);
}

console.log('header:   ', header);
console.log('payload:  ', payload);
console.log('signature:', `${parts[2].slice(0, 12)}... (made from the first two parts and JWT_SECRET)`);
if (typeof payload.iat === 'number') console.log('issued:   ', new Date(payload.iat * 1000).toString());
if (typeof payload.exp === 'number') {
  const minutes = Math.round((payload.exp * 1000 - Date.now()) / 60000);
  console.log('ends:     ', new Date(payload.exp * 1000).toString());
  console.log(minutes > 0 ? `It ends in about ${minutes} minutes.` : 'It has already ended.');
}
console.log('Only jwt.verify() with JWT_SECRET can tell whether this token is genuine.');
