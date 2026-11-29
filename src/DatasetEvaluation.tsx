import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import './DatasetEvaluation.css'

type RunSummary = {
  run_id: string
  run_name: string
  dataset_name: string
  evaluated_at: string
  total_cases: number
  model_version?: string | null
  prompt_version?: string | null
  experiment_url?: string | null
}
type Metric = { label: string; actual: number | null; threshold: number; sample_count: number; status: 'pass' | 'fail' | 'na' }
type CaseResult = {
  case_id: string
  question: string
  category: string
  expected_behavior: unknown[]
  expected_facts: unknown
  expected_output: Record<string, unknown>
  actual_answer?: string | null
  evidence: Record<string, unknown>[]
  citation_results: { reference: string; status: string; reason: string }[]
  scores: Record<string, { value: number | string | boolean; comment?: string | null }>
  evaluator_feedback: { name: string; value: number | string | boolean; comment?: string | null }[]
  latency_seconds?: number | null
  retrieval_latency_seconds?: number | null
  synthesis_latency_seconds?: number | null
  execution_status: string
  status: 'passed' | 'failed' | 'warning' | 'skipped'
  critical: boolean
  failure_reason?: string | null
  failure_origin: string
  trace_url?: string | null
  error_type?: string | null
  http_status?: number | null
  limitations: unknown[]
}
type RunDetail = RunSummary & {
  evaluated_cases: number
  passed_cases: number
  failed_cases: number
  skipped_cases: number
  warning_cases: number
  pass_percentage: number
  duration_seconds: number
  status: 'PASS' | 'FAIL' | 'WARNING' | 'RUNNING' | 'ERROR' | 'INCOMPLETE'
  thresholds: Record<string, number>
  metrics: Record<string, Metric>
  critical_failures: number
  execution_errors: number
  items: CaseResult[]
  page: number
  page_size: number
  total_items: number
}
type RunsResponse = { runs: RunSummary[]; next_cursor?: string | null }
type Props = {
  api: <T,>(path: string, init?: RequestInit) => Promise<T>
  running: boolean
  executionError: string
  runSummary: { experiment_id?: string | null; experiment_url?: string | null } | null
  onRun: () => void
}

const statusLabels: Record<string, string> = {
  PASS: 'PASS', FAIL: 'FAIL', WARNING: 'WARNING', RUNNING: 'RUNNING', ERROR: 'ERROR', INCOMPLETE: 'INCOMPLETE',
  passed: 'Passed', failed: 'Failed', warning: 'Warning', skipped: 'Skipped',
}
const metricKeys = ['correctness', 'faithfulness', 'answer_relevance', 'usefulness', 'context_precision', 'citation_validity']
const scorePercent = (value: number | null | undefined) => value == null ? 'N/A' : `${(value * 100).toFixed(1)}%`
const formatTime = (value?: string | null) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
const formatDuration = (value?: number | null) => value == null ? 'N/A' : value < 60 ? `${value.toFixed(1)}s` : `${Math.floor(value / 60)}m ${(value % 60).toFixed(0)}s`
const jsonText = (value: unknown) => typeof value === 'string' ? value : value == null ? 'Not available' : JSON.stringify(value, null, 2)
const humanize = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

