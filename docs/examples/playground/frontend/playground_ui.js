// The interface of the playground: a chat assistant with a side panel.
//
// It runs in the page, with the privileges of the page, so it never puts dashboard HTML in the page
// itself: a dashboard only ever lives in <iframe sandbox="allow-scripts">, behind HostBridge.
// Everything a visitor clicks is handled here; the server only answers the queries of the dashboard.
//
// The same file is served by two interchangeable servers. It talks to them through two functions:
//   - `send(batch)`: the queries still waiting for an answer, `{ seq, profile, queries: { id: query } }`
//   - `settle(inst, answers)`: their answers, `{ id: { rows, meta } | { error } }`
// `startHttp` (plain HTTP, servers/fastapi) and the default export (a Streamlit component,
// servers/streamlit) are the two ways of plugging them.
import { HostBridge, buildSrcdoc } from "__HOST_BRIDGE_URL__";

// What every dashboard gets, as options of buildSrcdoc: where BI Components is, the CSS framework, and
// whether the frame carries them or downloads them. Part of the component code: sent once, not on every rerun.
const SRCDOC_OPTIONS = __SRCDOC_OPTIONS__;
const COALESCING_WINDOW_MS = 10;
const FONT_FACES = __FONT_FACES__;
const instances = new WeakMap();  // parentElement -> state of one mounted playground

const ICONS = {
  sidebar: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  external: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  chevrons: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  retry: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  send: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  expand: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
};
const icon = (name, size = 16, stroke = 1.75) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const escapeHtml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const paragraphs = (text) => text.split(/\n{2,}/).map((part) => `<p>${escapeHtml(part)}</p>`).join("");
const narrow = () => window.matchMedia("(max-width: 920px)").matches;

// Colors for the "Code" view. The source is escaped first: it is shown as text, never interpreted.
function highlight(source) {
  return escapeHtml(source)
    .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="c">$1</span>')
    .replace(/(&lt;\/?)([a-zA-Z][\w-]*)/g, '$1<span class="t">$2</span>')
    .replace(/([\w-]+)=(&quot;[^&]*?&quot;)/g, '<span class="a">$1</span>=<span class="s">$2</span>');
}

