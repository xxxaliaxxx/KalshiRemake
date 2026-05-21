/* ─── MockMarkets Client ─────────────────────────────────────────────────── */

const socket = io();

// ─── State ────────────────────────────────────────────────────────────────────
let myUsername = "";
let myBalance = 1000;
let markets = {};
let activeMarketId = null;

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const loginOverlay     = document.getElementById("loginOverlay");
const usernameInput    = document.getElementById("usernameInput");
const joinBtn          = document.getElementById("joinBtn");
const appEl            = document.getElementById("app");

const displayUsername  = document.getElementById("displayUsername");
const displayBalance   = document.getElementById("displayBalance");
const marketList       = document.getElementById("marketList");
const marketCount      = document.getElementById("marketCount");

const noMarketSelected = document.getElementById("noMarketSelected");
const marketDetail     = document.getElementById("marketDetail");
const detailQuestion   = document.getElementById("detailQuestion");
const detailCreator    = document.getElementById("detailCreator");
const detailVolume     = document.getElementById("detailVolume");
const detailResolved   = document.getElementById("detailResolved");
const yesPrice         = document.getElementById("yesPrice");
const noPrice          = document.getElementById("noPrice");
const yesShares        = document.getElementById("yesShares");
const noShares         = document.getElementById("noShares");
const probBarYes       = document.getElementById("probBarYes");
const tradeActions     = document.getElementById("tradeActions");
const buyYesBtn        = document.getElementById("buyYesBtn");
const buyNoBtn         = document.getElementById("buyNoBtn");
const resolveSection   = document.getElementById("resolveSection");
const resolveYesBtn    = document.getElementById("resolveYesBtn");
const resolveNoBtn     = document.getElementById("resolveNoBtn");
const tradesList       = document.getElementById("tradesList");

const openCreateModal  = document.getElementById("openCreateModal");
const createModal      = document.getElementById("createModal");
const cancelCreate     = document.getElementById("cancelCreate");
const submitCreate     = document.getElementById("submitCreate");
const marketQuestion   = document.getElementById("marketQuestion");

const leaderboardEl    = document.getElementById("leaderboard");
const activityFeedEl   = document.getElementById("activityFeed");
const chatMessages     = document.getElementById("chatMessages");
const chatInput        = document.getElementById("chatInput");
const chatSendBtn      = document.getElementById("chatSendBtn");
const toastEl          = document.getElementById("toast");

// ─── Login ────────────────────────────────────────────────────────────────────
function tryJoin() {
  const name = usernameInput.value.trim();
  if (!name) { usernameInput.focus(); return; }
  socket.emit("setUsername", name);
}

joinBtn.addEventListener("click", tryJoin);
usernameInput.addEventListener("keydown", e => { if (e.key === "Enter") tryJoin(); });

// ─── Socket Events ────────────────────────────────────────────────────────────

socket.on("welcome", data => {
  myUsername = data.username;
  myBalance  = data.balance;

  loginOverlay.classList.add("hidden");
  appEl.classList.remove("hidden");

  displayUsername.textContent = myUsername;
  updateBalanceDisplay(myBalance);

  // Seed markets
  markets = {};
  data.markets.forEach(m => { markets[m.id] = m; });
  renderMarketList();

  if (data.leaderboard) renderLeaderboard(data.leaderboard);
});

socket.on("marketCreated", market => {
  markets[market.id] = market;
  renderMarketList();
  showToast(`New market: "${truncate(market.question, 40)}"`, "success");
});

socket.on("marketUpdated", market => {
  markets[market.id] = market;
  renderMarketItem(market.id);
  if (activeMarketId === market.id) renderDetail(market);
});

socket.on("marketResolved", ({ market, payouts }) => {
  markets[market.id] = market;
  renderMarketItem(market.id);
  if (activeMarketId === market.id) renderDetail(market);

  const winners = payouts.map(p => `${p.username} +$${p.payout}`).join(", ");
  const msg = winners
    ? `"${truncate(market.question, 30)}" → ${market.resolution}. Winners: ${winners}`
    : `"${truncate(market.question, 30)}" resolved ${market.resolution}. No winners.`;
  showToast(msg, "success");
});

