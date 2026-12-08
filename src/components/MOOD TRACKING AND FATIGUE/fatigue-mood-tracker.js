const DEFAULT_MOODS = [
  { id: "energized", label: "Energized", emoji: "⚡" },
  { id: "calm", label: "Calm", emoji: "🌿" },
  { id: "content", label: "Content", emoji: "☀️" },
  { id: "tense", label: "Tense", emoji: "😬" },
  { id: "low", label: "Low", emoji: "🌧️" },
  { id: "overwhelmed", label: "Overwhelmed", emoji: "🌀" },
];

const DEFAULT_TAGS = [
  "Good Sleep",
  "Poor Sleep",
  "Hydrated",
  "Caffeine",
  "High Stress",
  "Active Day",
];

function getFatigueMeta(score, root) {
  const styles = getComputedStyle(root);
  const success = styles.getPropertyValue("--fm-success").trim() || "#16a34a";
  const warning = styles.getPropertyValue("--fm-warning").trim() || "#eab308";
  const danger = styles.getPropertyValue("--fm-danger").trim() || "#dc2626";
  const primary = styles.getPropertyValue("--fm-primary").trim() || "#2563eb";

  if (score <= 2) return { label: "Fresh", color: success };
  if (score <= 4) return { label: "Light", color: primary };
  if (score <= 6) return { label: "Moderate", color: warning };
  if (score <= 8) return { label: "Heavy", color: danger };
  return { label: "Exhausted", color: danger };
}

export class FatigueMoodTracker {
  constructor(container, config = {}) {
    if (!container) throw new Error("FatigueMoodTracker requires a mount element.");

    this.root = container;
    this.moods = config.moods || DEFAULT_MOODS;
    this.tags = config.tags || DEFAULT_TAGS;
    this.storageKey = config.storageKey || "mamacure_fatigue_mood_v1";
    this.onSave = typeof config.onSave === "function" ? config.onSave : null;

    this.state = {
      mood: this.moods[1]?.id || this.moods[0].id,
      selectedTags: new Set(),
      physical: 4,
      mental: 5,
      note: "",
      logs: this.readLogs(),
    };

    this.buildMoods();
    this.buildTags();
    this.bindEvents();
    this.render();
  }