function skeleton(data) {
  const { links } = data;
  return `
<aside class="pg-nav">
  <div class="pg-nav-top">
    <a class="pg-brand" href="${escapeHtml(links.docs)}" target="_blank" rel="noopener"><img src="${escapeHtml(data.logo)}" alt=""><span>BI Components</span></a>
    <button class="pg-icon-btn" data-action="toggle-nav" title="Close sidebar" aria-label="Close sidebar">${icon("sidebar", 18)}</button>
  </div>
  <button class="pg-nav-item pg-new" data-action="new-chat"><span class="pg-plus">${icon("plus", 14, 2.25)}</span>New chat</button>
  <a class="pg-nav-item" href="${escapeHtml(links.guide)}" target="_blank" rel="noopener">${icon("sparkles")}How it works<span class="pg-ext">${icon("external", 14)}</span></a>
  <a class="pg-nav-item" href="${escapeHtml(links.docs)}" target="_blank" rel="noopener">${icon("book")}Documentation<span class="pg-ext">${icon("external", 14)}</span></a>
  <a class="pg-nav-item" href="${escapeHtml(links.source)}" target="_blank" rel="noopener">${icon("code")}Source on GitHub<span class="pg-ext">${icon("external", 14)}</span></a>
  <div class="pg-recents"><div class="pg-label">Recents</div><div data-slot="recents"></div></div>
  <div class="pg-account">
    <div class="pg-menu" data-slot="menu" role="menu" hidden></div>
    <button class="pg-account-btn" data-action="toggle-menu" aria-haspopup="menu" aria-expanded="false" data-slot="account"></button>
  </div>
</aside>
<main class="pg-main">
  <header class="pg-top">
    <button class="pg-icon-btn pg-open-nav" data-action="toggle-nav" title="Open sidebar" aria-label="Open sidebar">${icon("sidebar", 18)}</button>
    <div class="pg-title"><span data-slot="title"></span><i class="pg-badge" title="No model is running: this conversation was recorded">Recorded</i></div>
    <div class="pg-top-actions"><button class="pg-btn" data-action="open-panel" data-slot="open-panel" hidden>${icon("dashboard")}Dashboard</button></div>
  </header>
  <div class="pg-scroll"><div class="pg-thread" data-slot="thread"></div></div>
  <div class="pg-composer-wrap">
    <form class="pg-composer">
      <textarea rows="1" placeholder="Reply..." aria-label="Reply"></textarea>
      <div class="pg-composer-bar">
        <button type="button" class="pg-icon-btn" data-action="new-chat" title="Add content" aria-label="Add content">${icon("plus", 18)}</button>
        <span class="pg-model"><i></i>No model connected</span>
        <button type="submit" class="pg-send" title="Send" aria-label="Send" disabled>${icon("send", 18, 2.25)}</button>
      </div>
    </form>
    <p class="pg-note">Recorded demo, no model connected. Dashboards and queries are real, served by ${escapeHtml(data.server)}.</p>
  </div>
</main>
<section class="pg-panel" aria-label="Dashboard">
  <header class="pg-panel-head">
    <button class="pg-btn pg-back" data-action="close-panel" title="Back to the conversation" aria-label="Back to the conversation">${icon("left", 18)}<span class="pg-back-label">Chat</span></button>
    <div class="pg-seg" role="group" aria-label="View">
      <button data-action="view" data-view="preview">Preview</button>
      <button data-action="view" data-view="code">Code</button>
      <button data-action="view" data-view="prompt">Prompt</button>
    </div>
    <div class="pg-panel-title" data-slot="panel-title"></div>
    <div class="pg-versions">
      <button class="pg-icon-btn small" data-action="version" data-step="-1" title="Previous version" aria-label="Previous version">${icon("left")}</button>
      <span data-slot="version"></span>
      <button class="pg-icon-btn small" data-action="version" data-step="1" title="Next version" aria-label="Next version">${icon("right")}</button>
    </div>
    <div class="pg-panel-actions">
      <button class="pg-btn" data-action="copy-code" data-slot="copy" title="Copy" aria-label="Copy">${icon("copy")}<span class="pg-long">Copy</span></button>
      <button class="pg-btn pg-wide-on" data-action="toggle-wide" title="Show the dashboard alone, without the conversation">${icon("expand")}Expand</button>
      <button class="pg-btn pg-wide-off" data-action="toggle-wide" title="Bring the conversation back">${icon("chat")}Show conversation</button>
      <button class="pg-icon-btn" data-action="close-panel" title="Close" aria-label="Close the dashboard">${icon("close", 18)}</button>
    </div>
  </header>
  <div class="pg-panel-body">
    <div class="pg-view bic-host-root" data-view="preview"></div>
    <div class="pg-view" data-view="code" hidden><pre class="pg-code" data-slot="code"></pre></div>
    <div class="pg-view prompt" data-view="prompt" hidden>
      <p class="pg-hint">What a model is given before the conversation starts: the components, and the names of your measures. Nothing about SQL or tables.</p>
      <pre class="pg-code" data-slot="prompt"></pre>
    </div>
  </div>
</section>
<div class="pg-modal" data-slot="modal" data-action="close-modal" hidden>
  <div class="pg-dialog" role="dialog" aria-modal="true" aria-labelledby="pg-dialog-title">
    <button class="pg-icon-btn pg-close" data-action="close-modal" aria-label="Close">${icon("close", 18)}</button>
    <h2 id="pg-dialog-title">This playground is not connected to a model</h2>
    <p>The conversations in the sidebar are <b>recorded examples</b>: no language model is running behind this page, so it cannot answer a new request.</p>
    <p>Everything else is real. Each dashboard is the HTML a model would write. It runs in a sandboxed frame, and every figure is computed on the server with the rights of the person looking at it.</p>
    <p><b>Connecting a model takes two things</b>: the system prompt shown in the Prompt view of the panel, and your own measures in place of this sample data.</p>
    <p>Want this on your company's data?</p>
    <div class="pg-dialog-actions">
      <a class="pg-primary" href="${escapeHtml(data.contact.url)}" target="_blank" rel="noopener">${escapeHtml(data.contact.label)}</a>
      <a class="pg-secondary" href="${escapeHtml(links.guide)}" target="_blank" rel="noopener">Read how it works</a>
    </div>
  </div>
</div>`;
}