socket.on("balanceUpdate", ({ balance }) => {
  myBalance = balance;
  updateBalanceDisplay(balance);
});

socket.on("tradeError", ({ message }) => {
  showToast(message, "error");
});

socket.on("leaderboard", renderLeaderboard);

socket.on("activityFeed", item => {
  const div = document.createElement("div");
  div.className = `feed-item feed-${item.type}`;
  div.textContent = item.message;
  activityFeedEl.prepend(div);
  // Keep max 30
  while (activityFeedEl.children.length > 30) activityFeedEl.lastChild.remove();
});

socket.on("chatMessage", ({ username, text, timestamp }) => {
  const div = document.createElement("div");
  div.className = "chat-msg";
  div.innerHTML = `<span class="chat-name ${username === myUsername ? "me-name" : ""}">${esc(username)}</span> <span class="chat-text">${esc(text)}</span>`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  while (chatMessages.children.length > 100) chatMessages.firstChild.remove();
});

// ─── Market List ──────────────────────────────────────────────────────────────
function renderMarketList() {
  const all = Object.values(markets).sort((a, b) => b.createdAt - a.createdAt);
  marketCount.textContent = all.length;

  if (!all.length) {
    marketList.innerHTML = '<div class="empty-state">No markets yet. Create one!</div>';
    return;
  }

  marketList.innerHTML = "";
  all.forEach(m => {
    const el = buildMarketItem(m);
    marketList.appendChild(el);
  });
}

function buildMarketItem(m) {
  const el = document.createElement("div");
  el.className = `market-item ${m.resolved ? "resolved-item" : ""} ${m.id === activeMarketId ? "active" : ""}`;
  el.dataset.id = m.id;

  const priceHTML = m.resolved
    ? `<span class="resolved-badge">✓ ${m.resolution}</span>`
    : `<span class="price-pill yes-pill">YES ${m.yesPrice}¢</span>
       <span class="price-pill no-pill">NO ${m.noPrice}¢</span>
       <span class="price-pill vol-pill">vol $${m.volume}</span>`;

  el.innerHTML = `
    <div class="market-q">${esc(m.question)}</div>
    <div class="market-prices">${priceHTML}</div>
  `;

  el.addEventListener("click", () => selectMarket(m.id));
  return el;
}

function renderMarketItem(id) {
  const m = markets[id];
  if (!m) return;

  const existing = marketList.querySelector(`[data-id="${id}"]`);
  const newEl = buildMarketItem(m);
  if (existing) existing.replaceWith(newEl);
  else { marketList.prepend(newEl); marketCount.textContent = Object.keys(markets).length; }
}

// ─── Detail ───────────────────────────────────────────────────────────────────
function selectMarket(id) {
  activeMarketId = id;

  // Update active class
  marketList.querySelectorAll(".market-item").forEach(el => {
    el.classList.toggle("active", el.dataset.id === id);
  });

  noMarketSelected.classList.add("hidden");
  marketDetail.classList.remove("hidden");

  renderDetail(markets[id]);
}

function renderDetail(m) {
  if (!m) return;

  detailQuestion.textContent = m.question;
  detailCreator.textContent = `by ${m.creator}`;
  detailVolume.textContent = `vol $${m.volume}`;

  if (m.resolved) {
    detailResolved.classList.remove("hidden");
    detailResolved.textContent = `RESOLVED: ${m.resolution}`;
  } else {
    detailResolved.classList.add("hidden");
  }

  yesPrice.textContent = `${m.yesPrice}¢`;
  noPrice.textContent  = `${m.noPrice}¢`;
  yesShares.textContent = `${m.yesShares} shares`;
  noShares.textContent  = `${m.noShares} shares`;
  probBarYes.style.width = `${m.yesPrice}%`;

  // Trade buttons
  const canTrade = !m.resolved;
  tradeActions.style.opacity = canTrade ? "1" : "0.4";
  buyYesBtn.disabled = !canTrade;
  buyNoBtn.disabled  = !canTrade;

  // Resolve section (creator only, unresolved only)
  if (!m.resolved && m.creator === myUsername) {
    resolveSection.classList.remove("hidden");
  } else {
    resolveSection.classList.add("hidden");
  }

  // Trades list
  if (!m.trades || !m.trades.length) {
    tradesList.innerHTML = '<div class="empty-state">No trades yet</div>';
  } else {
    tradesList.innerHTML = m.trades.map(t => `
      <div class="trade-row ${t.side.toLowerCase()}-trade">
        <span class="trade-side-${t.side.toLowerCase()}">${t.side}</span>
        <span class="trade-user">${esc(t.username)}</span>
        <span class="trade-price">@ ${t.price}¢</span>
      </div>
    `).join("");
  }
}