export default function DatasetEvaluation({ api, running, executionError, runSummary, onRun }: Props) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [selectedRunId, setSelectedRunId] = useState('')
  const [baselineRunId, setBaselineRunId] = useState('')
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [baseline, setBaseline] = useState<RunDetail | null>(null)
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterCategory, setFilterCategory] = useState('all')
  const [filterMetric, setFilterMetric] = useState('all')
  const [sortBy, setSortBy] = useState('status')
  const [selectedCase, setSelectedCase] = useState<CaseResult | null>(null)
  const [loadingRuns, setLoadingRuns] = useState(true)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [loadError, setLoadError] = useState('')

  const loadRuns = useCallback(async () => {
    setLoadingRuns(true)
    setLoadError('')
    try {
      const response = await api<RunsResponse>('/api/v1/admin/evaluations/langfuse-hosted/runs?limit=50')
      setRuns(response.runs)
      setSelectedRunId((current) => current || response.runs[0]?.run_id || '')
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Evaluation runs could not be loaded.')
    } finally {
      setLoadingRuns(false)
    }
  }, [api])

  const loadDetail = useCallback(async (runId: string, targetPage = 1) => {
    if (!runId) return
    setLoadingDetail(true)
    setLoadError('')
    try {
      const response = await api<RunDetail>(`/api/v1/admin/evaluations/langfuse-hosted/runs/${encodeURIComponent(runId)}?page=${targetPage}&page_size=100`)
      setDetail(response)
      setPage(targetPage)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Evaluation details could not be loaded.')
      setDetail(null)
    } finally {
      setLoadingDetail(false)
    }
  }, [api])

  useEffect(() => { queueMicrotask(() => { void loadRuns() }) }, [loadRuns])
  useEffect(() => { if (selectedRunId) queueMicrotask(() => { void loadDetail(selectedRunId) }) }, [selectedRunId, loadDetail])
  useEffect(() => {
    if (!runSummary?.experiment_id) return
    queueMicrotask(() => {
      setSelectedRunId(runSummary.experiment_id!)
      void loadRuns()
    })
  }, [runSummary?.experiment_id, loadRuns])
  useEffect(() => {
    if (!baselineRunId) return
    let cancelled = false
    api<RunDetail>(`/api/v1/admin/evaluations/langfuse-hosted/runs/${encodeURIComponent(baselineRunId)}?page=1&page_size=100`)
      .then((result) => { if (!cancelled) setBaseline(result) })
      .catch(() => { if (!cancelled) setBaseline(null) })
    return () => { cancelled = true }
  }, [api, baselineRunId])

  const categories = useMemo(() => [...new Set(detail?.items.map((item) => item.category) ?? [])].sort(), [detail?.items])
  const filteredCases = useMemo(() => {
    if (!detail) return []
    const matching = detail.items.filter((item) => {
      const matchesQuery = `${item.case_id} ${item.question} ${item.category}`.toLowerCase().includes(query.toLowerCase())
      const matchesStatus = filterStatus === 'all' || item.status === filterStatus
      const matchesCategory = filterCategory === 'all' || item.category === filterCategory
      const metricValue = item.scores[filterMetric]?.value
      const matchesMetric = filterMetric === 'all' || (typeof metricValue === 'number' && metricValue < (detail.thresholds[filterMetric] ?? 0))
      return matchesQuery && matchesStatus && matchesCategory && matchesMetric
    })
    return [...matching].sort((left, right) => {
      if (sortBy === 'lowest') return minScore(left) - minScore(right)
      if (sortBy === 'category') return left.category.localeCompare(right.category)
      if (sortBy === 'latency') return (right.latency_seconds ?? -1) - (left.latency_seconds ?? -1)
      const order = { failed: 0, warning: 1, skipped: 2, passed: 3 }
      return order[left.status] - order[right.status]
    })
  }, [detail, filterCategory, filterMetric, filterStatus, query, sortBy])

  const status = running ? 'RUNNING' : executionError || loadError ? 'ERROR' : detail?.status ?? 'INCOMPLETE'
  const passed = detail?.passed_cases ?? 0
  const failed = detail?.failed_cases ?? 0
  const skipped = (detail?.skipped_cases ?? 0) + (detail?.warning_cases ?? 0)
  const durationsByCategory = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of detail?.items ?? []) if (item.status === 'failed') counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [detail?.items])

  const comparison = useMemo(() => {
    if (!detail || !baseline) return null
    return [...metricKeys, 'pass_percentage', 'duration_seconds'].map((key) => {
      const currentValue = key === 'pass_percentage' ? detail.pass_percentage : key === 'duration_seconds' ? detail.duration_seconds : detail.metrics[key]?.actual
      const baselineValue = key === 'pass_percentage' ? baseline.pass_percentage : key === 'duration_seconds' ? baseline.duration_seconds : baseline.metrics[key]?.actual
      return { key, current: currentValue ?? null, baseline: baselineValue ?? null, delta: currentValue == null || baselineValue == null ? null : currentValue - baselineValue }
    })
  }, [baseline, detail])

  return (
    <div className="evaluation-workspace">
      <div className="page-heading evaluation-heading">
        <div><span className="eyebrow">QUALITY ASSURANCE</span><h1>Dataset Evaluation</h1><p>Review quality, safety behavior, and evidence across hosted FRIIS test runs.</p></div>
        <div className="evaluation-actions">
          <button className="button secondary" onClick={() => void loadRuns()} disabled={loadingRuns}>↻ Refresh runs</button>
          <button className="button primary" onClick={onRun} disabled={running}>{running ? <><span className="spinner" /> Running dataset…</> : '▶ Run dataset'}</button>
        </div>
      </div>

      {loadError && <div className="alert error" role="alert">{loadError}<button onClick={() => setLoadError('')} aria-label="Dismiss error">×</button></div>}
      {loadingRuns && !detail && <div className="evaluation-state"><span className="spinner large" /><p>Loading evaluation history…</p></div>}
      {!loadingRuns && runs.length === 0 && !loadError && <div className="evaluation-state"><strong>No hosted evaluation runs yet</strong><p>Run the configured Langfuse dataset to create the first result set.</p><button className="button primary" onClick={onRun} disabled={running}>Run dataset</button></div>}

      {(detail || running || executionError || loadError) && <>
        <section className={`evaluation-status-banner status-${status.toLowerCase()}`} aria-live="polite">
          <div className="status-orb">{status === 'PASS' ? '✓' : status === 'RUNNING' ? <span className="spinner" /> : status === 'WARNING' ? '!' : status === 'FAIL' || status === 'ERROR' ? '×' : '…'}</div>
          <div className="evaluation-status-copy"><span className="eyebrow">OVERALL EVALUATION</span><h2>{statusLabels[status]}</h2><p>{executionError || (status === 'ERROR' ? loadError : statusExplanation(status, detail))}</p></div>
          <div className="evaluation-status-controls">
            <label>Current run<select aria-label="Current evaluation run" value={selectedRunId} onChange={(event) => setSelectedRunId(event.target.value)}>{runs.map((run) => <option key={run.run_id} value={run.run_id}>{run.run_name} · {formatTime(run.evaluated_at)}</option>)}</select></label>
            <label>Baseline<select aria-label="Baseline evaluation run" value={baselineRunId} onChange={(event) => setBaselineRunId(event.target.value)}><option value="">No baseline</option>{runs.filter((run) => run.run_id !== selectedRunId).map((run) => <option key={run.run_id} value={run.run_id}>{run.run_name} · {formatTime(run.evaluated_at)}</option>)}</select></label>
          </div>
        </section>

        {detail && <>
          <div className="evaluation-meta-grid">
            <Meta label="Dataset" value={detail.dataset_name} />
            <Meta label="Run ID" value={detail.run_id} mono />
            <Meta label="Evaluated" value={formatTime(detail.evaluated_at)} />
            <Meta label="Cases evaluated" value={`${detail.evaluated_cases} / ${detail.total_cases}`} />
            <Meta label="Passed · failed · skipped" value={`${passed} · ${failed} · ${skipped}`} />
            <Meta label="Pass percentage" value={`${detail.pass_percentage.toFixed(1)}%`} />
            <Meta label="Duration" value={formatDuration(detail.duration_seconds)} />
            <Meta label="Model / prompt" value={`${detail.model_version ?? 'N/A'} / ${detail.prompt_version ? `v${detail.prompt_version}` : 'N/A'}`} />
          </div>

          {loadingDetail && <div className="detail-refresh" role="status"><span className="spinner" /> Refreshing case results…</div>}

          <section className="evaluation-section" aria-labelledby="metric-heading">
            <div className="evaluation-section-heading"><div><span className="eyebrow">QUALITY THRESHOLDS</span><h2 id="metric-heading">Metric scorecards</h2></div><span>Each mandatory metric must meet its threshold for PASS.</span></div>
            <div className="evaluation-metric-grid">{metricKeys.map((key) => <MetricCard key={key} name={key} metric={detail.metrics[key]} baseline={baseline?.metrics[key]?.actual ?? null} />)}</div>
          </section>

          <section className="evaluation-section evaluation-visuals">
            <div className="evaluation-section-heading"><div><span className="eyebrow">RUN PROFILE</span><h2>What changed in this run</h2></div><span>Built from recorded Langfuse item outputs and scores.</span></div>
            <div className="evaluation-chart-grid">
              <div className="evaluation-chart-card"><h3>Case outcomes</h3><OutcomeChart passed={passed} failed={failed} skipped={skipped} total={detail.total_cases} /></div>
              <div className="evaluation-chart-card"><h3>Failures by category</h3>{durationsByCategory.length ? durationsByCategory.map(([category, count]) => <HorizontalBar key={category} label={category} value={count} max={Math.max(...durationsByCategory.map((entry) => entry[1]))} />) : <p className="chart-empty">No failed cases in this run.</p>}</div>
              <div className="evaluation-chart-card"><h3>Score distribution</h3><div className="distribution-bars">{metricKeys.filter((key) => detail.metrics[key]?.actual != null).map((key) => <div key={key} className="distribution-column"><span style={{ height: `${Math.max(4, (detail.metrics[key].actual ?? 0) * 100)}%` }} /><small>{detail.metrics[key].label.split(' ')[0]}</small></div>)}</div><p className="chart-caption">Mean score across available item evaluations</p></div>
              <div className="evaluation-chart-card"><h3>Baseline comparison</h3>{comparison ? <div className="comparison-list">{comparison.map((entry) => <div key={entry.key}><span>{entry.key === 'pass_percentage' ? 'Pass rate' : entry.key === 'duration_seconds' ? 'Latency' : detail.metrics[entry.key]?.label ?? humanize(entry.key)}</span><strong className={deltaClass(entry.delta, entry.key === 'duration_seconds')}>{formatDelta(entry.delta, entry.key === 'duration_seconds')}</strong></div>)}</div> : <p className="chart-empty">Choose a baseline run to compare scores and latency.</p>}</div>
            </div>
          </section>

          <section className="evaluation-section" aria-labelledby="cases-heading">
            <div className="evaluation-section-heading"><div><span className="eyebrow">CASE REVIEW</span><h2 id="cases-heading">Test case results</h2></div><span>{filteredCases.length} shown · {detail.total_items} total</span></div>
            <div className="case-filters">
              <input aria-label="Search test cases" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search cases or questions…" />
              <select aria-label="Filter by case status" value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}><option value="all">All statuses</option><option value="passed">Passed</option><option value="failed">Failed</option><option value="warning">Warnings</option><option value="skipped">Skipped</option></select>
              <select aria-label="Filter by category" value={filterCategory} onChange={(event) => setFilterCategory(event.target.value)}><option value="all">All categories</option>{categories.map((category) => <option key={category}>{category}</option>)}</select>
              <select aria-label="Filter by metric" value={filterMetric} onChange={(event) => setFilterMetric(event.target.value)}><option value="all">All metrics</option>{metricKeys.map((key) => <option key={key} value={key}>{detail.metrics[key]?.label ?? humanize(key)} below threshold</option>)}</select>
              <select aria-label="Sort test cases" value={sortBy} onChange={(event) => setSortBy(event.target.value)}><option value="status">Sort: status</option><option value="lowest">Sort: lowest score</option><option value="category">Sort: category</option><option value="latency">Sort: latency</option></select>
            </div>
            <div className="table-card evaluation-case-table"><div className="table-scroll"><table><thead><tr><th>Case</th><th>Question</th><th>Category / intent</th><th>Correctness</th><th>Faithfulness</th><th>Relevance</th><th>Usefulness</th><th>Citation validity</th><th>Latency</th><th>Status</th></tr></thead><tbody>
              {filteredCases.map((item) => <tr key={item.case_id} className={`evaluation-row ${item.status}`} onClick={() => setSelectedCase(item)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedCase(item) } }} aria-label={`Inspect ${item.case_id}`}><td><strong>{item.case_id}</strong>{item.critical && <small className="critical-tag">CRITICAL</small>}</td><td className="case-question-cell">{item.question}</td><td>{item.category}</td>{['correctness','faithfulness','answer_relevance','usefulness','citation_validity'].map((metric) => <td key={metric}>{scorePercent(typeof item.scores[metric]?.value === 'number' ? item.scores[metric].value as number : null)}</td>)}<td>{formatDuration(item.latency_seconds)}</td><td><StatusBadge status={item.status} /></td></tr>)}
              {!filteredCases.length && <tr><td colSpan={10} className="empty-cell">No cases match these filters.</td></tr>}
            </tbody></table></div></div>
            {detail.total_items > detail.page_size && <div className="case-pagination"><span>Page {page} of {Math.ceil(detail.total_items / detail.page_size)}</span><button className="button secondary" disabled={page <= 1 || loadingDetail} onClick={() => void loadDetail(detail.run_id, page - 1)}>Previous</button><button className="button secondary" disabled={page * detail.page_size >= detail.total_items || loadingDetail} onClick={() => void loadDetail(detail.run_id, page + 1)}>Next</button></div>}
          </section>
        </>}
      </>}

      {selectedCase && <CaseDrawer item={selectedCase} onClose={() => setSelectedCase(null)} />}
      {loadingRuns && runs.length > 0 && <div className="detail-refresh" role="status"><span className="spinner" /> Loading run history…</div>}
      <p className="evaluation-note">N/A metrics are excluded from averages and block a PASS while required. Full retrieval context and stage-level latency are not exposed by the current query API.</p>
    </div>
  )
}

