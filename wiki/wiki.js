// the search box. type, get suggestions, enter goes to the best match (or the first result)
(function () {
  const input = document.getElementById("searchInput");
  const box = document.getElementById("searchResults");
  if (!input || !box) return;
  let list = null;
  let hits = [];
  let sel = -1;
  const load = () => list || fetch("/wiki/search.json").then((r) => r.json()).then((l) => (list = l));
  const draw = () => {
    box.innerHTML = "";
    hits.forEach(([n, t], i) => {
      const a = document.createElement("a");
      a.href = "/wiki/" + n;
      a.textContent = t.replace(/_/g, " ");
      if (i === sel) a.className = "sel";
      box.appendChild(a);
    });
    box.style.display = hits.length ? "block" : "none";
  };
  input.addEventListener("input", async () => {
    const q = input.value.trim().toLowerCase();
    const l = await load();
    hits = q ? l.filter(([n, t]) => t.toLowerCase().includes(q) || n.toLowerCase().includes(q.replace(/ /g, "_"))).sort((a, b) => a[1].toLowerCase().indexOf(q) - b[1].toLowerCase().indexOf(q)).slice(0, 10) : [];
    sel = -1;
    draw();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { sel = Math.min(hits.length - 1, sel + 1); draw(); e.preventDefault(); }
    if (e.key === "ArrowUp") { sel = Math.max(-1, sel - 1); draw(); e.preventDefault(); }
    if (e.key === "Enter" && hits.length) location.href = "/wiki/" + hits[Math.max(0, sel)][0];
  });
  input.addEventListener("blur", () => setTimeout(() => (box.style.display = "none"), 150));
})();
