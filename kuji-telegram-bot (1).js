// Kuji Seat claim -> Telegram bot.
// Kuji Seat contract theke keu BNB claim korlei Telegram group/channel e
// screenshot-er moto message post kore:
//   "0xa325Fb · BNB | ✏️ Received: 0.001379310344827586 BNB (~$0.5904) From: 0x5a..9d85 Tx hash: ..."
//
// SETUP (5 minute):
// 1. Telegram e @BotFather ke /newbot diye bot banao -> token pabe.
// 2. Bot ke tomar group/channel e add koro.
// 3. Chat ID ber koro: group e ekta message dao, tarpor browser e kholo
//    https://api.telegram.org/bot<TOKEN>/getUpdates
//    okhane chat.id pabe. (Channel hole @username o chat_id hisebe chole.)
// 4. Token ar chat ID bosao — niche CONFIG e, ba env var hisebe:
//    TELEGRAM_BOT_TOKEN=xxx TELEGRAM_CHAT_ID=yyy node kuji-telegram-bot.js
// 5. 24/7 cholte hole eta amon kothao chalate hobe jeta sobsomoy ON thake:
//    nijer PC (bondho hole bot o bondho), ba VPS / Railway / Render free tier.
//    MOBILE theke sobcheye sohoj: Replit (free) + UptimeRobot (free) —
//    Replit e Node.js Repl banao, ei file ta paste koro, Secrets e
//    TELEGRAM_BOT_TOKEN ar TELEGRAM_CHAT_ID bosao, Run chap dao.
//    Tarpor UptimeRobot e free monitor khule Repl-er URL ta dao (5 min),
//    tahole Replit ghumabe na, bot 24/7 cholbe. Niche ekta chhoto HTTP
//    server ache (PORT env, default 3000) — UptimeRobot oitai ping korbe.
//
// TEST (Telegram e na pathiye): node kuji-telegram-bot.js --test
//   goto 500 block scan kore kono claim thakle console e dekhabe.
//   Nirdishto range: node kuji-telegram-bot.js --test 137499900 137499902
//
// NOTE: bot token password-er moto — kauke dibe na, chat-e pathabe na.

const SEAT = '0x5aD65ec2e74684317f31550ec0178262AA939D85';
const CLAIM_TOPIC = '0x1869cd8d657c37384f585ccf16d7d1baddfcb0552617440f4fefe638726094c4';
const RPCS = [
  'https://1rpc.io/bnb', // free, eth_getLogs ekhane chole
  'https://bsc-rpc.publicnode.com',
  'https://bsc-dataseed1.binance.org',
  'https://bsc-dataseed.binance.org',
];
// NOTE: public BSC RPC gulo eth_getLogs e rate-limit mare (-32005). 1RPC kaj na
// korle Ankr / dRPC / Alchemy theke FREE api key niye URL ta ekhane bosao,
// jemon: 'https://rpc.ankr.com/bsc/<TOMAR_API_KEY>'
const POLL_MS = 15000;

// ---- CONFIG ----
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'PASTE_TOKEN_HERE';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || 'PASTE_CHAT_ID_HERE';
// Optional: wallet address (lowercase) -> display name, jemon "suikat" / "Wallet 1"
const NAMES = {
  // '0xf5eb3c3850945c93dd31af3be23a7965960549f7': 'Amar Wallet',
};

async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(15000),
        });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
        return j.result;
      } catch (e) {
        lastErr = e;
        await new Promise(r => setTimeout(r, 800));
      }
    }
  }
  throw lastErr;
}

async function getLogs(fromBlock, toBlock) {
  return rpc('eth_getLogs', [{
    fromBlock: '0x' + fromBlock.toString(16),
    toBlock: '0x' + toBlock.toString(16),
    address: SEAT,
    topics: [CLAIM_TOPIC],
  }]);
}

// Claim event theke: topics[2] = claimer address, data-r shesher word = amount (wei)
function decode(log) {
  const claimer = '0x' + log.topics[2].slice(-40);
  const amountWei = BigInt('0x' + log.data.slice(-64));
  return { claimer, amountWei, txHash: log.transactionHash, block: parseInt(log.blockNumber, 16) };
}