function create(root, data, send) {
  if (FONT_FACES && !document.getElementById("bic-playground-fonts")) {
    // @font-face only applies when declared in the page itself, not inside the component
    const style = document.createElement("style");
    style.id = "bic-playground-fonts";
    style.textContent = FONT_FACES;
    document.head.append(style);
  }
  root.innerHTML = skeleton(data);
  const slot = (name) => root.querySelector(`[data-slot="${name}"]`);
  const conversations = data.conversations;
  const requested = new URLSearchParams(window.location.search).get("c");

  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");  // scripts only, never allow-same-origin
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.title = "Dashboard";
  root.querySelector(".bic-host-root").append(iframe);

  const inst = {
    root, iframe, data, send, unsettledSpecs: new Map(), inFlight: new Map(), timer: null, toast: null,
    batchSeq: 0, rpcSeq: 0, loaded: null,
    ui: {
      conversation: conversations.find((conversation) => conversation.id === requested) || conversations[0],
      versions: {},                   // conversation id -> version on screen (the last one by default)
      view: "preview",
      profile: data.profiles[0].id,   // who is looking: sent with every batch, applied by Python
      theme: "light",
    },
  };
  root.dataset.nav = narrow() ? "closed" : "open";
  root.dataset.panel = narrow() ? "closed" : "open";
  root.dataset.wide = "false";  // "true": the dashboard alone, without the conversation

  inst.bridge = new HostBridge({
    iframe,
    allowTableMode: false,
    dictionary: data.dictionary,
    valuesMetric: "orders",
    namedQueries: data.named_queries,
    sanitizeParams: (params) => (params.exclude_discounts === true ? { exclude_discounts: true } : {}),
    state: { dateRange: data.date_range, theme: { mode: inst.ui.theme }, variables: { profile: inst.ui.profile, locale: "en-GB" } },
    // One round trip answers many queries: they are gathered, then sent together.
    resolveQuery(spec) {
      const excludeDiscounts = spec.params?.exclude_discounts === true || inst.bridge.state.options.exclude_discounts === true;
      const params = excludeDiscounts ? { exclude_discounts: true } : {};
      const payload = typeof spec === "string"
        ? { named: spec, filters: inst.bridge.state.filters, date_range: inst.bridge.state.dateRange, params }
        : { ...spec, params };
      const rpcId = `r${++inst.rpcSeq}`;
      const answer = new Promise((resolve, reject) => inst.inFlight.set(rpcId, { resolve, reject }));
      inst.unsettledSpecs.set(rpcId, payload);
      // Fixed window, never restarted by a new query: charts (t = 0) and batched score cards (t = 4 ms)
      // leave in the same batch. The batch holds every query still waiting, not only the new ones,
      // so nothing is lost when a server drops a request to serve a newer one (Streamlit does).
      if (!inst.timer) {
        inst.timer = setTimeout(() => {
          inst.timer = null;
          if (inst.unsettledSpecs.size > 0) {
            inst.send({ seq: ++inst.batchSeq, profile: inst.ui.profile, queries: Object.fromEntries(inst.unsettledSpecs) });
          }
        }, COALESCING_WINDOW_MS);
      }
      return answer;
    },
  });

  const dashboards = () => inst.ui.conversation.messages.filter((message) => message.dashboard).map((message) => message.dashboard);
  const version = () => Math.min(inst.ui.versions[inst.ui.conversation.id] ?? Infinity, dashboards().length - 1);
  const profile = () => inst.data.profiles.find((item) => item.id === inst.ui.profile);

  function renderNav() {
    slot("recents").innerHTML = conversations.map((conversation) =>
      `<button class="pg-recent" data-action="conversation" data-id="${escapeHtml(conversation.id)}" aria-current="${conversation.id === inst.ui.conversation.id}" title="${escapeHtml(conversation.title)}">${escapeHtml(conversation.title)}</button>`).join("");
    slot("account").innerHTML = `<span class="pg-avatar">${escapeHtml(profile().initials)}</span>
      <span class="pg-account-text"><b>${escapeHtml(profile().name)}</b><small>${escapeHtml(profile().description)}</small></span>${icon("chevrons")}`;
  }

  function renderMenu() {
    const batch = inst.data.last_batch;
    slot("menu").innerHTML = `<div class="pg-menu-label">Viewing as</div>
      ${inst.data.profiles.map((item) => `<button class="pg-menu-item" role="menuitemradio" data-action="profile" data-id="${escapeHtml(item.id)}" aria-checked="${item.id === inst.ui.profile}">
        <span><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.description)}</small></span>${icon("check", 16, 2.25)}</button>`).join("")}
      <div class="pg-menu-note">Dashboards run with the rights of the person looking at them. Row-level security is applied on the server.</div>
      <hr>
      <div class="pg-menu-row">Dashboard theme
        <div class="pg-seg">${["light", "dark"].map((mode) => `<button data-action="theme" data-mode="${mode}" aria-pressed="${mode === inst.ui.theme}">${mode === "light" ? "Light" : "Dark"}</button>`).join("")}</div>
      </div>
      <hr>
      <div class="pg-menu-note">${batch
        ? `Last batch: ${batch.total} ${batch.total === 1 ? "query" : "queries"} answered in one round trip, ${batch.engine_ms} ms in DuckDB.`
        : "No query yet."}</div>`;
  }

  function renderThread() {
    const current = version();
    let index = -1;
    slot("title").textContent = inst.ui.conversation.title;
    slot("thread").innerHTML = inst.ui.conversation.messages.map((message, number) => {
      if (message.role === "user") {
        return `<div class="pg-user">${escapeHtml(message.text)}</div>`;
      }
      let card = "";
      if (message.dashboard) {
        index += 1;
        card = `<button class="pg-card" data-action="show-version" data-index="${index}" aria-current="${index === current}">
          <span class="pg-card-icon">${icon("dashboard", 20, 1.5)}</span>
          <span class="pg-card-text"><b>${escapeHtml(message.dashboard.title)}</b><small>Dashboard · Version ${index + 1}</small></span>
          <span class="pg-card-open">Open</span></button>`;
      }
      return `<div class="pg-assistant">${paragraphs(message.text)}${card}
        <div class="pg-actions">
          <button class="pg-icon-btn small" data-action="copy-message" data-number="${number}" title="Copy" aria-label="Copy">${icon("copy", 15)}</button>
          <button class="pg-icon-btn small" data-action="new-chat" title="Retry" aria-label="Retry">${icon("retry", 15)}</button>
        </div></div>`;
    }).join("");
  }

  function renderPanel() {
    const all = dashboards();
    const current = version();
    const dashboard = all[current];
    slot("panel-title").textContent = dashboard.title;
    slot("version").innerHTML = `<span class="pg-long">Version </span>${current + 1}<span class="pg-long"> of </span><span class="pg-short"> / </span>${all.length}`;
    root.querySelector('[data-action="version"][data-step="-1"]').disabled = current === 0;
    root.querySelector('[data-action="version"][data-step="1"]').disabled = current === all.length - 1;
    slot("code").innerHTML = highlight(dashboard.html.trim());
    slot("prompt").textContent = inst.data.system_prompt;
    for (const button of root.querySelectorAll('[data-action="view"]')) {
      button.setAttribute("aria-pressed", String(button.dataset.view === inst.ui.view));
    }
    for (const view of root.querySelectorAll(".pg-view")) {
      view.hidden = view.dataset.view !== inst.ui.view;  // the frame stays mounted: the dashboard is never reloaded
    }
    slot("open-panel").hidden = root.dataset.panel === "open";
    slot("copy").hidden = inst.ui.view === "preview";  // there is text to copy in the Code and Prompt views only

    const key = `${inst.ui.conversation.id}:${current}`;
    if (inst.loaded !== key) {
      // Another dashboard: the only case where the iframe document is replaced
      inst.loaded = key;
      inst.inFlight.forEach((waiting) => waiting.reject(new Error("Dashboard replaced")));
      inst.inFlight.clear();
      inst.unsettledSpecs.clear();
      Object.assign(inst.bridge.state, { filters: {}, theme: { ...inst.bridge.state.theme, mode: inst.ui.theme }, variables: { ...inst.bridge.state.variables, profile: inst.ui.profile } });
      buildSrcdoc({ body: dashboard.html, css: inst.data.dashboard_css, theme: inst.ui.theme, lang: "en", ...SRCDOC_OPTIONS }).then((srcdoc) => {
        if (inst.loaded === key) { iframe.srcdoc = srcdoc; }  // unless another dashboard was asked meanwhile
      });
    }
  }

  function render() {
    renderNav();
    renderMenu();
    renderThread();
    renderPanel();
  }

  function toast(text) {
    inst.toast?.remove();
    inst.toast = Object.assign(document.createElement("div"), { className: "pg-toast", textContent: text });
    root.append(inst.toast);
    setTimeout(() => inst.toast?.remove(), 1600);
  }

  function copy(text) {
    (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast("Copied"), () => toast("Copy is not available here"));
  }

  function setMenu(open) {
    slot("menu").hidden = !open;
    slot("account").setAttribute("aria-expanded", String(open));
  }

  const actions = {
    "new-chat": () => { slot("modal").hidden = false; },
    "close-modal": (target, event) => {
      if (target !== slot("modal") || event.target === target) { slot("modal").hidden = true; }  // not a click inside the dialog
    },
    "toggle-nav": () => { root.dataset.nav = root.dataset.nav === "open" ? "closed" : "open"; },
    "toggle-menu": () => setMenu(slot("menu").hidden),
    "open-panel": () => { root.dataset.panel = "open"; renderPanel(); },
    "close-panel": () => { if (root.dataset.wide === "true") { actions["toggle-wide"](); } root.dataset.panel = "closed"; renderPanel(); },
    "toggle-wide"() {
      // The dashboard alone: the conversation and the sidebar step aside, and come back as they were
      const wide = root.dataset.wide !== "true";
      root.dataset.wide = String(wide);
      if (wide) { inst.navBeforeWide = root.dataset.nav; root.dataset.nav = "closed"; }
      else { root.dataset.nav = inst.navBeforeWide || "open"; }
    },
    "copy-code": () => copy(inst.ui.view === "prompt" ? inst.data.system_prompt : dashboards()[version()].html.trim()),
    "copy-message": (target) => copy(inst.ui.conversation.messages[Number(target.dataset.number)].text),
    conversation(target) {
      inst.ui.conversation = conversations.find((conversation) => conversation.id === target.dataset.id);
      inst.ui.view = "preview";
      window.history.replaceState(null, "", `?c=${encodeURIComponent(inst.ui.conversation.id)}`);
      if (narrow()) { root.dataset.nav = "closed"; }
      render();
      root.querySelector(".pg-scroll").scrollTop = 0;
    },
    "show-version"(target) {
      inst.ui.versions[inst.ui.conversation.id] = Number(target.dataset.index);
      inst.ui.view = "preview";
      root.dataset.panel = "open";
      renderThread();
      renderPanel();
    },
    version(target) {
      inst.ui.versions[inst.ui.conversation.id] = version() + Number(target.dataset.step);
      renderThread();
      renderPanel();
    },
    view(target) { inst.ui.view = target.dataset.view; renderPanel(); },
    theme(target) {
      // Pushed to the running dashboard: no reload, no flicker, no query
      inst.ui.theme = target.dataset.mode;
      inst.bridge.setState({ theme: { ...inst.bridge.state.theme, mode: inst.ui.theme } });
      renderMenu();
    },
    profile(target) {
      if (target.dataset.id !== inst.ui.profile) {
        // Another viewer: the dashboard asks again, and the server answers with the rights of that viewer
        inst.ui.profile = target.dataset.id;
        inst.bridge.setState({ variables: { ...inst.bridge.state.variables, profile: inst.ui.profile }, filters: {} });
      }
      setMenu(false);
      renderNav();
      renderMenu();
    },
  };

  inst.onClick = (event) => {
    const target = event.target.closest("[data-action]");
    if (!event.target.closest(".pg-account")) { setMenu(false); }
    if (narrow() && root.dataset.nav === "open" && !event.target.closest(".pg-nav, [data-action='toggle-nav']")) { root.dataset.nav = "closed"; }
    if (target && !target.disabled) { actions[target.dataset.action](target, event); }
  };
  inst.onKey = (event) => {
    if (event.key === "Escape") { slot("modal").hidden = true; setMenu(false); }
  };
  root.addEventListener("click", inst.onClick);
  document.addEventListener("keydown", inst.onKey);

  // The composer looks alive, and says the truth when used
  const form = root.querySelector(".pg-composer");
  const input = form.querySelector("textarea");
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
    form.querySelector(".pg-send").disabled = input.value.trim() === "";
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", (event) => { event.preventDefault(); actions["new-chat"](); });

  inst.renderMenu = renderMenu;
  render();
  return inst;
}