// ─── Trading ──────────────────────────────────────────────────────────────────
buyYesBtn.addEventListener("click", () => {
  if (!activeMarketId) return;
  socket.emit("buyShares", { marketId: activeMarketId, side: "YES" });
});

buyNoBtn.addEventListener("click", () => {
  if (!activeMarketId) return;
  socket.emit("buyShares", { marketId: activeMarketId, side: "NO" });
});

// ─── Resolve ──────────────────────────────────────────────────────────────────
resolveYesBtn.addEventListener("click", () => {
  if (!activeMarketId) return;
  if (!confirm("Resolve this market as YES?")) return;
  socket.emit("resolveMarket", { marketId: activeMarketId, resolution: "YES" });
});

resolveNoBtn.addEventListener("click", () => {
  if (!activeMarketId) return;
  if (!confirm("Resolve this market as NO?")) return;
  socket.emit("resolveMarket", { marketId: activeMarketId, resolution: "NO" });
});

// ─── Create Market ────────────────────────────────────────────────────────────
openCreateModal.addEventListener("click", () => {
  createModal.classList.remove("hidden");
  marketQuestion.focus();
});

cancelCreate.addEventListener("click", () => {
  createModal.classList.add("hidden");
  marketQuestion.value = "";
});

createModal.addEventListener("click", e => {
  if (e.target === createModal) {
    createModal.classList.add("hidden");
    marketQuestion.value = "";
  }
});

submitCreate.addEventListener("click", () => {
  const q = marketQuestion.value.trim();
  if (!q) { showToast("Enter a question first", "error"); return; }
  socket.emit("createMarket", { question: q });
  createModal.classList.add("hidden");
  marketQuestion.value = "";
});

marketQuestion.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitCreate.click();
  }
});

// ─── Chat ─────────────────────────────────────────────────────────────────────
function sendChat() {
  const text = chatInput.value.trim();
  if (!text) return;
  socket.emit("chatMessage", { text });
  chatInput.value = "";
}

chatSendBtn.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", e => { if (e.key === "Enter") sendChat(); });

// ─── Leaderboard ──────────────────────────────────────────────────────────────
function renderLeaderboard(lb) {
  const medals = ["🥇", "🥈", "🥉"];
  leaderboardEl.innerHTML = lb.map((entry, i) => `
    <div class="lb-row ${entry.username === myUsername ? "me" : ""}">
      <span class="lb-rank ${i === 0 ? "top1" : ""}">${medals[i] || `${i + 1}.`}</span>
      <span class="lb-name">${esc(entry.username)}</span>
      <span class="lb-bal">$${entry.balance}</span>
    </div>
  `).join("");
}

// ─── Balance display ──────────────────────────────────────────────────────────
function updateBalanceDisplay(bal) {
  displayBalance.textContent = `$${bal}`;
  displayBalance.style.color = bal >= 1000 ? "var(--yes)" : bal >= 500 ? "var(--gold)" : "var(--no)";
}

// ─── Toast ────────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg, type = "") {
  toastEl.textContent = msg;
  toastEl.className = `toast ${type ? `toast-${type}` : ""}`;
  toastEl.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 3500);
}

// ─── Utils ────────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function truncate(str, n) {
  return str.length > n ? str.slice(0, n) + "…" : str;
}