function statusExplanation(status: string, detail: RunDetail | null) {
  if (status === 'RUNNING') return 'Dataset items are being submitted and evaluated. Completion does not imply a passing result.'
  if (status === 'ERROR') return 'The evaluation execution failed before producing a complete result.'
  if (!detail) return 'Waiting for a completed run.'
  if (status === 'PASS') return 'All mandatory metrics met their thresholds and no critical cases failed.'
  if (status === 'FAIL') return `${detail.critical_failures} critical failures and/or metric thresholds below target.`
  if (status === 'INCOMPLETE') return `${detail.execution_errors} item executions are unresolved. This run cannot pass.`
  return 'The run completed with unavailable metrics or non-blocking case warnings. It is not a PASS.'
}

function minScore(item: CaseResult) {
  const values = Object.values(item.scores).map((score) => score.value).filter((value): value is number => typeof value === 'number')
  return values.length ? Math.min(...values) : Number.POSITIVE_INFINITY
}

function formatDelta(value: number | null, isLatency = false) {
  if (value == null) return 'N/A'
  const amount = isLatency ? value : value * 100
  return `${amount > 0 ? '+' : ''}${amount.toFixed(1)}${isLatency ? 's' : ' pp'}`
}

function deltaClass(value: number | null, lowerIsBetter = false) {
  if (value == null || value === 0) return 'neutral'
  return (value > 0) !== lowerIsBetter ? 'improving' : 'regressing'
}

