// A sandboxed dashboard as one Streamlit component (st.components.v2), next to native widgets.
//
// It runs in the Streamlit page, with the privileges of the page, so it never puts dashboard HTML in
// the page itself: the dashboard only ever lives in <iframe sandbox="allow-scripts">, created by embedDashboard.
import { embedDashboard } from "__BI_COMPONENTS_HOST__";

// What every dashboard gets besides BI Components (`resources` of embedDashboard): nothing here.
const RESOURCES = __RESOURCES__;
const COALESCING_WINDOW_MS = 10;
const instances = new WeakMap();  // parentElement -> state of one mounted dashboard

function create(parentElement, data) {
  const inst = {
    unsettledSpecs: new Map(), inFlight: new Map(), timer: null,
    batchSeq: 0, rpcSeq: 0, lastPresetId: null, lastProfileId: null, lastTheme: null, setStateValue: null,
  };
  inst.dashboard = embedDashboard(parentElement.querySelector(".bic-host-root"), {
    resources: RESOURCES,
    css: data.dashboard_css,
    lang: "en",
    allowTableMode: false,
    dictionary: data.dictionary,
    valuesMetric: "orders",
    namedQueries: data.named_queries,
    sanitizeParams: (params) => (params.exclude_discounts === true ? { exclude_discounts: true } : {}),
    state: { dateRange: data.date_range, theme: data.theme, variables: { profile: data.profile_id, locale: "en-GB" } },
    // One Python rerun answers many queries: they are gathered, then sent together.
    resolveQuery(spec) {
      const excludeDiscounts = spec.params?.exclude_discounts === true || inst.dashboard.state.options.exclude_discounts === true;
      const params = excludeDiscounts ? { exclude_discounts: true } : {};
      const payload = typeof spec === "string"
        ? { named: spec, filters: inst.dashboard.state.filters, date_range: inst.dashboard.state.dateRange, params }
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
    // The selection is reset; theme and viewer come from the widgets
    inst.dashboard.load(data.body_html, { theme: data.theme, variables: { ...inst.dashboard.state.variables, profile: data.profile_id } });
  }
  else if (profileChanged || inst.lastTheme !== data.theme.mode) {
    // Theme or user profile: pushed to the running dashboard, no reload, no flicker
    inst.dashboard.setState({
      theme: data.theme,
      variables: { ...inst.dashboard.state.variables, profile: data.profile_id },
      ...(profileChanged ? { filters: {} } : {}),
    });
  }
  inst.lastPresetId = data.preset_id;
  inst.lastProfileId = data.profile_id;
  inst.lastTheme = data.theme.mode;

  return () => {
    inst.dashboard.destroy();  // the iframe goes with it
    clearTimeout(inst.timer);
    instances.delete(parentElement);
  };
}
