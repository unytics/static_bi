// A sandboxed dashboard as one Streamlit component (st.components.v2), next to native widgets.
//
// It runs in the Streamlit page, with the privileges of the page, so it never puts dashboard HTML in
// the page itself: the dashboard only ever lives in <iframe sandbox="allow-scripts">, behind HostBridge.
import { HostBridge, buildSrcdoc } from "__HOST_BRIDGE_URL__";

// What every dashboard gets, as options of buildSrcdoc: BI Components itself, embedded. Part of the
// component code: sent once, not on every rerun.
const SRCDOC_OPTIONS = __SRCDOC_OPTIONS__;
const COALESCING_WINDOW_MS = 10;
const instances = new WeakMap();  // parentElement -> state of one mounted dashboard

function create(parentElement, data) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");  // scripts only, never allow-same-origin
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.title = "Dashboard";
  parentElement.querySelector(".bic-host-root").append(iframe);
  const inst = {
    iframe, unsettledSpecs: new Map(), inFlight: new Map(), timer: null,
    batchSeq: 0, rpcSeq: 0, lastPresetId: null, lastProfileId: null, lastTheme: null, setStateValue: null,
  };
  inst.bridge = new HostBridge({
    iframe,
    allowTableMode: false,
    dictionary: data.dictionary,
    valuesMetric: "orders",
    namedQueries: data.named_queries,
    sanitizeParams: (params) => (params.exclude_discounts === true ? { exclude_discounts: true } : {}),
    state: { dateRange: data.date_range, theme: data.theme, variables: { profile: data.profile_id, locale: "en-GB" } },
    // One Python rerun answers many queries: they are gathered, then sent together.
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
      // so nothing is lost when Streamlit drops a run to start a newer one.
      if (!inst.timer) {
        inst.timer = setTimeout(() => {
          inst.timer = null;
          if (inst.unsettledSpecs.size > 0) {
            inst.setStateValue("pending_queries", { seq: ++inst.batchSeq, queries: Object.fromEntries(inst.unsettledSpecs) });
          }
        }, COALESCING_WINDOW_MS);
      }
      return answer;
    },
  });
  return inst;
}

export default function ({ parentElement, data, setStateValue }) {
  let inst = instances.get(parentElement);
  if (!inst) {
    inst = create(parentElement, data);
    instances.set(parentElement, inst);
  }
  inst.setStateValue = setStateValue;

  // Answers computed by Python during the last rerun
  for (const [rpcId, outcome] of Object.entries(data.settled_queries || {})) {
    const waiting = inst.inFlight.get(rpcId);
    if (waiting) {
      inst.inFlight.delete(rpcId);
      inst.unsettledSpecs.delete(rpcId);
      if (outcome.error) { waiting.reject(new Error(outcome.error)); }
      else { waiting.resolve({ rows: outcome.rows, meta: outcome.meta }); }
    }
  }

  const profileChanged = inst.lastProfileId !== null && inst.lastProfileId !== data.profile_id;
  if (inst.lastPresetId !== data.preset_id) {
    // Another dashboard: the only case where the iframe document is replaced
    inst.inFlight.forEach((waiting) => waiting.reject(new Error("Dashboard replaced")));
    inst.inFlight.clear();
    inst.unsettledSpecs.clear();
    Object.assign(inst.bridge.state, { filters: {}, theme: data.theme, variables: { ...inst.bridge.state.variables, profile: data.profile_id } });
    const preset = data.preset_id;
    buildSrcdoc({ body: data.body_html, css: data.dashboard_css, theme: data.theme.mode, lang: "en", ...SRCDOC_OPTIONS }).then((srcdoc) => {
      if (inst.lastPresetId === preset) { inst.iframe.srcdoc = srcdoc; }  // unless another dashboard was asked meanwhile
    });
  }
  else if (profileChanged || inst.lastTheme !== data.theme.mode) {
    // Theme or user profile: pushed to the running dashboard, no reload, no flicker
    inst.bridge.setState({
      theme: data.theme,
      variables: { ...inst.bridge.state.variables, profile: data.profile_id },
      ...(profileChanged ? { filters: {} } : {}),
    });
  }
  inst.lastPresetId = data.preset_id;
  inst.lastProfileId = data.profile_id;
  inst.lastTheme = data.theme.mode;

  return () => {
    inst.bridge.destroy();
    clearTimeout(inst.timer);
    inst.iframe.remove();
    instances.delete(parentElement);
  };
}
