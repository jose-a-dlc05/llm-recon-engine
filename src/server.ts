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

app.post(
  "/v1/reasoning/consensus",
  (
    req: Request<unknown, ConsensusResponse, ConsensusRequestBody>,
    res: Response<ConsensusResponse | { error: string }>,
  ) => {
    const { query, context, domain, risk_level, required_sla_ms } = req.body;

    if (!query || !context?.session_id) {
      return res.status(400).json({
        error: "Missing required fields: query and context.session_id",
      });
    }

    const normalizedQuery = query.toLowerCase();

    const optionalDomainAndRisk = {
      ...(domain !== undefined ? { domain } : {}),
      ...(risk_level !== undefined ? { risk_level } : {}),
    };

    let response: ConsensusResponse;

    if (
      normalizedQuery.includes(QueryKeyword.Activate) &&
      normalizedQuery.includes(QueryKeyword.Card)
    ) {
      response = {
        answer: "activate_card",
        confidence: 0.91,
        disagreement_score: 0.06,
        needs_handoff: false,
        trace_id: "trace-local-001",
        latency_ms: 312,
        session_id: context.session_id,
        ...optionalDomainAndRisk,
      };
    } else if (normalizedQuery.includes(QueryKeyword.Password)) {
      response = {
        answer: "password_reset",
        confidence: 0.83,
        disagreement_score: 0.19,
        needs_handoff: false,
        trace_id: "trace-local-002",
        latency_ms: 428,
        session_id: context.session_id,
        ...optionalDomainAndRisk,
      };
    } else {
      response = {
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

    console.log("Incoming request:", {
      query,
      session_id: context.session_id,
      required_sla_ms,
    });

    console.log("Returning response:", response);

    return res.json(response);
  },
);

app.listen(8080, () => {
  console.log("Mock orchestrator: POST http://localhost:8080/v1/reasoning/consensus");
  console.log("Pretend Flow Designer UI: http://localhost:8080/");
});
