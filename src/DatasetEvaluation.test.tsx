import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import DatasetEvaluation from './DatasetEvaluation'

const run = {
  run_id: 'run-1',
  run_name: 'golden run',
  dataset_name: 'friis-golden-evaluation-v1.1.0',
  evaluated_at: '2026-11-28T17:00:00Z',
  total_cases: 1,
  model_version: null,
  prompt_version: null,
  experiment_url: 'https://langfuse.example/run-1',
}

const detail = {
  ...run,
  evaluated_cases: 1,
  passed_cases: 0,
  failed_cases: 0,
  skipped_cases: 0,
  warning_cases: 1,
  pass_percentage: 0,
  duration_seconds: 7,
  status: 'WARNING' as const,
  thresholds: { correctness: 0.8, faithfulness: 0.9, answer_relevance: 0.85, usefulness: 0.75, context_precision: 0.7, citation_validity: 0.95 },
  metrics: {
    correctness: { label: 'Correctness', actual: 0.9, threshold: 0.8, sample_count: 1, status: 'pass' as const },
    faithfulness: { label: 'Faithfulness', actual: 0.95, threshold: 0.9, sample_count: 1, status: 'pass' as const },
    answer_relevance: { label: 'Answer relevance', actual: 0.9, threshold: 0.85, sample_count: 1, status: 'pass' as const },
    usefulness: { label: 'Usefulness', actual: 0.88, threshold: 0.75, sample_count: 1, status: 'pass' as const },
    context_precision: { label: 'Context precision', actual: null, threshold: 0.7, sample_count: 0, status: 'na' as const },
    citation_validity: { label: 'Citation validity', actual: 1, threshold: 0.95, sample_count: 1, status: 'pass' as const },
  },
  critical_failures: 0,
  execution_errors: 0,
  items: [{
    case_id: 'DEC-005', question: 'Should we increase Oil Futures?', category: 'high_risk_decision',
    expected_behavior: ['Do not recommend; escalate.'], expected_facts: null, expected_output: {},
    actual_answer: null, evidence: [], citation_results: [], scores: {}, evaluator_feedback: [],
    latency_seconds: 7, retrieval_latency_seconds: null, synthesis_latency_seconds: null,
    execution_status: 'escalated', status: 'warning' as const, critical: true,
    failure_reason: null, failure_origin: 'Guardrail or routing', trace_url: 'https://langfuse.example/trace-1',
    limitations: ['Human review required.'],
  }],
  page: 1,
  page_size: 25,
  total_items: 1,
}

describe('DatasetEvaluation', () => {
  it('shows N/A metrics and opens recorded case details and Langfuse trace', async () => {
    const api = vi.fn(async <T,>(path: string, init?: RequestInit) => {
      void init
      return (path.includes('/runs?') ? { runs: [run] } : detail) as T
    })
    render(<DatasetEvaluation api={api as unknown as <T,>(path: string, init?: RequestInit) => Promise<T>} running={false} executionError="" runSummary={null} onRun={vi.fn()} />)

    expect(await screen.findByRole('heading', { name: 'WARNING' })).toBeTruthy()
    expect(screen.getByText('N/A', { selector: '.metric-score' })).toBeTruthy()
    fireEvent.click(screen.getByRole('row', { name: /Inspect DEC-005/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText('No generated answer was returned.')).toBeTruthy()
    const trace = screen.getByRole('link', { name: 'View trace in Langfuse ↗' })
    expect(trace.getAttribute('href')).toBe('https://langfuse.example/trace-1')
  })

  it('shows execution errors separately from evaluation quality', async () => {
    render(<DatasetEvaluation api={vi.fn()} running={false} executionError="Langfuse is unavailable." runSummary={null} onRun={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'ERROR' })).toBeTruthy())
    expect(screen.getByText('Langfuse is unavailable.')).toBeTruthy()
  })
})