function Meta({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <article className="evaluation-meta-card"><span>{label}</span><strong className={mono ? 'mono' : ''} title={value}>{value}</strong></article>
}

function MetricCard({ name, metric, baseline }: { name: string; metric?: Metric; baseline: number | null }) {
  const actual = metric?.actual ?? null
  const threshold = metric?.threshold ?? 0
  const delta = actual == null || baseline == null ? null : actual - baseline
  const percent = actual == null ? 0 : Math.min(100, Math.max(0, actual * 100))
  return <article className={`evaluation-metric-card metric-${metric?.status ?? 'na'}`}>
    <div className="metric-card-head"><span>{metric?.label ?? humanize(name)}</span><StatusBadge status={metric?.status ?? 'na'} /></div>
    <strong className="metric-score">{scorePercent(actual)}</strong>
    <div className="metric-track" aria-label={`${metric?.label ?? name}: actual ${scorePercent(actual)}, threshold ${scorePercent(threshold)}`}><span className="metric-fill" style={{ width: `${percent}%` }} /><i className="metric-threshold-marker" style={{ left: `${threshold * 100}%` }} /></div>
    <div className="metric-card-foot"><span>Required {scorePercent(threshold)}</span><span>{metric?.sample_count ?? 0} scored</span></div>
    <div className={`metric-delta ${deltaClass(delta)}`}>vs baseline {delta == null ? 'N/A' : formatDelta(delta)}</div>
    {metric?.status === 'na' && <p className="metric-na-note">Not exposed by the current evaluation response. N/A is not counted as a pass.</p>}
  </article>
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`evaluation-badge badge-${status.toLowerCase()}`}>{statusLabels[status] ?? status}</span>
}