// Answers computed by the server
function settle(inst, answers) {
  for (const [rpcId, outcome] of Object.entries(answers || {})) {
    const waiting = inst.inFlight.get(rpcId);
    if (waiting) {
      inst.inFlight.delete(rpcId);
      inst.unsettledSpecs.delete(rpcId);
      if (outcome.error) { waiting.reject(new Error(outcome.error)); }
      else { waiting.resolve({ rows: outcome.rows, meta: outcome.meta }); }
    }
  }
}

function destroy(inst) {
  inst.bridge.destroy();
  clearTimeout(inst.timer);
  inst.root.removeEventListener("click", inst.onClick);
  document.removeEventListener("keydown", inst.onKey);
  inst.root.replaceChildren();
}

// ---------------------------------------------------------------- plain HTTP (servers/fastapi)
// GET <api>/config once, then POST <api>/queries for each batch.
export async function startHttp(root, { api = "api" } = {}) {
  const config = await fetch(`${api}/config`);
  if (!config.ok) { throw new Error(`The playground could not load its configuration (HTTP ${config.status})`); }
  const asked = new Set();  // queries already on their way: a batch repeats every query still waiting
  const inst = create(root, { ...await config.json(), last_batch: null }, async (batch) => {
    const queries = Object.fromEntries(Object.entries(batch.queries).filter(([rpcId]) => !asked.has(rpcId)));
    const ids = Object.keys(queries);
    if (ids.length === 0) { return; }
    ids.forEach((rpcId) => asked.add(rpcId));
    try {
      const response = await fetch(`${api}/queries`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: batch.profile, queries }),
      });
      if (!response.ok) { throw new Error(`The server refused the queries (HTTP ${response.status})`); }
      const body = await response.json();
      settle(inst, body.answers);
      inst.data = { ...inst.data, last_batch: body.last_batch };
      inst.renderMenu();
    }
    catch (error) {
      settle(inst, Object.fromEntries(ids.map((rpcId) => [rpcId, { error: error.message }])));
    }
    finally {
      ids.forEach((rpcId) => asked.delete(rpcId));
    }
  });
  return () => destroy(inst);
}

// ---------------------------------------------------------------- Streamlit component (servers/streamlit)
// Queries leave as the component value `pending_queries`; answers come back in `data.settled_queries`
// at the next rerun.
export default function ({ parentElement, data, setStateValue }) {
  let inst = instances.get(parentElement);
  if (!inst) {
    inst = create(parentElement.querySelector(".pg"), data, (batch) => inst.setStateValue("pending_queries", batch));
    instances.set(parentElement, inst);
  }
  inst.setStateValue = setStateValue;
  inst.data = data;
  settle(inst, data.settled_queries);
  inst.renderMenu();  // the figures of the last batch

  return () => {
    destroy(inst);
    instances.delete(parentElement);
  };
}
