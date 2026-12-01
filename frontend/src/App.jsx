import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

const API = 'http://127.0.0.1:8000/api'
const EMPTY = []
const request = async (path, options) => {
  const response = await fetch(`${API}${path}`, options)
  const body = await response.json()
  if (!response.ok) {
    const detail = Array.isArray(body.detail)
      ? body.detail.map((item) => `${item.loc?.at(-1) || 'Field'}: ${item.msg}`).join('. ')
      : body.detail
    throw new Error(detail || `Request failed (${response.status})`)
  }
  return body
}
const friendlyError = (error) => {
  if (error instanceof TypeError) return 'Could not reach the crop data service. Check that the backend is running and try again.'
  if (/combination is not present/i.test(error.message)) return 'That crop, season, state and district combination is not available in the dataset. Check your selections.'
  return error.message || 'The request could not be completed. Please check your selections and try again.'
}
const number = (value, digits = 0) => Number(value).toLocaleString(undefined, { maximumFractionDigits: digits })
const query = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '' && value != null)).toString()
const navItems = [
  ['dashboard', 'Overview', '▦'], ['prediction', 'Yield prediction', '⌁'], ['advisory', 'Smart Advisory', '✳'], ['explorer', 'Crop explorer', '◫'],
  ['regional', 'Regional insights', '⌖'], ['model', 'Model insights', '⌘'], ['reports', 'Reports', '⇩'],
]

