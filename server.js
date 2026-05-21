const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

// ─── State ────────────────────────────────────────────────────────────────────

let markets = {};
let marketIdCounter = 1;

// User tracking: socketId → { username, balance, portfolio }
let users = {};

const STARTING_BALANCE = 1000;
const SHARE_COST = 10; // cost per share in cents-equivalent
const PRICE_IMPACT = 2; // how much each trade moves the price

// ─── Helpers ─────────────────────────────────────────────────────────────────

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function createMarket(question, creatorName) {
  const id = `m${marketIdCounter++}`;
  markets[id] = {
    id,
    question,
    creator: creatorName,
    yesPrice: 50,
    noPrice: 50,
    yesShares: 0,
    noShares: 0,
    volume: 0,
    resolved: false,
    resolution: null, // 'YES' | 'NO'
    createdAt: Date.now(),
    trades: [], // last 20 trades
  };
  return markets[id];
}

function executeTrade(market, side, username, socketId) {
  if (market.resolved) return { error: "Market already resolved" };

  const user = users[socketId];
  if (!user) return { error: "User not found" };
  if (user.balance < SHARE_COST) return { error: "Insufficient balance" };

  // Deduct cost
  user.balance -= SHARE_COST;

  // Update shares
  if (side === "YES") {
    market.yesShares += 1;
    market.yesPrice = clamp(market.yesPrice + PRICE_IMPACT, 5, 95);
    market.noPrice = 100 - market.yesPrice;
  } else {
    market.noShares += 1;
    market.noPrice = clamp(market.noPrice + PRICE_IMPACT, 5, 95);
    market.yesPrice = 100 - market.noPrice;
  }

  market.volume += SHARE_COST;

  // Track position for user
  if (!user.portfolio[market.id]) {
    user.portfolio[market.id] = { YES: 0, NO: 0 };
  }
  user.portfolio[market.id][side] += 1;

  // Log trade
  const trade = {
    username,
    side,
    price: side === "YES" ? market.yesPrice : market.noPrice,
    timestamp: Date.now(),
  };
  market.trades.unshift(trade);
  if (market.trades.length > 20) market.trades.pop();

  return { success: true, market, user };
}

function resolveMarket(marketId, resolution, resolverSocket) {
  const market = markets[marketId];
  if (!market) return { error: "Market not found" };
  if (market.resolved) return { error: "Already resolved" };

  market.resolved = true;
  market.resolution = resolution;

  // Pay out winners
  const payouts = [];
  for (const [sid, user] of Object.entries(users)) {
    const pos = user.portfolio[marketId];
    if (!pos) continue;
    const winShares = pos[resolution] || 0;
    if (winShares > 0) {
      const payout = winShares * 100; // each winning share pays $100
      user.balance += payout;
      payouts.push({ username: user.username, payout, winShares });
    }
  }

  return { success: true, market, payouts };
}

function getLeaderboard() {
  return Object.values(users)
    .map((u) => ({ username: u.username, balance: u.balance }))
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 10);
}

// ─── Socket.IO ────────────────────────────────────────────────────────────────

io.on("connection", (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  // ── Join / set username ──────────────────────────────────────────────────
  socket.on("setUsername", (username) => {
    const clean = (username || "").trim().slice(0, 20) || `Trader${Math.floor(Math.random() * 9999)}`;

    // Reuse existing user if reconnecting with same name (basic)
    const existing = Object.values(users).find((u) => u.username === clean);
    if (existing) {
      // Reassign socket
      delete users[socket.id];
      users[socket.id] = existing;
    } else {
      users[socket.id] = {
        username: clean,
        balance: STARTING_BALANCE,
        portfolio: {},
      };
    }

    socket.emit("welcome", {
      username: clean,
      balance: users[socket.id].balance,
      markets: Object.values(markets),
      leaderboard: getLeaderboard(),
    });

    io.emit("leaderboard", getLeaderboard());

    socket.broadcast.emit("activityFeed", {
      type: "join",
      message: `${clean} joined the market`,
      timestamp: Date.now(),
    });
  });

  // ── Create market ────────────────────────────────────────────────────────
  socket.on("createMarket", (data) => {
    const user = users[socket.id];
    if (!user) return;

    const question = (data.question || "").trim().slice(0, 200);
    if (!question) return;

    const market = createMarket(question, user.username);

    io.emit("marketCreated", market);
    io.emit("activityFeed", {
      type: "create",
      message: `${user.username} created: "${question}"`,
      timestamp: Date.now(),
    });
  });

  // ── Buy shares ───────────────────────────────────────────────────────────
  socket.on("buyShares", (data) => {
    const user = users[socket.id];
    if (!user) return;

    const market = markets[data.marketId];
    if (!market) return;

    const side = data.side === "YES" ? "YES" : "NO";
    const result = executeTrade(market, side, user.username, socket.id);

    if (result.error) {
      socket.emit("tradeError", { message: result.error });
      return;
    }

    // Broadcast updated market to everyone
    io.emit("marketUpdated", result.market);

    // Send updated balance to buyer
    socket.emit("balanceUpdate", { balance: result.user.balance });

    // Activity feed
    io.emit("activityFeed", {
      type: "trade",
      message: `${user.username} bought ${side} @ ${side === "YES" ? market.yesPrice : market.noPrice}¢`,
      marketId: market.id,
      timestamp: Date.now(),
    });

    io.emit("leaderboard", getLeaderboard());
  });

  // ── Resolve market ───────────────────────────────────────────────────────
  socket.on("resolveMarket", (data) => {
    const user = users[socket.id];
    if (!user) return;

    const market = markets[data.marketId];
    if (!market) return;
    if (market.creator !== user.username) {
      socket.emit("tradeError", { message: "Only the creator can resolve" });
      return;
    }

    const resolution = data.resolution === "YES" ? "YES" : "NO";
    const result = resolveMarket(data.marketId, resolution, socket.id);

    if (result.error) {
      socket.emit("tradeError", { message: result.error });
      return;
    }

    io.emit("marketResolved", {
      market: result.market,
      payouts: result.payouts,
    });

    io.emit("activityFeed", {
      type: "resolve",
      message: `"${market.question}" resolved ${resolution}! ${result.payouts.length} winner(s)`,
      timestamp: Date.now(),
    });

    // Send updated balances
    for (const [sid] of Object.entries(users)) {
      io.to(sid).emit("balanceUpdate", { balance: users[sid].balance });
    }

    io.emit("leaderboard", getLeaderboard());
  });

  // ── Chat ─────────────────────────────────────────────────────────────────
  socket.on("chatMessage", (data) => {
    const user = users[socket.id];
    if (!user) return;
    const text = (data.text || "").trim().slice(0, 300);
    if (!text) return;

    io.emit("chatMessage", {
      username: user.username,
      text,
      timestamp: Date.now(),
    });
  });

  // ── Disconnect ───────────────────────────────────────────────────────────
  socket.on("disconnect", () => {
    const user = users[socket.id];
    if (user) {
      socket.broadcast.emit("activityFeed", {
        type: "leave",
        message: `${user.username} left`,
        timestamp: Date.now(),
      });
    }
    delete users[socket.id];
    io.emit("leaderboard", getLeaderboard());
    console.log(`[-] Disconnected: ${socket.id}`);
  });
});

// ─── Seed some fun starter markets ───────────────────────────────────────────
createMarket("Will it rain in London this weekend?", "MockMarkets");
createMarket("Will GPT-5 be released before the end of this year?", "MockMarkets");
createMarket("Will the next person to join buy YES on their first trade?", "MockMarkets");

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🎯 MockMarkets running → http://localhost:${PORT}`);
});