function weiToBnb(w) {
  const s = w.toString().padStart(19, '0');
  return (s.slice(0, -18) + '.' + s.slice(-18)).replace(/\.?0+$/, '') || '0';
}

let priceCache = { usd: 0, at: 0 };
async function bnbPrice() {
  if (Date.now() - priceCache.at < 60000 && priceCache.usd) return priceCache.usd;
  try {
    const r = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT', { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    priceCache = { usd: parseFloat(j.price), at: Date.now() };
  } catch (e) {
    try {
      const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd', { signal: AbortSignal.timeout(10000) });
      const j = await r.json();
      priceCache = { usd: j.binancecoin.usd, at: Date.now() };
    } catch (e2) { /* price na pele USD charai pathabe */ }
  }
  return priceCache.usd;
}

const shortAddr = a => a.slice(0, 8); // "0xa325Fb" style
const shortContract = '0x5a..9d85';

async function sendTelegram(text) {
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error('Telegram: ' + JSON.stringify(j));
}

async function handleClaim(log) {
  const c = decode(log);
  const bnb = weiToBnb(c.amountWei);
  const price = await bnbPrice();
  const usd = price ? ` (~$${(parseFloat(bnb) * price).toFixed(4)})` : '';
  const name = NAMES[c.claimer.toLowerCase()] || shortAddr(c.claimer);
  const text =
    `${name} · BNB | ✏️\n` +
    `Received: ${bnb} BNB${usd} From: ${shortContract}\n` +
    `<a href="https://bscscan.com/tx/${c.txHash}">Tx hash</a>`;
  console.log(new Date().toISOString(), 'claim:', text.replace(/\n/g, ' | '));
  await sendTelegram(text);
}

(async () => {
  const args = process.argv.slice(2);
  if (args[0] === '--test') {
    const latest = parseInt(await rpc('eth_blockNumber', []), 16);
    const from = args[1] ? parseInt(args[1], 10) : latest - 500;
    const to = args[2] ? parseInt(args[2], 10) : latest;
    console.log(`scanning blocks ${from}..${to} (latest ${latest})...`);
    const logs = await getLogs(from, to);
    console.log(`found ${logs.length} claim(s)`);
    for (const log of logs) {
      const c = decode(log);
      const price = await bnbPrice();
      console.log(`- ${c.claimer} received ${weiToBnb(c.amountWei)} BNB` +
        (price ? ` (~$${(parseFloat(weiToBnb(c.amountWei)) * price).toFixed(4)})` : '') +
        ` tx ${c.txHash} block ${c.block}`);
    }
    return;
  }

  if (!BOT_TOKEN || BOT_TOKEN === 'PASTE_TOKEN_HERE' || !CHAT_ID || CHAT_ID === 'PASTE_CHAT_ID_HERE') {
    console.error('ERROR: TELEGRAM_BOT_TOKEN ar TELEGRAM_CHAT_ID set koro (env var ba file-er CONFIG e).');
    process.exit(1);
  }
  // Chhoto keep-alive HTTP server — Replit/Render er moto free host e
  // UptimeRobot ping korle repl ghumabe na. --test mode e chalu hoy na.
  try {
    const http = require('http');
    const port = parseInt(process.env.PORT || '3000', 10);
    http.createServer((req, res) => { res.writeHead(200); res.end('ok'); })
      .listen(port, () => console.log(`keep-alive server on port ${port}`));
  } catch (e) { console.error('http server failed:', e.message); }
  let lastBlock = parseInt(await rpc('eth_blockNumber', []), 16);
  console.log(`watching Kuji claims from block ${lastBlock}...`);
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const latest = parseInt(await rpc('eth_blockNumber', []), 16);
      if (latest > lastBlock) {
        const logs = await getLogs(lastBlock + 1, latest);
        for (const log of logs) {
          try { await handleClaim(log); } catch (e) { console.error('send failed:', e.message); }
        }
        lastBlock = latest;
      }
    } catch (e) { console.error('poll failed:', e.message); }
    busy = false;
  }, POLL_MS);
})();
