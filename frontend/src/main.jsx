import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, ArrowDown, ArrowUpRight, AudioLines, Bell, Check, ChevronDown, CircleAlert, Clock3, Headphones, HeartHandshake, Mic, Phone, Search, ShieldCheck, Siren, X } from 'lucide-react';
import './styles.css';

const API = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').trim().replace(/\/+$/, '');
const request = async (path, options = {}) => {
  const response = await fetch(`${API}${path}`, { headers: { 'Content-Type': 'application/json', ...options.headers }, ...options });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || 'Request failed');
  return response.json();
};
const priorityName = { red: 'High Risk', yellow: 'Follow up', green: 'On track' };
const initials = (name = '') => [...name].slice(0, 1).join('');
const readPageFromHash = () => {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (hash === 'alerts') return 'alerts';
  if (hash === 'mothers') return 'mothers';
  return 'overview';
};

function App() {
  const [women, setWomen] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [mock, setMock] = useState(true);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [scenarioBusy, setScenarioBusy] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [ackingId, setAckingId] = useState('');
  const [page, setPage] = useState(readPageFromHash);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [alertQuery, setAlertQuery] = useState('');
  const [alertFilter, setAlertFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [call, setCall] = useState(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [latestAlert, setLatestAlert] = useState(null);
  const [heardText, setHeardText] = useState('');
  const [classification, setClassification] = useState('');
  const [voicePhase, setVoicePhase] = useState('ready');
  const [error, setError] = useState('');
  const [replyError, setReplyError] = useState('');
  const [simNotice, setSimNotice] = useState(null);
  const inputRef = useRef(null);
  const searchRef = useRef(null);

  const refresh = useCallback(async ({ manual = false } = {}) => {
    if (manual) setRefreshing(true);
    try {
      const [people, openAlerts, health] = await Promise.all([request('/api/women'), request('/api/alerts'), request('/api/health')]);
      setWomen(people); setAlerts(openAlerts); setMock(health.mock); setError('');
    } catch { setError('Backend not reachable — check the API server or wait ~30 seconds if the free backend is waking up, then tap Retry.'); }
    finally { setLoading(false); if (manual) setRefreshing(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    let socket; let retry;
    const connect = () => {
      socket = new WebSocket(`${API.replace(/^http/, 'ws')}/ws/alerts`);
      socket.onopen = () => { setConnected(true); refresh(); };
      socket.onclose = () => { setConnected(false); retry = setTimeout(connect, 1800); };
      socket.onerror = () => socket.close();
      socket.onmessage = (event) => {
        const payload = JSON.parse(event.data);
        if (payload.type === 'alert' || payload.type === 'escalation') { setLatestAlert(payload.alert); refresh(); }
        if (payload.type === 'acknowledge') {
          setLatestAlert((prev) => (prev?.id === payload.alert?.id ? null : prev));
          refresh();
        }
        if (payload.type === 'reset') { setLatestAlert(null); setSimNotice(null); setCall(null); setSelected(null); setFilter('all'); setQuery(''); setAlertFilter('all'); setAlertQuery(''); refresh(); }
      };
    };
    connect(); return () => { clearTimeout(retry); socket?.close(); };
  }, [refresh]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3500); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { if (!latestAlert) return; const timer = setTimeout(() => setLatestAlert(null), 8000); return () => clearTimeout(timer); }, [latestAlert]);
  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  useEffect(() => {
    const onHashChange = () => setPage(readPageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((target) => {
    setPage(target);
    const nextHash = `#/${target}`;
    if (window.location.hash !== nextHash) window.location.hash = nextHash;
    if (target === 'alerts') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      refresh();
    } else if (target === 'mothers') {
      setTimeout(() => document.getElementById('women')?.scrollIntoView({ behavior: 'smooth' }), 30);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [refresh]);

  const counts = useMemo(() => women.reduce((acc, woman) => { acc[woman.priority] = (acc[woman.priority] || 0) + 1; return acc; }, { red: 0, yellow: 0, green: 0 }), [women]);
  const visibleWomen = useMemo(() => women.filter((person) => (filter === 'all' || person.priority === filter) && `${person.name} ${person.asha_id}`.toLowerCase().includes(query.toLowerCase())), [women, filter, query]);
  const alertCounts = useMemo(() => alerts.reduce((acc, alert) => {
    if (alert.priority === 'red') acc.red += 1;
    else acc.yellow += 1;
    if (Boolean(alert.escalated)) acc.escalated += 1;
    return acc;
  }, { red: 0, yellow: 0, escalated: 0 }), [alerts]);
  const visibleAlerts = useMemo(() => alerts.filter((alert) => {
    if (alertFilter === 'red' && alert.priority !== 'red') return false;
    if (alertFilter === 'yellow' && alert.priority !== 'yellow') return false;
    if (alertFilter === 'escalated' && !Boolean(alert.escalated)) return false;
    const ruleText = (alert.fired_rule || '').replaceAll('_', ' ');
    const text = `${alert.woman_name || ''} ${alert.asha_id || ''} ${alert.anm_id || ''} ${alert.fired_rule || ''} ${ruleText} ${(alert.recipients || []).join(' ')}`.toLowerCase();
    return text.includes(alertQuery.trim().toLowerCase());
  }), [alerts, alertFilter, alertQuery]);

  const startCall = async (person) => {
    if (busy) return;
    try {
      setBusy(true); setSelected(person); setSimNotice(null);
      const data = await request('/api/calls', { method: 'POST', body: JSON.stringify({ woman_id: person.id }) });
      setCall(data); setReply(''); setReplyError(''); setHeardText(''); setClassification(''); setVoicePhase(mock ? 'mock' : 'speaking');
      setToast(data.resumed ? `కాల్ కొనసాగించబడింది · ${person.name}` : `కాల్ ప్రారంభమైంది · ${person.name}`);
      await refresh();
    } catch (e) { setToast(e.message); } finally { setBusy(false); }
  };
  const submitReplyText = async (text, answer = null) => {
    if (!call || call.status !== 'active' || !text.trim() || busy) return;
    setBusy(true); setVoicePhase('thinking'); setReplyError('');
    try {
      const data = await request(`/api/calls/${call.call_id}/reply`, { method: 'POST', body: JSON.stringify({ text, answer }) });
      setCall(data); setReply(''); await refresh();
      setHeardText(data.heard || text); setClassification(data.answer || '');
      setVoicePhase(data.status === 'active' ? (mock ? 'mock' : 'speaking') : 'complete');
      if (data.patient_message) setToast(data.patient_message);
      else if (data.retry) setToast(`సమాధానం స్పష్టంగా లేదు · మళ్లీ అడుగుతున్నాం (${data.retry_attempt}/${data.max_retries})`);
      else if (data.status === 'completed') setToast('ఫాలో-అప్ పూర్తయింది');
      inputRef.current?.focus();
    } catch (e) {
      setVoicePhase('error');
      setReplyError(e.message);
      if (/not accepting|state changed/i.test(e.message)) {
        try { const latest = await request(`/api/calls/${call.call_id}`); setCall(latest); await refresh(); } catch {}
      }
    } finally { setBusy(false); }
  };
  const sendReply = (event) => {
    event?.preventDefault();
    return submitReplyText(reply);
  };
  const sendVoiceReply = async (audio) => {
    setBusy(true); setVoicePhase('thinking'); setReplyError('');
    try {
      const form = new FormData(); form.append('file', audio, 'reply.webm');
      const response = await fetch(`${API}/api/calls/${call.call_id}/voice-reply`, { method: 'POST', body: form });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.detail || 'Voice reply failed. Use typed input or Yes/No.');
      }
      const data = await response.json(); setCall(data); await refresh();
      setHeardText(data.heard || '(nothing heard)'); setClassification(data.answer || '');
      setVoicePhase(data.retry ? 'speaking' : data.status === 'active' ? (mock ? 'mock' : 'speaking') : 'complete');
      if (data.patient_message) setToast(data.patient_message);
      return data;
    } finally { setBusy(false); }
  };
  const runScenario = async (scenario) => {
    if (scenarioBusy || resetBusy) return;
    setScenarioBusy(scenario);
    try {
      const result = await request(`/api/demo/scenario/${scenario}`, { method: 'POST' });
      setLatestAlert(result.alert || null); setSimNotice(result); await refresh();
      setToast(`Simulation complete · ${result.priority.toUpperCase()}`);
    } catch (e) { setToast(e.message); }
    finally { setScenarioBusy(''); }
  };
  const resetDemo = async () => {
    if (resetBusy || scenarioBusy) return;
    setResetBusy(true);
    try {
      await request('/api/demo/reset', { method: 'POST' });
      setLatestAlert(null); setSimNotice(null); setCall(null); setSelected(null); setHeardText(''); setClassification(''); setFilter('all'); setQuery(''); setAlertFilter('all'); setAlertQuery('');
      await refresh(); setToast('Demo reset · dummy profiles restored; alerts cleared');
    } catch (e) { setToast(e.message); }
    finally { setResetBusy(false); }
  };
  const endCall = async () => {
    if (!call || call.status !== 'active') { setCall(null); return; }
    setBusy(true);
    try { const data = await request(`/api/calls/${call.call_id}/end`, { method: 'POST' }); setCall(data); setVoicePhase('complete'); await refresh(); setToast('కాల్ ముగిసింది · ASHA ఫాలో-అప్ అలర్ట్ పంపబడింది'); }
    catch (e) { setToast(e.message); } finally { setBusy(false); }
  };
  const acknowledge = async (alertId) => {
    if (ackingId) return;
    setAckingId(alertId);
    try {
      await request(`/api/alerts/${alertId}/acknowledge`, { method: 'PATCH' });
      setLatestAlert((prev) => (prev?.id === alertId ? null : prev));
      await refresh(); setToast('అలర్ట్ అంగీకరించబడింది');
    }
    catch (e) { setToast(e.message); }
    finally { setAckingId(''); }
  };
  const openTranscript = (person) => { setSelected(person); setCall(null); };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><HeartHandshake size={23} strokeWidth={2.25}/></div><div><strong>amma<span>care</span></strong><small>COMMUNITY HEALTH</small></div></div>
      <div className="village-select"><span className="village-dot"/> <span><b>Rampur Village</b><small>Primary Health Centre</small></span><ChevronDown size={16}/></div>
      <div className="nav-caption">WORKSPACE</div>
      <button type="button" className={`nav-item ${page === 'overview' ? 'active' : ''}`} aria-current={page === 'overview' ? 'page' : undefined} onClick={() => { setFilter('all'); navigate('overview'); }}><Activity size={18}/> Overview {page === 'overview' && <span className="nav-active-dot"/>}</button>
      <button type="button" className={`nav-item ${page === 'mothers' ? 'active' : ''}`} aria-current={page === 'mothers' ? 'page' : undefined} onClick={() => navigate('mothers')}><HeartHandshake size={18}/> Mothers <span className="nav-count">{String(women.length).padStart(2, '0')}</span>{page === 'mothers' && <span className="nav-active-dot"/>}</button>
      <button type="button" className={`nav-item ${page === 'alerts' ? 'active' : ''}`} aria-current={page === 'alerts' ? 'page' : undefined} onClick={() => navigate('alerts')}><Bell size={18}/> Alerts {alerts.length > 0 && <span className="nav-count alert-count">{alerts.length}</span>}{page === 'alerts' && <span className="nav-active-dot"/>}</button>
      <div className="sidebar-bottom"><div className="support-card"><div className="support-icon"><Headphones size={17}/></div><b>Here for every mother</b><p>Every check-in is a little more care, right when it matters.</p><div className="support-line"><span/> ASHA network active</div></div><div className="worker-profile"><div className="worker-avatar">AS</div><div><b>ASHA Supervisor</b><small>Community health worker</small></div><ChevronDown size={15}/></div></div>
    </aside>

    <main className="main-area">
      <header className="topbar"><div className="mobile-brand"><div className="brand-mark"><HeartHandshake size={20}/></div><b>amma<span>care</span></b></div><div className="breadcrumb">Workspace <span>/</span> <b>{page === 'alerts' ? 'Alerts' : page === 'mothers' ? 'Mothers' : 'Daily overview'}</b></div><div className="top-actions"><span className={`mode-badge ${mock ? 'mock' : 'live'}`}>{mock ? 'MOCK MODE' : 'LIVE AI'}</span><div className={`live-status ${connected ? 'online' : ''}`}><i/>{connected ? 'Live updates on' : 'Connecting'}</div><button type="button" className={`icon-button ${page === 'alerts' ? 'active-icon-button' : ''}`} aria-label="Open alerts page" onClick={() => navigate('alerts')}><Bell size={18}/>{alerts.length > 0 && <i/>}</button><div className="top-avatar">AS</div></div></header>
      <div className="content-wrap">
        {page === 'alerts' ? <AlertsPage
          alerts={alerts}
          visibleAlerts={visibleAlerts}
          alertCounts={alertCounts}
          urgentWomenCount={counts.red}
          alertFilter={alertFilter}
          setAlertFilter={setAlertFilter}
          alertQuery={alertQuery}
          setAlertQuery={setAlertQuery}
          onAcknowledge={acknowledge}
          ackingId={ackingId}
          loading={loading}
          refreshing={refreshing}
          onRefresh={() => refresh({ manual: true })}
          onBack={() => navigate('overview')}
          error={error}
          searchRef={searchRef}
        /> : <>
        <section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()}</div><h1>Good morning, <em>care team.</em></h1><p className="subheading">A clear view of who needs a little extra care today.</p></div><div className="today-pill"><Clock3 size={15}/> Today <span>·</span> {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</div></section>
        {error && <div className="error-banner"><CircleAlert size={18}/>{error}<button onClick={() => refresh({ manual: true })}>Retry</button></div>}
        <section className="scenario-panel" aria-label="Scripted demo simulations"><div><div className="section-kicker">PRESENTATION MODE</div><b>Run a scripted simulation</b><small>Fictional data · does not contact anyone</small></div><div className="scenario-buttons"><button disabled={Boolean(scenarioBusy) || resetBusy} onClick={() => runScenario('all-clear')}>{scenarioBusy === 'all-clear' ? 'Running…' : 'All clear'} <span>GREEN</span></button><button disabled={Boolean(scenarioBusy) || resetBusy} onClick={() => runScenario('urgent')}>{scenarioBusy === 'urgent' ? 'Running…' : 'Urgent symptom'} <span>RED</span></button><button disabled={Boolean(scenarioBusy) || resetBusy} onClick={() => runScenario('missed-tablets')}>{scenarioBusy === 'missed-tablets' ? 'Running…' : 'Missed tablets'} <span>YELLOW</span></button><button disabled={Boolean(scenarioBusy) || resetBusy} onClick={() => runScenario('no-acknowledgement')}>{scenarioBusy === 'no-acknowledgement' ? 'Running…' : 'No acknowledgement'} <span>ANM</span></button><button className="reset-demo" disabled={Boolean(scenarioBusy) || resetBusy} onClick={resetDemo}>{resetBusy ? 'Resetting…' : 'Reset demo'}</button></div></section>
        {simNotice && <div className={`sim-notice ${simNotice.priority}`} role="status"><span><b>SIMULATION · {simNotice.priority.toUpperCase()}</b>{simNotice.simulation === 'no-acknowledgement' && ' · leave the alert unacknowledged; ANM is added after the demo delay'}{simNotice.simulation === 'all-clear' && ' · all 11 questions answered clearly no; no alert created'}{simNotice.patient_message && <><br/><span lang="te">{simNotice.patient_message}</span></>}</span><button className="notice-close" onClick={() => setSimNotice(null)} aria-label="Dismiss simulation notice"><X size={15}/></button></div>}
        <section className="summary-grid" aria-label="Today's care summary">
          <SummaryCard label="NEEDS YOU NOW" count={counts.red} tone="red" icon={<Siren size={19}/>} detail="Urgent · ASHA + ANM" onClick={() => { setFilter('red'); document.getElementById('women')?.scrollIntoView({ behavior: 'smooth' }); }}/>
          <SummaryCard label="CHECK IN TODAY" count={counts.yellow} tone="amber" icon={<Clock3 size={19}/>} detail="Follow-up · ASHA" onClick={() => { setFilter('yellow'); document.getElementById('women')?.scrollIntoView({ behavior: 'smooth' }); }}/>
          <SummaryCard label="DOING WELL" count={counts.green} tone="green" icon={<ShieldCheck size={19}/>} detail="No concerns reported" onClick={() => { setFilter('green'); document.getElementById('women')?.scrollIntoView({ behavior: 'smooth' }); }}/>
          <div className="summary-note"><div className="note-icon"><AudioLines size={18}/></div><div><b>Gentle check-ins, in Telugu</b><p>One question at a time.<br/>A real person when it matters.</p></div><ArrowUpRight size={16} className="note-arrow"/></div>
        </section>

        <div className="dashboard-grid">
          <section className="panel women-panel" id="women">
            <div className="panel-heading"><div><div className="section-kicker">HIGH-RISK ROSTER · DEMO PROFILES</div><h2>Mother check-ins <span className="total-badge">{women.length}</span></h2></div><button className="subtle-button" disabled={refreshing} onClick={() => refresh({ manual: true })}><Activity size={15}/> {refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
            <div className="list-toolbar"><div className="search-box"><Search size={16}/><input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a mother..." aria-label="Search mothers"/><kbd>⌘ K</kbd></div><div className="filter-tabs"><button onClick={() => setFilter('all')} className={filter === 'all' ? 'selected' : ''}>All <span>{women.length}</span></button><button onClick={() => setFilter('red')} className={filter === 'red' ? 'selected red-filter' : ''}>Urgent {counts.red > 0 && <span>{counts.red}</span>}</button><button onClick={() => setFilter('yellow')} className={filter === 'yellow' ? 'selected amber-filter' : ''}>Follow-up {counts.yellow > 0 && <span>{counts.yellow}</span>}</button><button onClick={() => setFilter('green')} className={filter === 'green' ? 'selected green-filter' : ''}>On track {counts.green > 0 && <span>{counts.green}</span>}</button></div></div>
            <div className="mother-list">
              {loading && <div className="empty-state">Loading demo profiles…</div>}
              {!loading && visibleWomen.map((person) => <MotherRow key={person.id} person={person} onCall={startCall} onTranscript={openTranscript} disabled={busy || (call?.status === 'active')} />)}
              {!loading && visibleWomen.length === 0 && <div className="empty-state">{women.length === 0 ? 'No demo profiles loaded yet. Check that the backend API is running.' : 'No mothers match this view.'}</div>}
            </div>
            <div className="list-footer"><span>Showing <b>{visibleWomen.length}</b> of {women.length} mothers</span><button onClick={() => { setFilter('all'); setQuery(''); }}>View all <ArrowUpRight size={14}/></button></div>
          </section>

          <section className="panel alerts-panel" id="alerts">
            <div className="panel-heading"><div><div className="section-kicker">LIVE QUEUE</div><h2>Needs attention <span className="live-dot"/></h2></div><button type="button" className="queue-count queue-link" onClick={() => navigate('alerts')} title="Open full Alerts page">{alerts.length.toString().padStart(2, '0')}</button></div>
            <div className="queue-subtitle">{alerts.length ? 'Please acknowledge once seen. Acknowledging does not clear medical risk.' : counts.red > 0 ? `${counts.red} high-risk mother${counts.red === 1 ? '' : 's'} still require follow-up on the roster.` : 'No active follow-ups. You’re all caught up.'}</div>
            <div className="alert-list">
              {alerts.map((alert) => <AlertCard key={alert.id} alert={alert} onAcknowledge={acknowledge} acking={ackingId === alert.id}/>) }
              {alerts.length === 0 && <div className="quiet-state"><div className={`quiet-check ${counts.red > 0 ? 'warn-check' : ''}`}>{counts.red > 0 ? <Siren size={21}/> : <Check size={22}/>}</div><b>{counts.red > 0 ? 'No unacknowledged alerts' : 'All quiet for now'}</b><p>{counts.red > 0 ? <>All alerts acknowledged.<br/>{counts.red} High Risk profile{counts.red === 1 ? '' : 's'} open for follow-up.</> : <>New alerts will appear here<br/>as soon as they come in.</>}</p></div>}
            </div>
            <div className="team-footer"><div className="team-avatars"><span>AS</span><span>AN</span></div><div><b>Care team on duty</b><small>4 ASHA · 3 ANM workers</small></div><button type="button" className="team-online team-link" onClick={() => navigate('alerts')}>View all <ArrowUpRight size={13}/></button></div>
          </section>
        </div>
        </>}
        <footer className="app-footer"><span><ShieldCheck size={14}/> AmmaCare supports follow-up. It does not diagnose.</span><span>{mock ? 'MOCK MODE · TYPED DEMO' : 'LIVE AI · SARVAM + GROQ'} <i/></span></footer>
      </div>
    </main>

    {(call || (selected && !call)) && <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) { if (call) endCall(); else setSelected(null); } }}><section className="call-drawer" role="dialog" aria-modal="true" aria-label={call ? 'Simulated follow-up call' : 'Mother transcript'}>
      <div className="drawer-top"><div><div className="section-kicker">{call ? 'SIMULATED FOLLOW-UP' : 'MOTHER PROFILE'}</div><h2>{selected?.name} <span className="drawer-weeks">{selected?.weeks_pregnant} weeks</span></h2></div><button className="icon-button" onClick={() => call ? endCall() : setSelected(null)} aria-label="Close"><X size={19}/></button></div>
      {call ? <CallPanel call={call} selected={selected} reply={reply} setReply={setReply} sendReply={sendReply} submitReplyText={submitReplyText} sendVoiceReply={sendVoiceReply} endCall={endCall} busy={busy} mock={mock} inputRef={inputRef} heardText={heardText} classification={classification} voicePhase={voicePhase} setVoicePhase={setVoicePhase} replyError={replyError}/> : <TranscriptPanel person={selected} onCall={() => startCall(selected)}/>}
    </section></div>}
    <div className="toast-stack">
      {toast && <div className="small-toast" role="status">{toast}</div>}
      {latestAlert && <div className={`live-toast ${latestAlert.priority}`} role="alert"><div className="toast-symbol"><Bell size={17}/></div><div><b>{latestAlert.escalated ? 'Demo retry attempted · ANM alerted' : `${latestAlert.priority === 'red' ? 'Urgent alert' : 'Follow-up needed'} · ${latestAlert.woman_name || women.find((p) => p.id === latestAlert.woman_id)?.name || 'Mother'}`}</b><small>{latestAlert.fired_rule?.replaceAll('_', ' ')}</small></div><button onClick={() => setLatestAlert(null)} aria-label="Dismiss alert notification"><X size={16}/></button></div>}
    </div>
  </div>;
}

function AlertsPage({ alerts, visibleAlerts, alertCounts, urgentWomenCount, alertFilter, setAlertFilter, alertQuery, setAlertQuery, onAcknowledge, ackingId, loading, refreshing, onRefresh, onBack, error, searchRef }) {
  return <>
    <section className="welcome-row">
      <div>
        <div className="eyebrow"><span className="eyebrow-line"/> LIVE ALERT QUEUE</div>
        <h1>Active <em>alerts.</em></h1>
        <p className="subheading">Acknowledging confirms you saw an alert. Urgent medical risk remains red on the Mother Dashboard until cleared by follow-up.</p>
      </div>
      <div className="alerts-header-actions">
        <button type="button" className="subtle-button" onClick={onBack}><Activity size={14}/> Back to overview</button>
        <button type="button" className="subtle-button" disabled={refreshing} onClick={onRefresh}><Bell size={14}/> {refreshing ? 'Refreshing…' : 'Refresh alerts'}</button>
      </div>
    </section>
    {error && <div className="error-banner"><CircleAlert size={18}/>{error}<button onClick={onRefresh}>Retry</button></div>}
    <section className="summary-grid alerts-summary-grid" aria-label="Alert summary">
      <SummaryCard label="URGENT ALERTS" count={alertCounts.red} tone="red" icon={<Siren size={19}/>} detail="ASHA + ANM" onClick={() => setAlertFilter(alertFilter === 'red' ? 'all' : 'red')}/>
      <SummaryCard label="FOLLOW-UP ALERTS" count={alertCounts.yellow} tone="amber" icon={<Clock3 size={19}/>} detail="ASHA follow-up" onClick={() => setAlertFilter(alertFilter === 'yellow' ? 'all' : 'yellow')}/>
      <SummaryCard label="ESCALATED" count={alertCounts.escalated} tone="amber" icon={<Bell size={19}/>} detail="Added ANM on retry" onClick={() => setAlertFilter(alertFilter === 'escalated' ? 'all' : 'escalated')}/>
      <SummaryCard label="OPEN TOTAL" count={alerts.length} tone="green" icon={<ShieldCheck size={19}/>} detail="Unacknowledged" onClick={() => { setAlertFilter('all'); setAlertQuery(''); }}/>
    </section>
    <section className="panel alerts-page-panel" id="alerts">
      <div className="panel-heading">
        <div><div className="section-kicker">UNACKNOWLEDGED QUEUE</div><h2>Open alerts <span className="total-badge">{alerts.length}</span></h2></div>
        <span className="queue-count">{visibleAlerts.length.toString().padStart(2, '0')}</span>
      </div>
      <div className="list-toolbar">
        <div className="search-box"><Search size={16}/><input ref={searchRef} value={alertQuery} onChange={(e) => setAlertQuery(e.target.value)} placeholder="Search by mother, rule, ASHA, or ANM..." aria-label="Search alerts"/><kbd>⌘ K</kbd></div>
        <div className="filter-tabs">
          <button type="button" onClick={() => setAlertFilter('all')} className={alertFilter === 'all' ? 'selected' : ''}>All <span>{alerts.length}</span></button>
          <button type="button" onClick={() => setAlertFilter('red')} className={alertFilter === 'red' ? 'selected red-filter' : ''}>Urgent {alertCounts.red > 0 && <span>{alertCounts.red}</span>}</button>
          <button type="button" onClick={() => setAlertFilter('yellow')} className={alertFilter === 'yellow' ? 'selected amber-filter' : ''}>Follow-up {alertCounts.yellow > 0 && <span>{alertCounts.yellow}</span>}</button>
          <button type="button" onClick={() => setAlertFilter('escalated')} className={alertFilter === 'escalated' ? 'selected amber-filter' : ''}>Escalated {alertCounts.escalated > 0 && <span>{alertCounts.escalated}</span>}</button>
        </div>
      </div>
      <div className="alerts-page-body">
        {loading && <div className="empty-state">Loading live alerts…</div>}
        {!loading && visibleAlerts.length > 0 && <div className="alerts-page-grid">
          {visibleAlerts.map((alert) => <AlertCard key={alert.id} alert={alert} onAcknowledge={onAcknowledge} acking={ackingId === alert.id}/>)}
        </div>}
        {!loading && alerts.length === 0 && <div className="quiet-state alerts-page-empty"><div className={`quiet-check ${urgentWomenCount > 0 ? 'warn-check' : ''}`}>{urgentWomenCount > 0 ? <Siren size={21}/> : <Check size={22}/>}</div><b>{urgentWomenCount > 0 ? 'No unacknowledged alerts' : 'All quiet for now'}</b><p>{urgentWomenCount > 0 ? `${urgentWomenCount} mother${urgentWomenCount === 1 ? ' is' : 's are'} still marked High Risk on the Mother Dashboard. Alert acknowledgement does not resolve medical risk.` : 'No unacknowledged alerts. Trigger a call or simulation from Overview to see live alerts here.'}</p><button type="button" className="subtle-button" onClick={onBack}>Go to Mother Dashboard</button></div>}
        {!loading && alerts.length > 0 && visibleAlerts.length === 0 && <div className="empty-state">No alerts match this filter. <button type="button" className="inline-reset" onClick={() => { setAlertFilter('all'); setAlertQuery(''); }}>Clear filters</button></div>}
      </div>
      <div className="team-footer"><div className="team-avatars"><span>AS</span><span>AN</span></div><div><b>Care team on duty</b><small>4 ASHA · 3 ANM workers</small></div><span className="team-online"><i/> Online</span></div>
    </section>
  </>;
}
function SummaryCard({ label, count, tone, icon, detail, onClick }) {
  return <button type="button" className={`summary-card ${tone}`} onClick={onClick}><div className="summary-top"><span>{label}</span><div className="summary-icon">{icon}</div></div><div className="summary-bottom"><strong>{String(count).padStart(2, '0')}</strong><span>{detail}</span></div>{tone === 'red' && count > 0 && <div className="urgent-bar"/>}</button>;
}
function MotherRow({ person, onCall, onTranscript, disabled }) {
  const priority = person.priority || 'green';
  const hasOpenAlert = Number(person.open_alert_count) > 0;
  const alertAcked = !hasOpenAlert && Boolean(person.latest_alert_acknowledged_at);
  const ackTime = alertAcked ? new Date(person.latest_alert_acknowledged_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
  return <article className={`mother-row ${priority} ${alertAcked ? 'acked' : ''}`}><div className={`mother-avatar ${priority}`}>{initials(person.name)}<span className="avatar-status"/></div><div className="mother-main"><div className="mother-name-line"><b>{person.name}</b><span className={`priority-chip ${priority}`}><i/>{priorityName[priority]}</span>{hasOpenAlert && <span className="pending-alert-tag"><Siren size={10}/> Alert pending · unacknowledged</span>}{priority !== 'green' && alertAcked && <span className="ack-risk-tag" title="Alert acknowledged by care team; High Risk remains open until medically resolved"><Check size={10}/> {priority === 'red' ? 'Acknowledged · High Risk — Follow-up Required' : 'Acknowledged · Follow-up Required'}</span>}</div><div className="mother-meta">{person.age} yrs <span>·</span> {person.weeks_pregnant} weeks pregnant <span>·</span> <span className="asha-label">{person.asha_id}</span></div><div className="mother-rule">{person.last_rule ? <>Rule: {person.last_rule.replaceAll('_', ' ')}{hasOpenAlert ? <span> · Alert open in queue</span> : alertAcked ? <span> · Acknowledged {ackTime}</span> : null}</> : person.call_status === 'active' ? <>Call in progress</> : <>Check-in due · no call yet</>}</div></div><div className="row-actions"><button className="text-action" onClick={() => onTranscript(person)}>Transcript</button><button className={`call-button ${priority === 'red' && hasOpenAlert ? 'urgent-call' : ''}`} disabled={disabled} onClick={() => onCall(person)}><Phone size={14}/> {person.call_status === 'active' ? 'Resume' : 'Call'}</button></div></article>;
}
function AlertCard({ alert, onAcknowledge, acking }) {
  const urgent = alert.priority === 'red';
  return <article className={`alert-card ${urgent ? 'red' : 'yellow'}`}><div className="alert-card-top"><div className={`alert-kind ${urgent ? 'red' : 'yellow'}`}>{urgent ? <Siren size={14}/> : <Clock3 size={14}/>} {urgent ? 'URGENT · RIGHT NOW' : 'FOLLOW-UP'}</div><span className="alert-time">{new Date(alert.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></div><h3>{alert.woman_name}</h3><p>{alert.fired_rule.replaceAll('_', ' ')}</p><div className="alert-assignees">{alert.recipients.map((recipient) => <span key={recipient}>{recipient}</span>)}<small>{alert.weeks_pregnant} weeks</small></div>{Boolean(alert.escalated) && <div className="escalation-note">↻ Demo retry attempted · escalated to ANM</div>}<button className="ack-button" disabled={acking} onClick={() => onAcknowledge(alert.id)}><Check size={15}/> {acking ? 'Acknowledging…' : 'Acknowledge'}</button></article>;
}
function CallPanel({ call, selected, reply, setReply, sendReply, submitReplyText, sendVoiceReply, endCall, busy, mock, inputRef, heardText, classification, voicePhase, setVoicePhase, replyError }) {
  const [recording, setRecording] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const stopVoiceRef = useRef(() => {});
  const currentQuestion = call.question;

  useEffect(() => {
    if (mock || call.status !== 'active' || !currentQuestion) return undefined;
    let cancelled = false;
    let stream;
    let player;
    let context;
    let frame;
    let recorder;
    let stopped = false;
    const chunks = [];

    const cleanup = () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
      if (player) { player.pause(); player.src = ''; }
      if (recorder?.state === 'recording') { stopped = true; recorder.stop(); }
      stream?.getTracks().forEach((track) => track.stop());
      context?.close().catch(() => {});
    };

    stopVoiceRef.current = () => { cleanup(); setRecording(false); setVoicePhase('ready'); };

    const begin = async () => {
      setVoiceError('');
      setVoicePhase('speaking');
      try {
        let micError;
        try {
          if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('unsupported');
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch { micError = new Error('Microphone unavailable or blocked. Please type a reply.'); }
        if (cancelled) { stream?.getTracks().forEach((track) => track.stop()); return; }
        const speech = await request('/api/speech', { method: 'POST', body: JSON.stringify({ text: currentQuestion.text }) });
        if (!speech.audio) throw new Error('Sarvam returned no speech audio. Please type a reply.');
        player = new Audio(`data:${speech.mime_type || 'audio/wav'};base64,${speech.audio}`);
        await player.play();
        await new Promise((resolve, reject) => {
          player.onended = resolve;
          player.onerror = () => reject(new Error('Telugu question playback failed. Please type a reply.'));
        });
        if (cancelled) return;
        if (micError) throw micError;

        context = new (window.AudioContext || window.webkitAudioContext)();
        await context.resume();
        if (cancelled) return;
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = async () => {
          setRecording(false);
          stream?.getTracks().forEach((track) => track.stop());
          context?.close().catch(() => {});
          if (stopped || cancelled) return;
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          try {
            const result = await sendVoiceReply(blob);
            if (result.retry) setVoicePhase('speaking');
          } catch (error) {
            setVoicePhase('error');
            setVoiceError(error.message || 'Speech recognition failed. Please type a reply or use Yes/No.');
          }
        };
        recorder.start(150);
        setRecording(true);
        setVoicePhase('listening');
        let heardSpeech = false;
        let startedAt = performance.now();
        let lastVoiceAt = startedAt;
        const listen = () => {
          if (cancelled || recorder.state !== 'recording') return;
          analyser.getFloatTimeDomainData(samples);
          let energy = 0;
          for (const sample of samples) energy += sample * sample;
          const rms = Math.sqrt(energy / samples.length);
          const now = performance.now();
          if (rms > 0.02) { heardSpeech = true; lastVoiceAt = now; }
          const noSpeechTimeout = !heardSpeech && now - startedAt > 8000;
          const silenceTimeout = heardSpeech && now - lastVoiceAt > 1400;
          const maxDuration = now - startedAt > 15000;
          if (noSpeechTimeout || silenceTimeout || maxDuration) {
            stopped = false;
            recorder.stop();
            return;
          }
          frame = requestAnimationFrame(listen);
        };
        frame = requestAnimationFrame(listen);
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        context?.close().catch(() => {});
        if (!cancelled) {
          setRecording(false);
          setVoicePhase('error');
          setVoiceError(error.message || 'Voice step failed. Please type a reply or use Yes/No.');
        }
      }
    };
    begin();
    return cleanup;
  }, [mock, call.status, call.question_index, call.retry_attempt, currentQuestion?.id]);

  useEffect(() => {
    if (mock || call.status !== 'urgent' || !call.patient_message) return undefined;
    let player; let cancelled = false;
    request('/api/speech', { method: 'POST', body: JSON.stringify({ text: call.patient_message }) })
      .then((speech) => { if (cancelled) return undefined; player = new Audio(`data:${speech.mime_type};base64,${speech.audio}`); return player.play(); })
      .catch(() => { if (!cancelled) setVoiceError('Could not speak the 108 advice. Read the message on screen aloud.'); });
    return () => { cancelled = true; player?.pause(); };
  }, [mock, call.status, call.patient_message]);

  const sendQuickAnswer = (answer) => { stopVoiceRef.current(); return submitReplyText(answer === 'yes' ? 'అవును' : 'లేదు', answer); };
  return <>
    <div className="call-status"><span className={`call-live ${mock ? 'is-mock' : ''}`}><i/>{mock ? 'MOCK · TYPED SIMULATION' : 'LIVE · BROWSER VOICE'}</span><span>{selected?.asha_id}</span></div>
    <div className={`voice-state ${voicePhase}`}><span className="voice-state-icon">{voicePhase === 'listening' ? <Mic size={16}/> : voicePhase === 'thinking' ? <Activity size={16}/> : voicePhase === 'speaking' ? <AudioLines size={16}/> : voicePhase === 'error' ? <CircleAlert size={16}/> : <Check size={16}/>}</span><span><b>{voicePhase === 'listening' ? 'Listening' : voicePhase === 'thinking' ? 'Thinking' : voicePhase === 'speaking' ? 'Speaking' : voicePhase === 'error' ? 'Voice unavailable' : mock ? 'Text demo ready' : 'Ready'}</b><small>{mock ? 'Mock mode · no external AI calls' : 'Sarvam speech · Groq reply classification'}</small></span><i className="voice-pulse"/></div>
    {replyError && <div className="voice-error" role="alert"><CircleAlert size={16}/><span>{replyError}</span></div>}
    {voiceError && <div className="voice-error"><CircleAlert size={16}/><span>{voiceError}<small>Use typed reply or tap a Yes/No backup.</small></span></div>}
    {currentQuestion && <div className="question-card"><div className="question-number">QUESTION {(call.question_index + 1).toString().padStart(2, '0')} <span>OF {call.total_questions}{call.retry_attempt > 0 ? ` · REPEAT ${call.retry_attempt}/${call.max_retries || 2}` : ''}</span></div><div className="wave-mark"><AudioLines size={20}/></div><p lang="te">{currentQuestion.text}</p>{call.retry_attempt > 0 ? <small className="retry-pill">Unclear reply · asking again ({call.retry_attempt}/{call.max_retries || 2})</small> : <small lang="te">దయచేసి అవును లేదా కాదు అని చెప్పండి</small>}</div>}
    {heardText && <div className="heard-card"><span>HEARD</span><b lang="te">{heardText}</b>{classification && <i className={`answer-mark ${classification}`}>{classification}</i>}</div>}
    {call.status === 'urgent' && <div className="patient-message" lang="te"><Siren size={20}/><span>{call.patient_message}</span></div>}
    {call.status === 'completed' && <div className={`finished-card ${call.alert ? 'amber-finished' : ''}`}><ShieldCheck size={23}/><div><b>ఫాలో-అప్ పూర్తయింది</b><p>{call.alert ? 'ASHA ఫాలో-అప్ అలర్ట్ పంపబడింది.' : 'అన్ని జవాబులు స్పష్టంగా "లేదు" అని ఉన్నాయి.'}</p></div></div>}
    {call.status === 'cut_off' && <div className="finished-card amber-finished"><Clock3 size={22}/><div><b>కాల్ మధ్యలో ముగిసింది</b><p>ASHA ఫాలో-అప్ అలర్ట్ పంపబడింది.</p></div></div>}
    {call.transcript?.length > 0 && <div className="transcript-block"><h3>Call transcript <span>{call.transcript.filter((line) => line.speaker === 'patient').length} replies</span></h3><div className="transcript-scroll">{call.transcript.map((line, index) => <div key={`${index}-${line.speaker}`} className={`transcript-line ${line.speaker}`}><b>{line.speaker === 'agent' ? 'AGENT' : 'MOTHER'}</b><span lang={line.speaker === 'agent' ? 'te' : undefined}>{line.text}</span>{line.answer && <i className={`answer-mark ${line.answer}`}>{line.answer}</i>}</div>)}</div></div>}
    {currentQuestion && <form className="reply-form" onSubmit={(event) => { stopVoiceRef.current(); sendReply(event); }}><label htmlFor="reply">{mock ? 'Type her reply (demo)' : 'Typed fallback (if voice fails)'}</label><div className="reply-row"><input id="reply" ref={inputRef} value={reply} disabled={busy} onChange={(e) => { if (!mock) stopVoiceRef.current(); setReply(e.target.value); }} placeholder="అవును / లేదు · Type Telugu or Tenglish" autoFocus/><button type="button" className={`mic-button ${recording ? 'recording' : ''}`} aria-label="Voice recording runs automatically" title={recording ? 'Recording; stops after silence' : 'Automatic voice starts after the question'} disabled><Mic size={17}/></button></div><button className="send-button" disabled={!reply.trim() || busy}>{busy ? 'Checking reply…' : 'Submit typed reply'} <ArrowDown size={15}/></button><div className="quick-replies"><button type="button" disabled={busy} onClick={() => sendQuickAnswer('yes')}>అవును <small>Yes · backup</small></button><button type="button" disabled={busy} onClick={() => sendQuickAnswer('no')}>లేదు <small>No · backup</small></button><span>Tap a backup to advance directly</span></div></form>}
    {call.status === 'active' && <button className="end-call" onClick={endCall} disabled={busy}><Phone size={15}/> End call <span>· incomplete calls alert ASHA</span></button>}
    {call.status !== 'active' && <button className="done-button" onClick={endCall}>Done <Check size={16}/></button>}
    <div className="drawer-disclaimer"><ShieldCheck size={14}/> Not a diagnosis. Alerts route to the care team.</div>
  </>;
}
function TranscriptPanel({ person, onCall }) {
  const entries = person?.transcript || [];
  const replyCount = entries.filter((line) => line.speaker === 'patient').length;
  return <><div className="profile-summary"><div className="mother-avatar">{initials(person?.name)}</div><div><b>{person?.age} years · {person?.weeks_pregnant} weeks</b><small>ASHA {person?.asha_id} · ANM {person?.anm_id}</small></div><span className={`priority-chip ${person?.priority}`}><i/>{priorityName[person?.priority]}</span></div><div className="transcript-block profile-transcript"><h3>Latest call transcript <span>{entries.length ? `${replyCount} replies` : 'No calls yet'}</span></h3>{entries.length ? <div className="transcript-scroll">{entries.map((line, index) => <div key={index} className={`transcript-line ${line.speaker}`}><b>{line.speaker === 'agent' ? 'AGENT' : 'MOTHER'}</b><span>{line.text}</span>{line.answer && <i className={`answer-mark ${line.answer}`}>{line.answer}</i>}</div>)}</div> : <div className="empty-transcript">A check-in transcript will show here after a call.</div>}</div>{person?.last_rule && <div className="rule-fired"><CircleAlert size={16}/><span><b>Last rule fired</b><small>{person.last_rule.replaceAll('_', ' ')}</small></span></div>}<button className="send-button start-another" onClick={onCall}><Phone size={15}/> Start a simulated call</button><div className="drawer-disclaimer"><ShieldCheck size={14}/> Demo profile only · fictional data</div></>;
}

createRoot(document.getElementById('root')).render(<App/>);
