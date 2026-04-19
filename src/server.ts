import "dotenv/config";
import path from "node:path";
import express from "express";
import type { Request, Response } from "express";

enum QueryKeyword {
  Activate = "activate",
  Card = "card",
  Password = "password",
}

type RiskLevel = string;

interface ConsensusRequestBody {
  query?: string;
  context?: {
    session_id?: string;
    [key: string]: unknown;
  };
  domain?: string;
  risk_level?: RiskLevel;
  required_sla_ms?: number;
}

interface ConsensusResponse {
  answer: string;
  confidence: number;
  disagreement_score: number;
  needs_handoff: boolean;
  trace_id: string;
  latency_ms: number;
  domain?: string;
  risk_level?: RiskLevel;
  session_id: string;
}

const app = express();
app.use(express.json());

const clientRoot = path.join(process.cwd(), "client");
app.use(express.static(clientRoot));

function buildLocalConsensusResponse(
  body: ConsensusRequestBody,
): ConsensusResponse {
  const { query, context, domain, risk_level } = body;
  if (!query || !context?.session_id) {
    throw new Error("Missing required fields: query and context.session_id");
  }

  const normalizedQuery = query.toLowerCase();

  const optionalDomainAndRisk = {
    ...(domain !== undefined ? { domain } : {}),
    ...(risk_level !== undefined ? { risk_level } : {}),
  };

  if (
    normalizedQuery.includes(QueryKeyword.Activate) &&
    normalizedQuery.includes(QueryKeyword.Card)
  ) {
    return {
      answer: "activate_card",
      confidence: 0.91,
      disagreement_score: 0.06,
      needs_handoff: false,
      trace_id: "trace-local-001",
      latency_ms: 312,
      session_id: context.session_id,
      ...optionalDomainAndRisk,
    };
  }

  if (normalizedQuery.includes(QueryKeyword.Password)) {
    return {
      answer: "password_reset",
      confidence: 0.83,
      disagreement_score: 0.19,
      needs_handoff: false,
      trace_id: "trace-local-002",
      latency_ms: 428,
      session_id: context.session_id,
      ...optionalDomainAndRisk,
    };
  }

  return {
    answer: "unknown_intent",
    confidence: 0.42,
    disagreement_score: 0.44,
    needs_handoff: true,
    trace_id: "trace-local-003",
    latency_ms: 511,
    session_id: context.session_id,
    ...optionalDomainAndRisk,
  };
}

/**
 * Validates the body, then either forwards to `url` (POST + JSON + timeout) or
 * runs the local mock classifier when `url` is omitted.
 */
async function handleConsensus(
  url: string | undefined,
  req: Request<unknown, ConsensusResponse, ConsensusRequestBody>,
  res: Response<ConsensusResponse | { error: string }>,
  timeoutMs = 3000,
): Promise<void> {
  const { query, context, required_sla_ms } = req.body;

  if (!query || !context?.session_id) {
    res.status(400).json({
      error: "Missing required fields: query and context.session_id",
    });
    return;
  }

  console.log("Incoming request:", {
    query,
    session_id: context.session_id,
    required_sla_ms,
  });

  if (!url) {
    const response = buildLocalConsensusResponse(req.body);
    console.log("Returning response:", response);
    res.json(response);
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const upstream = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
      signal: controller.signal,
    });

    const data: unknown = await upstream.json().catch(() => ({}));
    console.log("Returning response (upstream):", data);
    res
      .status(upstream.status)
      .json(data as ConsensusResponse | { error: string });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      res.status(504).json({ error: "Upstream request timed out" });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: message });
  } finally {
    clearTimeout(timer);
  }
}

app.post(
  "/v1/reasoning/consensus",
  (
    req: Request<unknown, ConsensusResponse, ConsensusRequestBody>,
    res: Response<ConsensusResponse | { error: string }>,
  ) => {
    const upstreamUrl = process.env.CONSENSUS_UPSTREAM_URL?.trim() || undefined;
    void handleConsensus(upstreamUrl, req, res);
  },
);

app.listen(8080, () => {
  console.log(
    "Mock orchestrator: POST http://localhost:8080/v1/reasoning/consensus",
  );
  console.log("Pretend Flow Designer UI: http://localhost:8080/");
});