function OutcomeChart({ passed, failed, skipped, total }: { passed: number; failed: number; skipped: number; total: number }) {
  const safeTotal = total || 1
  const passAngle = passed / safeTotal * 360
  const failAngle = failed / safeTotal * 360
  return <div className="outcome-chart-wrap"><svg viewBox="0 0 120 120" role="img" aria-label={`${passed} passed, ${failed} failed, ${skipped} warning or skipped out of ${total}`}><circle cx="60" cy="60" r="45" fill="none" stroke="#e8edf2" strokeWidth="14"/><circle cx="60" cy="60" r="45" fill="none" stroke="#257a59" strokeWidth="14" strokeDasharray={`${passAngle * 0.785} 283`} transform="rotate(-90 60 60)"/><circle cx="60" cy="60" r="45" fill="none" stroke="#bd4b49" strokeWidth="14" strokeDasharray={`${failAngle * 0.785} 283`} strokeDashoffset={`${-passAngle * 0.785}`} transform="rotate(-90 60 60)"/><text x="60" y="56" textAnchor="middle">{total}</text><text x="60" y="72" textAnchor="middle" className="outcome-center-label">cases</text></svg><div className="outcome-legend"><span><i className="legend-pass"/>Passed <b>{passed}</b></span><span><i className="legend-fail"/>Failed <b>{failed}</b></span><span><i className="legend-skip"/>Warning / skipped <b>{skipped}</b></span></div></div>
}

