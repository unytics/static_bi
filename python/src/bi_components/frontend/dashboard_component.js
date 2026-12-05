// The component of `bi_components.streamlit.dashboard` (st.components.v2): a sandboxed dashboard in a Streamlit page.
//
// It runs in the Streamlit page, with the privileges of the page, so it never puts dashboard HTML in
// the page itself: the dashboard only ever lives in <iframe sandbox="allow-scripts">, created by embedDashboard.
//
// bi-components-host.js and bi-components.js are next to this file, copied from dist/ when the Python package
// is built: Streamlit serves the three of them, and the frame downloads bi-components.js from there. No CDN.
import { embedDashboard } from "./bi-components-host.js";

const COALESCING_WINDOW_MS = 10;
const instances = new WeakMap();  // parentElement -> state of one mounted dashboard

// `param-*` attributes travel to Python, which decides what they mean (`validate_spec(sanitize_params=...)`).
// Here they are only bounded: plain values under plain names, as the filters are.
const isPlain = (value) => ["number", "boolean"].includes(typeof value) || (typeof value === "string" && value.length <= 256);
const plainParams = (params) => Object.fromEntries(Object.entries(params).filter(([name, value]) => /^\w{1,100}$/.test(name) && isPlain(value)).slice(0, 50));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function create(parentElement, data) {
  const inst = { unsettledSpecs: new Map(), inFlight: new Map(), timer: null, batchSeq: 0, rpcSeq: 0, html: undefined, given: {}, setStateValue: null };
  inst.dashboard = embedDashboard(parentElement.querySelector(".bic-host-root"), {
    state: data.state,
    sanitizeParams: plainParams,
    // One Python rerun answers many queries: they are gathered, then sent together.
    resolveQuery(spec) {
      const rpcId = `r${++inst.rpcSeq}`;
      const answer = new Promise((resolve, reject) => inst.inFlight.set(rpcId, { resolve, reject }));
      // A named query comes with the filters and period of the viewer. The options of the page
      // (<ui-filter option="...">) are not part of a query: they travel next to it, for Python to read.
      const { options } = inst.dashboard.state;
      inst.unsettledSpecs.set(rpcId, Object.keys(options).length ? { ...spec, options: { ...options } } : spec);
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
  inst.given = data.state;
  return inst;
}

export default function ({ parentElement, data, setStateValue }) {
  parentElement.querySelector(".bic-host-root").style.height = `${data.height}px`;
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

  // What Python gives now and did not give before: only that is pushed, so the filters and the period the
  // viewer chose in the dashboard stay when the application changes something else (the theme, a variable).
  const changed = Object.fromEntries(Object.entries(data.state).filter(([name, value]) => !same(inst.given[name], value)));
  inst.given = data.state;
  if (inst.html !== data.html) {
    // Another dashboard: the only case where the iframe document is replaced. It starts from the state Python gives.
    inst.inFlight.forEach((waiting) => waiting.reject(new Error("Dashboard replaced")));
    inst.inFlight.clear();
    inst.unsettledSpecs.clear();
    inst.html = data.html;
    inst.dashboard.load(data.html, data.state);
  }
  else if (Object.keys(changed).length) {
    inst.dashboard.setState(changed);  // pushed to the running dashboard: no reload, no flicker
  }

  return () => {
    inst.dashboard.destroy();  // the iframe goes with it
    clearTimeout(inst.timer);
    instances.delete(parentElement);
  };
}
