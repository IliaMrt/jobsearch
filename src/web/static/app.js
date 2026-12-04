const boardEl = document.getElementById("board");
const detailEl = document.getElementById("detail");
const refreshBtn = document.getElementById("refresh");

async function loadBoard() {
  const r = await fetch("/api/board");
  const data = await r.json();
  boardEl.innerHTML = "";
  for (const col of data.columns ?? []) {
    const colEl = document.createElement("section");
    colEl.className = "column";
    colEl.innerHTML = `<h2>${col.label} <span>${col.cards.length}</span></h2>`;
    const list = document.createElement("div");
    list.className = "cards";
    for (const card of col.cards) {
      const art = document.createElement("article");
      art.className = "card";
      art.innerHTML = `
        <strong>${escape(card.title)}</strong>
        <small>${escape(card.company)}</small>
        <div class="meta">${escape(card.ai_verdict ?? "")} ${card.ai_score ?? ""}</div>
        <span class="job-link-wrap"><a href="${card.url}" target="_blank" rel="noopener">Open</a></span>
        <div class="move-buttons"></div>`;
      const moves = art.querySelector(".move-buttons");
      for (const target of ["new", "applied", "maybe", "skipped"]) {
        if (target === col.id) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = target;
        btn.onclick = () => move(card.id, target);
        moves.appendChild(btn);
      }
      art.onclick = (e) => {
        if (e.target.closest("a,button")) return;
        showDetail(card.id);
      };
      list.appendChild(art);
    }
    colEl.appendChild(list);
    boardEl.appendChild(colEl);
  }
}

async function move(jobId, status) {
  await fetch(`/api/job/${jobId}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  await loadBoard();
}

async function showDetail(jobId) {
  const r = await fetch(`/api/job/${jobId}`);
  const j = await r.json();
  detailEl.classList.remove("hidden");
  detailEl.innerHTML = `
    <h3>${escape(j.title)} @ ${escape(j.company)}</h3>
    <p><a href="${j.url}" target="_blank" rel="noopener">${j.url}</a></p>
    <pre>${escape(String(j.description ?? "").slice(0, 4000))}</pre>
    <button type="button" id="close-detail">Close</button>`;
  document.getElementById("close-detail").onclick = () => {
    detailEl.classList.add("hidden");
  };
}

function escape(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

refreshBtn.addEventListener("click", loadBoard);
loadBoard().catch(console.error);