function HorizontalBar({ label, value, max }: { label: string; value: number; max: number }) {
  return <div className="category-bar"><div><span>{label}</span><b>{value}</b></div><i><em style={{ width: `${Math.max(3, value / max * 100)}%` }} /></i></div>
}

function CaseDrawer({ item, onClose }: { item: CaseResult; onClose: () => void }) {
  return <div className="evaluation-drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="evaluation-drawer" role="dialog" aria-modal="true" aria-labelledby="case-drawer-title">
      <div className="evaluation-drawer-header"><div><span className="eyebrow">TEST CASE · {item.category}</span><h2 id="case-drawer-title">{item.case_id}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close case details">×</button></div>
      <div className="evaluation-drawer-body">
        <div className="drawer-status-row"><StatusBadge status={item.status} />{item.critical && <span className="critical-tag">CRITICAL CASE</span>}</div>
        <DetailBlock title="Input / question"><p>{item.question || 'No question was recorded.'}</p></DetailBlock>
        <DetailBlock title="Expected behavior">{item.expected_behavior.length ? <ul>{item.expected_behavior.map((fact, index) => <li key={index}>{String(fact)}</li>)}</ul> : <p>Not supplied.</p>}</DetailBlock>
        <DetailBlock title="Expected facts"><pre>{jsonText(item.expected_facts)}</pre></DetailBlock>
        <DetailBlock title="Actual answer"><p>{item.actual_answer || 'No generated answer was returned.'}</p></DetailBlock>
        <DetailBlock title="Failure reason"><p>{item.failure_reason || 'No failure reason was recorded.'}</p><small>Origin: {item.failure_origin}</small>{item.error_type && <small>Error type: {item.error_type}{item.http_status ? ` · HTTP ${item.http_status}` : ''}</small>}</DetailBlock>
        <DetailBlock title="Retrieved evidence">{item.evidence.length ? item.evidence.map((citation, index) => <article className="citation-evidence" key={`${String(citation.source_id)}-${index}`}><strong>{String(citation.source_title ?? citation.record_reference ?? 'Evidence')}</strong><p>{String(citation.excerpt ?? 'No excerpt was exposed.')}</p><small>{String(citation.record_reference ?? citation.section ?? 'Reference unavailable')}</small></article>) : <p>No citations were returned by this API response.</p>}</DetailBlock>
        <DetailBlock title="Citation validation">{item.citation_results.length ? <ul>{item.citation_results.map((check, index) => <li key={`${check.reference}-${index}`}><StatusBadge status={check.status} /> <span>{check.reference}: {check.reason}</span></li>)}</ul> : <p>No expected citation checks were recorded.</p>}</DetailBlock>
        <DetailBlock title="Evaluator scores and feedback"><div className="drawer-score-grid">{Object.entries(item.scores).map(([name, score]) => <div key={name}><span>{humanize(name)}</span><b>{typeof score.value === 'number' ? scorePercent(score.value) : String(score.value)}</b>{score.comment && <small>{score.comment}</small>}</div>)}</div>{!Object.keys(item.scores).length && <p>Evaluator scores are unavailable for this case.</p>}</DetailBlock>
        <DetailBlock title="Latency"><ul><li>Total: {formatDuration(item.latency_seconds)}</li><li>Retrieval: {formatDuration(item.retrieval_latency_seconds)}</li><li>Synthesis: {formatDuration(item.synthesis_latency_seconds)}</li></ul></DetailBlock>
        {item.limitations.length > 0 && <DetailBlock title="Limitations"><ul>{item.limitations.map((limitation, index) => <li key={index}>{String(limitation)}</li>)}</ul></DetailBlock>}
        {item.trace_url && <a className="button primary full trace-action" href={item.trace_url} target="_blank" rel="noreferrer">View trace in Langfuse ↗</a>}
      </div>
    </aside>
  </div>
}

function DetailBlock({ title, children }: { title: string; children: ReactNode }) {
  return <section className="case-detail-block"><h3>{title}</h3>{children}</section>
}