  readLogs() {
    try {
      const data = JSON.parse(localStorage.getItem(this.storageKey) || "[]");
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  writeLogs() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.state.logs));
    } catch {
      // Ignore storage quota errors in restricted webviews
    }
  }

  buildMoods() {
    const grid = this.root.querySelector("[data-fm-mood-grid]");
    grid.innerHTML = "";

    this.moods.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fm-mood-btn";
      btn.setAttribute("role", "radio");
      btn.dataset.mood = m.id;
      btn.innerHTML = `<span class="fm-mood-emoji">${m.emoji}</span><span class="fm-mood-name">${m.label}</span>`;
      btn.addEventListener("click", () => {
        this.state.mood = m.id;
        this.render();
      });
      grid.appendChild(btn);
    });
  }

  buildTags() {
    const wrap = this.root.querySelector("[data-fm-tags]");
    wrap.innerHTML = "";

    this.tags.forEach((tag) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fm-tag-btn";
      btn.textContent = tag;
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => {
        if (this.state.selectedTags.has(tag)) {
          this.state.selectedTags.delete(tag);
        } else {
          this.state.selectedTags.add(tag);
        }
        this.render();
      });
      wrap.appendChild(btn);
    });
  }

  updateBar(el, score) {
    const alt =
      getComputedStyle(this.root).getPropertyValue("--fm-surface-alt").trim() || "#f1f5f9";
    if (!el.children.length) {
      for (let i = 0; i < 10; i++) {
        const seg = document.createElement("span");
        seg.className = "fm-bar-seg";
        el.appendChild(seg);
      }
    }
    const { color } = getFatigueMeta(score, this.root);
    Array.from(el.children).forEach((seg, idx) => {
      seg.style.backgroundColor = idx < score ? color : alt;
    });
  }

  bindEvents() {
    const phys = this.root.querySelector("[data-fm-physical-slider]");
    const ment = this.root.querySelector("[data-fm-mental-slider]");
    const note = this.root.querySelector("[data-fm-note]");
    const save = this.root.querySelector("[data-fm-save]");
    const exp = this.root.querySelector("[data-fm-export]");

    phys.addEventListener("input", (e) => {
      this.state.physical = Number(e.target.value);
      this.render();
    });

    ment.addEventListener("input", (e) => {
      this.state.mental = Number(e.target.value);
      this.render();
    });

    note.addEventListener("input", (e) => {
      this.state.note = e.target.value;
    });

    save.addEventListener("click", () => this.saveEntry());
    exp.addEventListener("click", () => this.exportLogs());
  }

  saveEntry() {
    const entry = {
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      timestamp: new Date().toISOString(),
      mood: this.state.mood,
      tags: Array.from(this.state.selectedTags),
      physicalFatigue: this.state.physical,
      mentalFatigue: this.state.mental,
      note: this.state.note.trim(),
    };

    this.state.logs.unshift(entry);
    this.writeLogs();

    this.state.note = "";
    this.state.selectedTags.clear();
    this.root.querySelector("[data-fm-note]").value = "";

    const status = this.root.querySelector("[data-fm-status]");
    status.textContent = "Saved";
    setTimeout(() => {
      status.textContent = "";
    }, 2000);

    if (this.onSave) this.onSave(entry, this.state.logs);
    this.render();
  }

  exportLogs() {
    const blob = new Blob([JSON.stringify(this.state.logs, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mood-fatigue-logs-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  render() {
    const activeMood =
      this.moods.find((m) => m.id === this.state.mood) || this.moods[0];

    this.root.querySelectorAll(".fm-mood-btn").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.mood === activeMood.id));
    });

    this.root.querySelector("[data-fm-selected-mood]").textContent =
      `${activeMood.emoji} ${activeMood.label}`;

    this.root.querySelectorAll(".fm-tag-btn").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(this.state.selectedTags.has(btn.textContent)));
    });

    const physMeta = getFatigueMeta(this.state.physical, this.root);
    const mentMeta = getFatigueMeta(this.state.mental, this.root);

    this.root.querySelector("[data-fm-physical-slider]").value = this.state.physical;
    this.root.querySelector("[data-fm-mental-slider]").value = this.state.mental;
    this.root.querySelector("[data-fm-physical-label]").textContent =
      `${this.state.physical} / 10 · ${physMeta.label}`;
    this.root.querySelector("[data-fm-mental-label]").textContent =
      `${this.state.mental} / 10 · ${mentMeta.label}`;

    this.updateBar(this.root.querySelector("[data-fm-physical-bar]"), this.state.physical);
    this.updateBar(this.root.querySelector("[data-fm-mental-bar]"), this.state.mental);

    this.root.querySelector("[data-fm-count]").textContent =
      `${this.state.logs.length} ${this.state.logs.length === 1 ? "log" : "logs"}`;

    this.renderHistory();
  }

  renderHistory() {
    const list = this.root.querySelector("[data-fm-history]");
    list.innerHTML = "";

    const items = this.state.logs.slice(0, 5);
    if (!items.length) {
      list.innerHTML = `<li class="fm-history-item"><span class="fm-history-meta">No check-ins recorded yet.</span></li>`;
      return;
    }

    items.forEach((item) => {
      const mood = this.moods.find((m) => m.id === item.mood) || {
        emoji: "•",
        label: item.mood,
      };
      const time = new Date(item.timestamp).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

      const li = document.createElement("li");
      li.className = "fm-history-item";
      li.innerHTML = `
        <div>
          <strong>${mood.emoji} ${mood.label}</strong>
          ${item.note ? `<div class="fm-history-meta">${item.note}</div>` : ""}
        </div>
        <div style="text-align:right">
          <div>P: <strong>${item.physicalFatigue}</strong> · M: <strong>${item.mentalFatigue}</strong></div>
          <div class="fm-history-meta">${time}</div>
        </div>
      `;
      list.appendChild(li);
    });
  }
}
