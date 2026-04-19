package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math/rand"
	"net/http"
	"strings"
	"sync"
	"time"
)

type ConsensusRequest struct {
	Query         string  `json:"query"`
	Context       Context `json:"context"`
	Domain        string  `json:"domain"`
	RiskLevel     string  `json:"risk_level"`
	RequiredSLAMs int     `json:"required_sla_ms"`
}

type Context struct {
	SessionID string `json:"session_id"`
	Language  string `json:"language"`
	ANI       string `json:"ani"`
	FlowName  string `json:"flow_name"`
}

type WorkerConfig struct {
	AgentID   string
	Provider  string
	Model     string
	TimeoutMs int
}

type WorkerResult struct {
	AgentID    string  `json:"agent_id"`
	Intent     string  `json:"intent"`
	Confidence float64 `json:"confidence"`
	TimedOut   bool    `json:"timed_out"`
}

type ConsensusResponse struct {
	Answer            string         `json:"answer"`
	Confidence        float64        `json:"confidence"`
	DisagreementScore float64        `json:"disagreement_score"`
	NeedsHandoff      bool           `json:"needs_handoff"`
	AgentsUsed        int            `json:"agents_used"`
	Votes             []WorkerResult `json:"votes"`
	TraceID           string         `json:"trace_id"`
	LatencyMs         int64          `json:"latency_ms"`
}

func main() {
	http.HandleFunc("POST /v1/reasoning/consensus", consensusHandler)

	fmt.Println("Go worker pool running on http://localhost:8081")
	log.Fatal(http.ListenAndServe(":8081", nil))
}

func consensusHandler(w http.ResponseWriter, r *http.Request) {
	start := time.Now()

	var req ConsensusRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	if req.Query == "" || req.Context.SessionID == "" {
		http.Error(w, "Missing query or context.session_id", http.StatusBadRequest)
		return
	}

	if req.RequiredSLAMs == 0 {
		req.RequiredSLAMs = 2500
	}

	traceID := fmt.Sprintf("trace-%d", time.Now().UnixNano())

	workerConfigs := []WorkerConfig{
		{
			AgentID:   "worker-a",
			Provider:  "openai",
			Model:     "gpt-4o-mini",
			TimeoutMs: 1200,
		},
		{
			AgentID:   "worker-b",
			Provider:  "local",
			Model:     "finetuned-local",
			TimeoutMs: 1200,
		},
	}

	results := runWorkers(req, workerConfigs)
	response := mergeResults(results, traceID, time.Since(start).Milliseconds())

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

func runWorkers(req ConsensusRequest, configs []WorkerConfig) []WorkerResult {
	resultsCh := make(chan WorkerResult, len(configs))
	var wg sync.WaitGroup

	for _, cfg := range configs {
		wg.Add(1)
		go func(c WorkerConfig) {
			defer wg.Done()

			ctx, cancel := context.WithTimeout(context.Background(), time.Duration(c.TimeoutMs)*time.Millisecond)
			defer cancel()

			result := simulateWorker(ctx, req.Query, c)
			resultsCh <- result
		}(cfg)
	}

	wg.Wait()
	close(resultsCh)

	results := make([]WorkerResult, 0, len(configs))
	for result := range resultsCh {
		results = append(results, result)
	}

	return results
}

func simulateWorker(ctx context.Context, query string, cfg WorkerConfig) WorkerResult {
	lower := strings.ToLower(query)

	var processingTime time.Duration
	if cfg.AgentID == "worker-a" {
		processingTime = time.Duration(250+rand.Intn(300)) * time.Millisecond
	} else {
		processingTime = time.Duration(350+rand.Intn(500)) * time.Millisecond
	}

	select {
	case <-time.After(processingTime):
		if strings.Contains(lower, "activate") && strings.Contains(lower, "card") {
			return WorkerResult{AgentID: cfg.AgentID, Intent: "activate_card", Confidence: 0.88 + rand.Float64()*0.08}
		}
		if strings.Contains(lower, "password") {
			if cfg.AgentID == "worker-a" {
				return WorkerResult{AgentID: cfg.AgentID, Intent: "password_reset", Confidence: 0.82}
			}
			return WorkerResult{AgentID: cfg.AgentID, Intent: "reset_password", Confidence: 0.79}
		}
		if strings.Contains(lower, "bill") || strings.Contains(lower, "payment") {
			if cfg.AgentID == "worker-a" {
				return WorkerResult{AgentID: cfg.AgentID, Intent: "make_payment", Confidence: 0.84}
			}
			return WorkerResult{AgentID: cfg.AgentID, Intent: "pay_bill", Confidence: 0.81}
		}
		return WorkerResult{AgentID: cfg.AgentID, Intent: "unknown_intent", Confidence: 0.40}

	case <-ctx.Done():
		return WorkerResult{AgentID: cfg.AgentID, Intent: "timeout", Confidence: 0.0, TimedOut: true}
	}
}

func normalizeIntent(intent string) string {
	switch intent {
	case "reset_password":
		return "password_reset"
	case "pay_bill":
		return "make_payment"
	default:
		return intent
	}
}

func mergeResults(results []WorkerResult, traceID string, latencyMs int64) ConsensusResponse {
	valid := []WorkerResult{}
	for _, r := range results {
		if !r.TimedOut {
			r.Intent = normalizeIntent(r.Intent)
			valid = append(valid, r)
		}
	}

	if len(valid) == 0 {
		return ConsensusResponse{
			Answer:            "unknown_intent",
			Confidence:        0.0,
			DisagreementScore: 1.0,
			NeedsHandoff:      true,
			AgentsUsed:        0,
			Votes:             results,
			TraceID:           traceID,
			LatencyMs:         latencyMs,
		}
	}

	if len(valid) == 1 {
		return ConsensusResponse{
			Answer:            valid[0].Intent,
			Confidence:        valid[0].Confidence * 0.75,
			DisagreementScore: 0.35,
			NeedsHandoff:      true,
			AgentsUsed:        1,
			Votes:             results,
			TraceID:           traceID,
			LatencyMs:         latencyMs,
		}
	}

	intentCounts := map[string]int{}
	intentConfidence := map[string]float64{}

	for _, r := range valid {
		intentCounts[r.Intent]++
		intentConfidence[r.Intent] += r.Confidence
	}

	bestIntent := "unknown_intent"
	bestCount := 0
	bestConfidence := 0.0

	for intent, count := range intentCounts {
		avgConf := intentConfidence[intent] / float64(count)
		if count > bestCount || (count == bestCount && avgConf > bestConfidence) {
			bestIntent = intent
			bestCount = count
			bestConfidence = avgConf
		}
	}

	disagreement := 0.0
	if len(intentCounts) > 1 {
		disagreement = 0.45
	} else {
		disagreement = 0.08
	}

	needsHandoff := bestConfidence < 0.85 || disagreement > 0.20 || bestIntent == "unknown_intent"

	return ConsensusResponse{
		Answer:            bestIntent,
		Confidence:        bestConfidence,
		DisagreementScore: disagreement,
		NeedsHandoff:      needsHandoff,
		AgentsUsed:        len(valid),
		Votes:             results,
		TraceID:           traceID,
		LatencyMs:         latencyMs,
	}
}
