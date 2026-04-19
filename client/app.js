const PRESETS = {
  activate: {
    query: "I need to activate my new credit card",
    session_id: "sess-123",
    language: "en-US",
    ani: "+19085551212",
    flow_name: "credit-card-activation",
    domain: "finance",
    risk_level: "high",
    required_sla_ms: 2500,
  },
  password: {
    query: "I forgot my password and cannot sign in",
    session_id: "sess-456",
    language: "en-US",
    ani: "+19085559876",
    flow_name: "account-recovery",
    domain: "finance",
    risk_level: "medium",
    required_sla_ms: 2500,
  },
  unknown: {
    query: "Something is wrong with my statement line 4",
    session_id: "sess-789",
    language: "en-US",
    ani: "+19085551111",
    flow_name: "generic-banking",
    domain: "finance",
    risk_level: "low",
    required_sla_ms: 2500,
  },
};

/**
 * Same rules as the Phase 1 tutorial: mirror Flow Designer branch / switch.
 * @param {Record<string, unknown>} response
 * @returns {{ route: string; reasons: string[] }}
 */
function decideRoute(response) {
  const reasons = [];
  if (response.needs_handoff) {
    reasons.push("needs_handoff is true");
    return { route: "TRANSFER_TO_AGENT", reasons };
  }
  if (response.confidence < 0.85) {
    reasons.push(`confidence ${response.confidence} is below 0.85`);
    return { route: "TRANSFER_TO_AGENT", reasons };
  }
  if (response.disagreement_score > 0.2) {
    reasons.push(
      `disagreement_score ${response.disagreement_score} is above 0.2`,
    );
    return { route: "TRANSFER_TO_AGENT", reasons };
  }
  reasons.push("confidence and disagreement within self-service thresholds");
  return { route: "SELF_SERVICE", reasons };
}

function readForm() {
  return {
    query: document.getElementById("query").value.trim(),
    session_id: document.getElementById("session_id").value.trim(),
    language: document.getElementById("language").value.trim(),
    ani: document.getElementById("ani").value.trim(),
    flow_name: document.getElementById("flow_name").value.trim(),
    domain: document.getElementById("domain").value.trim(),
    risk_level: document.getElementById("risk_level").value.trim(),
    required_sla_ms: document.getElementById("required_sla_ms").value.trim(),
  };
}

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  document.getElementById("query").value = p.query;
  document.getElementById("session_id").value = p.session_id;
  document.getElementById("language").value = p.language;
  document.getElementById("ani").value = p.ani;
  document.getElementById("flow_name").value = p.flow_name;
  document.getElementById("domain").value = p.domain;
  document.getElementById("risk_level").value = p.risk_level;
  document.getElementById("required_sla_ms").value = String(p.required_sla_ms);
}

function buildPayload(form) {
  const requiredSla = form.required_sla_ms
    ? Number(form.required_sla_ms)
    : undefined;

  /** @type {Record<string, unknown>} */
  const payload = {
    query: form.query,
    context: {
      session_id: form.session_id,
      ...(form.language ? { language: form.language } : {}),
      ...(form.ani ? { ani: form.ani } : {}),
      ...(form.flow_name ? { flow_name: form.flow_name } : {}),
    },
    ...(form.domain ? { domain: form.domain } : {}),
    ...(form.risk_level ? { risk_level: form.risk_level } : {}),
    ...(requiredSla !== undefined && !Number.isNaN(requiredSla)
      ? { required_sla_ms: requiredSla }
      : {}),
  };

  return payload;
}

function setError(message) {
  const el = document.getElementById("error");
  if (!message) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = message;
  el.classList.remove("hidden");
}

function renderBranch(route, reasons, data) {
  const wrap = document.getElementById("branch");
  const valueEl = document.getElementById("branch-value");
  const detailEl = document.getElementById("branch-detail");

  wrap.classList.remove("hidden", "self", "transfer");
  wrap.classList.add(route === "SELF_SERVICE" ? "self" : "transfer");

  valueEl.textContent = route;

  const next =
    route === "SELF_SERVICE"
      ? `Play self-service path for intent: ${data.answer ?? "(none)"}`
      : "Transfer caller to live agent queue";

  detailEl.textContent = `${next}\n\nRules: ${reasons.join("; ")}`;
}

function formatJson(obj) {
  return JSON.stringify(obj, null, 2);
}

document.querySelectorAll("[data-preset]").forEach((btn) => {
  btn.addEventListener("click", () => {
    applyPreset(btn.getAttribute("data-preset"));
    setError("");
  });
});

document
  .getElementById("consensus-form")
  .addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("");

    const form = readForm();
    const payload = buildPayload(form);

    document.getElementById("request-json").textContent = formatJson(payload);
    document.getElementById("response-json").textContent = "…";

    try {
      const res = await fetch("/v1/reasoning/consensus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));

      document.getElementById("response-json").textContent = formatJson(data);

      if (!res.ok) {
        document.getElementById("branch").classList.add("hidden");
        setError(data.error ?? `HTTP ${res.status}`);
        return;
      }

      const { route, reasons } = decideRoute(data);
      renderBranch(route, reasons, data);
    } catch (err) {
      document.getElementById("response-json").textContent = "—";
      document.getElementById("branch").classList.add("hidden");
      setError(err instanceof Error ? err.message : String(err));
    }
  });

applyPreset("activate");
setError("");