function IconMark() { return <div className="brand-mark"><span>F</span><i /></div> }
function Select({ label, value, onChange, options, placeholder = 'Select…', disabled = false, required = false }) {
  return <label className="field"><span>{label}</span><select value={value} disabled={disabled} required={required} onChange={(event) => onChange(event.target.value)}><option value="">{placeholder}</option>{options.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
}
function Metric({ label, value, detail, icon }) { return <article className="metric-card"><div className="metric-top"><span>{label}</span><b>{icon}</b></div><strong>{value}</strong><small>{detail}</small></article> }
function Panel({ title, eyebrow, action, children, className = '' }) { return <section className={`panel ${className}`}><header className="panel-head"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>{action}</header>{children}</section> }
function Empty({ children }) { return <div className="empty-state"><span>⌁</span><p>{children}</p></div> }
function LineChart({ data, series = [] }) {
  const years = [...new Set(data.map((row) => row.year_start))].sort((a, b) => a - b)
  if (!years.length) return <Empty>Choose filters to explore historical records.</Empty>
  const all = data.map((row) => Number(row.mean_yield)); const min = Math.min(...all); const max = Math.max(...all); const spread = max - min || 1
  const x = (i) => 48 + i * (620 / Math.max(years.length - 1, 1)); const y = (v) => 185 - ((v - min) / spread) * 140
  const colors = ['#547b56', '#d49b50', '#6c8ba1', '#9c8063', '#9a7b9f']
  const names = series.length ? series : [...new Set(data.map((row) => row.crop_name))]
  return <div className="chart-wrap"><div className="chart-legend">{names.map((name, i) => <span key={name}><i style={{ background: colors[i % colors.length] }} />{name}</span>)}</div><svg viewBox="0 0 700 230" role="img" aria-label="Historical average yield by year"><line x1="48" y1="185" x2="668" y2="185" stroke="#e8ebe4" />{years.map((year, i) => <text key={year} x={x(i)} y="214" textAnchor="middle">{year}</text>)}{names.map((name, si) => { const rows = years.map((year) => data.find((r) => r.year_start === year && r.crop_name === name)).filter(Boolean); return <g key={name}><polyline fill="none" stroke={colors[si % colors.length]} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={rows.map((r) => `${x(years.indexOf(r.year_start))},${y(Number(r.mean_yield))}`).join(' ')} />{rows.map((r) => <circle key={r.year_start} cx={x(years.indexOf(r.year_start))} cy={y(Number(r.mean_yield))} r="3.5" fill={colors[si % colors.length]} />)}</g>})}</svg><div className="axis-note">Average yield · kg per hectare</div></div>
}
function DataTable({ rows }) { return <div className="table-scroll"><table><thead><tr><th>Year</th><th>Crop</th><th>Mean yield</th><th>Records</th></tr></thead><tbody>{rows.map((row, index) => <tr key={`${row.year_start}-${row.crop_name}-${index}`}><td>{row.year_start}</td><td>{row.crop_name}</td><td>{number(row.mean_yield, 1)} kg/ha</td><td>{number(row.records)}</td></tr>)}</tbody></table></div> }

function App() {
  const [page, setPage] = useState('dashboard')
  const [overview, setOverview] = useState(null); const [options, setOptions] = useState(null); const [model, setModel] = useState(null)
  const [apiError, setApiError] = useState(''); const [state, setState] = useState(''); const [district, setDistrict] = useState(''); const [season, setSeason] = useState(''); const [crop, setCrop] = useState(''); const [category, setCategory] = useState(''); const [area, setArea] = useState(''); const [year, setYear] = useState('')
  const [comparisonCrops, setComparisonCrops] = useState([]); const [history, setHistory] = useState([]); const [historyQuery, setHistoryQuery] = useState(null); const [prediction, setPrediction] = useState(null); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('')
  const [districtLoading, setDistrictLoading] = useState(false); const districtRequestId = useRef(0)
  const predictionRequestId = useRef(0)
  const [coverage, setCoverage] = useState([]); const [coverageQuery, setCoverageQuery] = useState(null)
  const [advisoryData, setAdvisoryData] = useState(null); const [advisoryQuery, setAdvisoryQuery] = useState(null)
  const [regionalData, setRegionalData] = useState(null); const [regionalQuery, setRegionalQuery] = useState(null)
  useEffect(() => { Promise.all([request('/overview'), request('/options'), request('/model-info')]).then(([o, opts, m]) => { setOverview(o); setOptions(opts); setModel(m); setYear(String(o.year_range[1])) }).catch((error) => setApiError(error.message)) }, [])
  useEffect(() => {
    if (!state) return undefined
    const requestId = ++districtRequestId.current
    let active = true
    request(`/options?${query({ state_name: state })}`)
      .then((result) => { if (active && requestId === districtRequestId.current) setOptions((old) => ({ ...old, districts: result.districts })) })
      .catch((error) => { if (active && requestId === districtRequestId.current) setNotice(friendlyError(error)) })
      .finally(() => { if (active && requestId === districtRequestId.current) setDistrictLoading(false) })
    return () => { active = false }
  }, [state])
  const seasons = options?.seasons || EMPTY; const crops = options?.crops || EMPTY; const categories = options?.categories || EMPTY; const states = options?.states || EMPTY; const districts = options?.districts || EMPTY
  const filteredCrops = useMemo(() => category ? (options?.crops_by_category?.[category] || []) : crops, [category, options, crops])
  const activeTitle = navItems.find(([key]) => key === page)?.[1] || 'Overview'
  async function loadHistory(mode = 'trend') {
    if (!state || !district || !(mode === 'trend' ? crop : comparisonCrops.length)) { setNotice('Choose a state, district, and crop to load historical records.'); return }
    setBusy(true); setNotice('')
    setHistory([]); setHistoryQuery(null)
    try {
      const params = mode === 'trend' ? { state_name: state, district_name: district, crop_name: crop, season } : { state_name: state, district_name: district, crop_names: comparisonCrops, season }
      const qs = new URLSearchParams(); Object.entries(params).forEach(([k, v]) => Array.isArray(v) ? v.forEach((x) => qs.append(k, x)) : v && qs.set(k, v))
      const result = await request(`/historical/${mode === 'trend' ? 'trend' : 'comparison'}?${qs}`)
      setHistory(result.data.map((row) => ({ ...row, crop_name: row.crop_name || result.crop_name })))
      setHistoryQuery({ mode, state, district, season, crop, crops: [...comparisonCrops] })
      setNotice(`${result.data.length} historical year and crop records loaded.`)
    } catch (error) { setHistory([]); setNotice(friendlyError(error)) } finally { setBusy(false) }
  }
  async function runPrediction(event) {
    event.preventDefault()
    if (!state || !district || !season || !category || !crop || !year || !area || districtLoading) { setNotice('Complete every prediction field, including a district that has finished loading.'); return }
    const requestId = ++predictionRequestId.current
    const payload = { state_name: state, district_name: district, season, crop_category: category, crop_name: crop, year_start: Number(year), area: Number(area) }
    setBusy(true); setNotice(''); setPrediction(null)
    try { const result = await request('/predict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); if (requestId === predictionRequestId.current) setPrediction(result) } catch (error) { if (requestId === predictionRequestId.current) setNotice(friendlyError(error)) } finally { setBusy(false) }
  }
  async function loadCoverage() { setBusy(true); try { const params = query({ state_name: state, district_name: district, crop_name: crop, season, min_records: 3 }); const result = await request(`/coverage?${params}`); setCoverage(result.combinations); setCoverageQuery({ state, district, crop, season }); setNotice(`${result.combinations.length} combinations have fewer than ${result.min_records} records.`) } catch (error) { setNotice(friendlyError(error)) } finally { setBusy(false) } }
  async function loadAdvisory() {
    if (!state || !district || !season || districtLoading) { setNotice('Select a state, district, and season before requesting the historical advisory.'); return }
    setBusy(true); setNotice(''); setAdvisoryData(null); setAdvisoryQuery(null)
    try {
      const result = await request(`/advisory?${query({ state_name: state, district_name: district, season })}`)
      setAdvisoryData(result); setAdvisoryQuery({ state, district, season })
    } catch (error) { setNotice(friendlyError(error)) } finally { setBusy(false) }
  }
  async function loadRegionalComparison() {
    if (!state || !crop) { setNotice('Choose a state and crop to compare district history.'); return }
    setBusy(true); setNotice(''); setRegionalData(null); setRegionalQuery(null)
    try {
      const result = await request(`/regional/comparison?${query({ state_name: state, crop_name: crop, season })}`)
      setRegionalData(result); setRegionalQuery({ state, crop, season })
    } catch (error) { setNotice(friendlyError(error)) } finally { setBusy(false) }
  }
  const historyIsCurrent = Boolean(historyQuery && historyQuery.state === state && historyQuery.district === district && historyQuery.season === season && (page === 'explorer' ? historyQuery.mode === 'comparison' : page === 'reports' ? ['trend', 'comparison'].includes(historyQuery.mode) : historyQuery.mode === 'trend') && (historyQuery.mode === 'comparison' ? JSON.stringify(historyQuery.crops) === JSON.stringify(comparisonCrops) : historyQuery.crop === crop))
  const advisoryIsCurrent = Boolean(advisoryQuery && advisoryQuery.state === state && advisoryQuery.district === district && advisoryQuery.season === season)
  const regionalIsCurrent = Boolean(regionalQuery && regionalQuery.state === state && regionalQuery.crop === crop && regionalQuery.season === season)
  const coverageIsCurrent = Boolean(coverageQuery && coverageQuery.state === state && coverageQuery.district === district && coverageQuery.crop === crop && coverageQuery.season === season)
  const visibleHistory = historyIsCurrent ? history : []
  function exportCsv() { if (!historyIsCurrent || !visibleHistory.length) return setNotice('Load records for the current filters before exporting.'); const cols = ['year_start', 'crop_name', 'mean_yield', 'records']; const csv = [cols.join(','), ...visibleHistory.map((row) => cols.map((c) => JSON.stringify(row[c] ?? '')).join(','))].join('\n'); const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); link.download = 'crop-yield-history.csv'; link.click(); URL.revokeObjectURL(link.href) }
  const invalidatePrediction = () => { predictionRequestId.current += 1; setPrediction(null) }
  const changeState = (value) => { setDistrict(''); setDistrictLoading(Boolean(value)); setOptions((old) => ({ ...old, districts: [] })); setState(value); invalidatePrediction() }
  const changeDistrict = (value) => { setDistrict(value); invalidatePrediction() }
  const changeSeason = (value) => { setSeason(value); invalidatePrediction() }
  const changeCrop = (value) => { setCrop(value); invalidatePrediction() }
  const changeCategory = (value) => { setCategory(value); setCrop(''); invalidatePrediction() }
  const changeYear = (value) => { setYear(value); invalidatePrediction() }
  const changeArea = (value) => { setArea(value); invalidatePrediction() }
  const filters = <div className="filters"><Select label="State" value={state} onChange={changeState} options={states} /><Select label="District" value={district} onChange={changeDistrict} options={districts} disabled={!state || districtLoading} placeholder={districtLoading ? 'Loading districts…' : 'Select…'} /><Select label="Season" value={season} onChange={changeSeason} options={seasons} placeholder="All seasons" /></div>
  const historyRows = visibleHistory
  const yearOutsideRange = year !== '' && (Number(year) < 2013 || Number(year) > 2024)
  const estimatedProductionKg = prediction ? prediction.predicted_yield_kg_per_hectare * prediction.features.area : 0
  return <div className="app-shell"><aside className="sidebar"><div className="brand"><IconMark /><div><strong>Fieldnote</strong><small>AGRICULTURAL INTELLIGENCE</small></div></div><div className="workspace-label">WORKSPACE</div><nav>{navItems.map(([key, label, icon]) => <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} onClick={() => { setPage(key); setNotice('') }}><span className="nav-icon">{icon}</span>{label}{key === 'prediction' && <i className="nav-dot" />}</button>)}</nav><div className="sidebar-bottom"><div className="connection"><i className={overview ? 'online' : ''} /><span>{overview ? 'API connected' : 'Connecting to API'}</span></div><small>Crop Yield Estimation<br />Data through {overview?.year_range?.[1] || '—'}</small></div></aside>
    <main className="main-area"><header className="topbar"><div className="crumb"><span>Fieldnote</span><b>/</b>{activeTitle}</div><div className="top-meta"><span className="live-dot" /> LIVE DATA <span className="top-divider" /> INDIA</div></header><div className="page-content"><div className="page-heading"><div><span className="eyebrow">FIELDNOTE / {page.toUpperCase()}</span><h1>{page === 'dashboard' ? 'Know your growing landscape.' : activeTitle}</h1><p>{page === 'dashboard' ? 'A clear view of crop yield patterns across India, grounded in the records.' : page === 'prediction' ? 'Estimate yield using the fitted model and valid combinations from the source dataset.' : 'Explore observed crop yield records from the connected dataset.'}</p></div><div className="data-tag"><span className="live-dot" /> Dataset · {overview ? `${number(overview.rows)} rows` : 'Loading'}</div></div>
    {apiError && <div className="alert error"><b>Could not connect to the API.</b> {apiError} <span>Confirm the backend is running at 127.0.0.1:8000.</span></div>}
    {notice && <div className="alert"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    {page === 'dashboard' && <><div className="metric-grid">{overview ? <><Metric label="Agricultural records" value={number(overview.rows)} detail="Rows in cleaned dataset" icon="▤" /><Metric label="States & territories" value={number(overview.states)} detail={`${number(overview.districts)} districts represented`} icon="⌖" /><Metric label="Crops tracked" value={number(overview.crops)} detail={`${overview.categories} crop categories`} icon="❋" /><Metric label="Coverage window" value={`${overview.year_range[0]}–${overview.year_range[1]}`} detail={`${overview.seasons.length} recorded seasons`} icon="◷" /></> : <div className="loading">Loading dataset overview…</div>}</div><div className="dashboard-grid"><Panel title="Explore historical yield" eyebrow="DATA EXPLORER" action={<button className="text-button" onClick={() => setPage('explorer')}>Open explorer ↗</button>}><p className="panel-copy">Compare average yield over time for crops grown in a selected district.</p>{filters}<Select label="Crop" value={crop} onChange={changeCrop} options={crops} /><div className="panel-actions"><button className="button primary" disabled={busy} onClick={() => loadHistory('trend')}>Load trend</button><span className="subtle">Yield in kg per hectare</span></div>{historyRows.length > 0 && <LineChart data={historyRows} />}</Panel><Panel title="Model at a glance" eyebrow="MODEL PERFORMANCE" action={<button className="text-button" onClick={() => setPage('model')}>Model details ↗</button>}><div className="model-summary"><div className="model-glyph">✳</div><div><strong>{model?.selected_model || '—'}</strong><span>Yield estimator · test year {model?.test_year || '—'}</span></div><span className="model-badge">ACTIVE</span></div><div className="mini-metrics">{[['MAE', model?.metrics?.MAE], ['RMSE', model?.metrics?.RMSE], ['R²', model?.metrics?.R2]].map(([label, val]) => <div key={label}><small>{label}</small><strong>{val == null ? '—' : number(val, 2)}</strong></div>)}</div><div className="note-box">The cards show verified 2024 test metrics. A comparison artifact exists, but its evaluation split is unverified and is not presented as a direct comparison.</div></Panel></div><Panel title="Source & scope" eyebrow="DATASET NOTES"><div className="scope-row"><p>The connected dataset contains observed yields by year, location, crop, season, and cultivated area. Predictions are estimates; the model does not use production as an input.</p><span>2013 — 2024</span></div></Panel></>}
    {page === 'prediction' && <div className="two-column"><Panel title="Yield estimate" eyebrow="MODEL INFERENCE"><p className="panel-copy">Enter the crop context and area to request an estimate from the saved model.</p><form onSubmit={runPrediction}><div className="form-grid"><Select label="State" value={state} onChange={changeState} options={states} disabled={busy} required /><Select label="District" value={district} onChange={changeDistrict} options={districts} disabled={!state || districtLoading || busy} placeholder={districtLoading ? 'Loading districts' : 'Choose district'} required /><Select label="Season" value={season} onChange={changeSeason} options={seasons} disabled={busy} required /><Select label="Crop category" value={category} onChange={changeCategory} options={categories} disabled={busy} required /><Select label="Crop" value={crop} onChange={changeCrop} options={filteredCrops} disabled={!category || busy} required /><label className="field"><span>Year</span><input type="number" min="1900" max="2100" value={year} onChange={(e) => changeYear(e.target.value)} disabled={busy} required />{yearOutsideRange && <small className="field-warning" role="status">Outside the 2013 to 2024 dataset range. This estimate is an extrapolation, not a validated forecast.</small>}</label><label className="field wide"><span>Cultivated area (hectares)</span><input type="number" min="0.0001" step="any" placeholder="e.g. 2.5" value={area} onChange={(e) => changeArea(e.target.value)} disabled={busy} required /></label></div><button className="button primary" disabled={busy || !options || districtLoading}>{busy ? 'Working…' : 'Estimate yield'} <span>→</span></button></form>{prediction && <div className="prediction-result"><span className="eyebrow">MODEL ESTIMATE</span><strong>{number(prediction.predicted_yield_kg_per_hectare, 1)} <small>kg / ha</small></strong><p>Predicted yield per hectare for {prediction.features.crop_name}, {prediction.features.district_name}. This is a model estimate, not a guaranteed outcome.</p><div>Area supplied: {number(prediction.features.area, 2)} ha · {prediction.features.year_start}</div><div className="production-estimate"><span>Estimated production</span><strong>{number(estimatedProductionKg, 2)} kg</strong><strong>{number(estimatedProductionKg / 1000, 3)} tonnes</strong><small>Calculated from predicted yield times cultivated area; this is not actual harvested production.</small></div></div>}</Panel><aside className="side-stack"><Panel title="What goes into this estimate" eyebrow="MODEL INPUTS"><ul className="input-list">{(model?.features || []).map((feature) => <li key={feature}><span>{feature.replaceAll('_', ' ')}</span><i>Included</i></li>)}</ul><div className="note-box">The fitted pipeline uses categorical location and crop fields plus year and area. No production value is required.</div></Panel><div className="callout"><span>ⓘ</span><p>The backend validates the selected crop and location against combinations present in the dataset.</p></div></aside></div>}
    {page === 'advisory' && <>
      <Panel title="Historical crop shortlist" eyebrow="SMART ADVISORY">
        <p className="panel-copy">Compare crops using their observed yield history for this location and season.</p>
        <div className="filters">
          <Select label="State" value={state} onChange={changeState} options={states} required />
          <Select label="District" value={district} onChange={changeDistrict} options={districts} disabled={!state || districtLoading} placeholder={districtLoading ? 'Loading districts' : 'Choose district'} required />
          <Select label="Season" value={season} onChange={changeSeason} options={seasons} required />
        </div>
        <button className="button primary" onClick={loadAdvisory} disabled={busy || districtLoading || !options}>{busy ? 'Analysing history…' : 'Analyse historical crops'}</button>
        {advisoryData && !advisoryIsCurrent && <div className="note-box">Filters changed. Run the analysis again to see results for the current selection.</div>}
        {advisoryIsCurrent && advisoryData && <>
          <div className="advisory-context">{advisoryData.eligible_crops} crops met the minimum of {advisoryData.analysis.min_records} records across {advisoryData.analysis.min_years} years. {advisoryData.insufficient_crops} other crops did not meet both thresholds. {advisoryData.eligible_crops === 1 && 'A relative score is not calculated with only one eligible crop.'}</div>
          {advisoryData.shortlist.length ? <div className="advisory-grid">{advisoryData.shortlist.map((item) => <article className="advisory-card" key={item.crop_name}>
            <div className="advisory-card-head"><div><span className="eyebrow">HISTORICAL SHORTLIST</span><h3>{item.crop_name}</h3></div><div className="score-pill">{item.advisory_score == null ? 'n/a' : number(item.advisory_score, 1)}<small>{advisoryData.eligible_crops > 1 ? 'relative score' : 'no peer score'}</small></div></div>
            <div className="advisory-stats"><div><small>Historical mean</small><strong>{number(item.historical_average_yield, 1)} kg/ha</strong></div><div><small>Recent mean</small><strong>{number(item.recent_average_yield, 1)} kg/ha</strong></div><div><small>Trend</small><strong>{item.trend_pct_per_year == null ? 'Not available' : `${number(item.trend_pct_per_year, 1)}% / year`}</strong></div><div><small>Year-to-year CV</small><strong>{item.variability_cv_pct == null ? 'Not available' : `${number(item.variability_cv_pct, 1)}% · ${item.stability}`}</strong></div><div><small>Records / years</small><strong>{number(item.records)} / {item.years_available} ({item.year_range[0]} to {item.year_range[1]})</strong></div><div><small>Best / worst year</small><strong>{item.best_year} / {item.worst_year}</strong></div></div>
            <ul className="reason-list">{item.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          </article>)}</div> : <Empty>{advisoryData.message || 'No crops met the historical record thresholds for this selection.'}</Empty>}
          <div className="note-box">Decision support based only on observed yield history. Recent means use the last three observed years; recent change compares with the preceding available observed years. Scores are relative within this location and season: recent change (30%), long-run trend (30%), lower yield variability (25%), and record/year coverage (15%). Stability bands use annual mean yield CV: at most 25% is lower variation, 25–50% moderate, and above 50% higher variation. This is not a definitive planting recommendation and does not account for weather, soil, irrigation, inputs, pests, prices, or profitability. {advisoryData.analysis.score_note}</div>
        </>}
      </Panel>
    </>}
    {page === 'explorer' && <><Panel title="Historical crop comparison" eyebrow="OBSERVED YIELDS"><p className="panel-copy">Annual mean yield grouped from dataset records. Choose up to several crops to compare.</p>{filters}<div className="crop-select"><span className="field-title">Crops to compare</span><div className="chip-list">{crops.map((name) => <button key={name} className={`chip ${comparisonCrops.includes(name) ? 'selected' : ''}`} onClick={() => setComparisonCrops((old) => old.includes(name) ? old.filter((x) => x !== name) : [...old, name])}>{comparisonCrops.includes(name) ? '✓ ' : '+ '}{name}</button>)}</div></div><div className="panel-actions"><button className="button primary" disabled={busy} onClick={() => loadHistory('comparison')}>{busy ? 'Loading…' : 'Compare crops'}</button><button className="button secondary" onClick={exportCsv} disabled={!historyIsCurrent || !historyRows.length}>Export CSV ↓</button></div>{historyRows.length > 0 && <><LineChart data={historyRows} series={comparisonCrops} /><DataTable rows={historyRows} /></>}</Panel><div className="footnote">Yield values are arithmetic means of observed records, grouped by year and crop using the backend historical comparison endpoint.</div></>}
    {page === 'regional' && <><Panel title="Regional yield records" eyebrow="LOCATION EXPLORER"><p className="panel-copy">Select a state and district to load crop-level historical yield or inspect combinations with limited records.</p>{filters}<Select label="Crop" value={crop} onChange={setCrop} options={crops} placeholder="Choose crop for trend" /><div className="panel-actions"><button className="button primary" onClick={() => loadHistory('trend')} disabled={busy}>Load regional trend</button><button className="button secondary" onClick={loadCoverage} disabled={busy}>Check sparse records</button></div>{historyRows.length > 0 && <><LineChart data={historyRows} /><DataTable rows={historyRows} /></>}</Panel><Panel title="Compare districts across the state" eyebrow="REGIONAL COMPARISON">
        <p className="panel-copy">Compare this crop across districts using recent averages from the selected season. Rows require at least 8 records across 4 years. Trend direction uses a linear slope relative to the historical mean; rising or declining means more than 1% per year.</p>
        <div className="filters"><Select label="State" value={state} onChange={changeState} options={states} required /><Select label="Crop" value={crop} onChange={changeCrop} options={crops} required /><Select label="Season" value={season} onChange={changeSeason} options={seasons} placeholder="All seasons" /></div>
        <button className="button primary" onClick={loadRegionalComparison} disabled={busy || !options}>Compare districts</button>
        {regionalData && !regionalIsCurrent && <div className="note-box">Filters changed. Run the comparison again to refresh these results.</div>}
        {regionalIsCurrent && regionalData && (regionalData.districts.length ? <><div className="advisory-context">{regionalData.districts_compared} districts compared; {regionalData.insufficient_districts} excluded for limited records.</div><div className="table-scroll"><table><thead><tr><th>District</th><th>Recent mean</th><th>Trend</th><th>Variation (CV)</th><th>Records / years</th><th>Latest year and mean (kg/ha)</th></tr></thead><tbody>{regionalData.districts.map((item) => <tr key={item.district_name}><td>{item.district_name}</td><td>{number(item.recent_average_yield, 1)} kg/ha</td><td>{item.trend_direction}{item.trend_pct_per_year == null ? '' : ` · ${number(item.trend_pct_per_year, 1)}%/yr`}</td><td>{item.variability_cv_pct == null ? 'Not available' : `${number(item.variability_cv_pct, 1)}%`}</td><td>{number(item.records)} / {item.years_available}</td><td>{item.latest_year} · {number(item.latest_year_mean_yield, 1)}</td></tr>)}</tbody></table></div></> : <Empty>No districts meet the minimum record and year thresholds for this selection.</Empty>)}
      </Panel>
      {coverageIsCurrent && coverage.length > 0 && <Panel title="Combinations with fewer than 3 records" eyebrow="DATA COVERAGE"><div className="table-scroll"><table><thead><tr><th>Crop</th><th>Category</th><th>Season</th><th>Records</th></tr></thead><tbody>{coverage.map((r, i) => <tr key={`${r.crop_name}-${r.season}-${i}`}><td>{r.crop_name}</td><td>{r.crop_category}</td><td>{r.season}</td><td>{r.records}</td></tr>)}</tbody></table></div></Panel>}</>}
    {page === 'model' && <><div className="metric-grid">{model && <><Metric label="Mean absolute error" value={`${number(model.metrics.MAE, 1)} kg/ha`} detail="Average absolute error on the 2024 test set" icon="±" /><Metric label="Root mean squared error" value={`${number(model.metrics.RMSE, 1)} kg/ha`} detail="Root mean squared test error; larger misses weigh more" icon="⌁" /><Metric label="R-squared" value={number(model.metrics.R2, 3)} detail="Variance explained on test data; not percent accuracy" icon="R" /><Metric label="Test year" value={model.test_year} detail={`Selected model: ${model.selected_model}`} icon="◷" /></>}</div><Panel title="Evaluation details" eyebrow="SAVED MODEL METADATA"><div className="details-grid"><div><span>Selected pipeline</span><strong>{model?.selected_model}</strong></div><div><span>Target</span><strong>{model?.target}</strong></div><div><span>Production used as feature</span><strong>{model?.production_used_as_feature ? 'Yes' : 'No'}</strong></div><div><span>Features ({model?.features?.length || 0})</span><strong>{model?.features?.join(', ')}</strong></div></div><div className="note-box">These values come from the backend model metadata and test metrics files. MAE is the average absolute error; RMSE gives larger errors more weight. R-squared describes variance explained on the 2024 test set and is not percent accuracy. The comparison artifact has unverified evaluation provenance, so it is not shown alongside these test metrics.</div></Panel></>}
    {page === 'reports' && <><Panel title="Export observed history" eyebrow="DATA EXPORT"><p className="panel-copy">Fetch a trend or comparison in Crop Explorer, then download the returned records as CSV.</p><div className="report-card"><div className="report-icon">⇩</div><div><strong>Historical yield CSV</strong><p>Exports year, crop, mean yield, and record count from your latest successful historical query.</p></div><button className="button secondary" disabled={!historyIsCurrent || !historyRows.length} onClick={exportCsv}>Download CSV</button></div><div className="note-box">The backend does not provide PDF reports, generated summaries, or downloadable raw dataset exports. This export includes only the historical rows loaded through the API.</div></Panel><Panel title="Choose historical records" eyebrow="QUERY DATA"><p className="panel-copy">Run a crop trend query here to prepare a CSV export.</p>{filters}<Select label="Crop" value={crop} onChange={setCrop} options={crops} /><div className="panel-actions"><button className="button primary" onClick={() => loadHistory('trend')} disabled={busy}>Fetch trend records</button>{historyRows.length > 0 && <button className="button secondary" disabled={!historyIsCurrent} onClick={exportCsv}>Download {historyRows.length} rows ↓</button>}</div>{historyRows.length > 0 && <DataTable rows={historyRows} />}</Panel></>}
    <footer className="page-footer"><span>FIELDNOTE · AGRICULTURAL INTELLIGENCE</span><span>Source: cleaned crop yield dataset · {overview?.year_range?.[0]}–{overview?.year_range?.[1]}</span></footer></div></main></div>
}
export default App
