'use client';
import { useEffect, useRef, useState } from 'react';
import { connectFreighter, latestLedger, deployed } from '../lib/stellar';

const APY = 0.052;
const fmt = (n, d = 4) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export default function Home() {
  const [tab, setTab] = useState('create');
  const [wallet, setWallet] = useState('');
  const [net, setNet] = useState('TESTNET · connecting to Horizon…');
  const [speed, setSpeed] = useState(1);
  const [elapsed, setElapsed] = useState(0);
  const [stream, setStream] = useState({ total: 3600, dur: 3600, cap: 100, claimed: 0, agentToday: 0, yieldPaid: 0, start: 0 });
  const [dvp, setDvp] = useState({ amount: 2500, deliverable: 'INV-1042 · landing-page.zip', proof: 'invoice-1042-signed-deliverable', hash: '', settled: false, lockedAt: 0 });
  const [proofInput, setProofInput] = useState(dvp.proof);
  const [deliver, setDeliver] = useState(true);
  const [balance, setBalance] = useState(0);
  const [log, setLog] = useState([]);
  const [msg, setMsg] = useState('Wrong proof or missing delivery leg ⇒ whole transaction reverts. Try breaking it.');
  const last = useRef(Date.now());

  useEffect(() => { latestLedger().then(l =>
    setNet(`TESTNET · HORIZON LIVE · LEDGER #${l.sequence.toLocaleString()}`))
    .catch(() => setNet('TESTNET · HORIZON UNREACHABLE')); }, []);
  useEffect(() => { sha256hex(dvp.proof).then(h => setDvp(d => ({ ...d, hash: h }))); }, []); // eslint-disable-line
  useEffect(() => {
    const iv = setInterval(() => {
      const now = Date.now();
      setElapsed(e => e + (now - last.current) / 1000 * speed);
      last.current = now;
    }, 100);
    return () => clearInterval(iv);
  }, [speed]);

  const t = Math.min(elapsed - stream.start, stream.dur);
  const vested = stream.total * t / stream.dur;
  const unclaimed = Math.max(vested - stream.claimed, 0);
  const locked = Math.max(stream.total - stream.claimed, 0);
  const yieldAccrued = Math.max(locked * APY * (elapsed - stream.start) / (365 * 86400) - stream.yieldPaid, 0);
  const claimable = unclaimed + (locked > 0 ? yieldAccrued * unclaimed / locked : 0);

  const addLog = (event, detail, amount) =>
    setLog(l => [{ time: new Date().toLocaleTimeString('en-GB'), event, detail, amount }, ...l]);

  function claim(byAgent) {
    let principal = unclaimed;
    if (principal <= 1e-6) return addLog('CLAIM_REJECTED', 'Nothing vested yet', '—');
    if (byAgent && stream.cap > 0) {
      const remaining = stream.cap - stream.agentToday;
      if (remaining <= 0) return addLog('CAP_EXCEEDED', 'Agent session key hit daily cap', '—');
      principal = Math.min(principal, remaining);
    }
    const yieldPart = locked > 0 ? yieldAccrued * principal / locked : 0;
    setStream(s => ({ ...s, claimed: s.claimed + principal, yieldPaid: s.yieldPaid + yieldPart,
      agentToday: s.agentToday + (byAgent ? principal : 0) }));
    setBalance(b => b + principal + yieldPart);
    addLog(byAgent ? 'CLAIM_BY_AGENT' : 'CLAIM',
      `${fmt(principal)} principal + ${fmt(yieldPart)} vault yield → recipient`, fmt(principal + yieldPart));
  }

  async function settle() {
    if (dvp.settled) return;
    const ok = (await sha256hex(proofInput)) === dvp.hash;
    if (!ok || !deliver) {
      setMsg(ok ? '✕ Delivery leg missing — whole tx reverted.' : '✕ Proof hash mismatch — payment leg reverted with it.');
      return addLog('DVP_REVERTED', ok ? 'Deliverable not transferred' : 'Proof mismatch', '—');
    }
    const yieldPart = dvp.amount * APY * (elapsed - dvp.lockedAt) / (365 * 86400);
    setDvp(d => ({ ...d, settled: true }));
    setBalance(b => b + dvp.amount + yieldPart);
    setMsg('✓ Both legs settled in one transaction: invoice token → payer, USDC + yield → recipient.');
    addLog('DVP_SETTLED', `DELIVERY: ${dvp.deliverable} → payer · PAYMENT: ${fmt(dvp.amount, 2)} + ${fmt(yieldPart)} yield → recipient (same tx)`, fmt(dvp.amount + yieldPart));
  }

  return (
    <>
      <header className="masthead">
        <div className="brand"><span className="mark">▦</span> AEGIS<span className="thin">STREAM</span></div>
        <div className="mast-meta">STELLAR HACKS · FULL ORBIT<br />SOROBAN · USDC · TESTNET</div>
        <button className="btn ink" onClick={async () => {
          try { setWallet(await connectFreighter()); }
          catch { setWallet('GDEMO…AEGIS (demo — install Freighter)'); }
        }}>{wallet || 'Connect Freighter'}</button>
      </header>
      <div className="ticker-strip"><span>{net}</span><span>VAULT APY <b>5.20%</b></span>
        <span>{deployed() ? 'CONTRACTS DEPLOYED' : 'DEMO MODE · CONTRACTS PENDING DEPLOY'}</span></div>

      <section className="hero">
        <div><p className="kicker">PROGRAMMABLE YIELD-ESCROW FOR WORK &amp; AGENTS</p>
          <h1>Idle escrow<br />should <em>earn</em><br />while it waits.</h1>
          <p className="lede">Lock USDC once. It sits in a yield vault while it streams per-second
          to a contractor or an AI agent — or releases atomically, Delivery-versus-Payment,
          the instant a tokenized invoice or proof lands.</p></div>
        <div className="hero-stats">
          <div><label>STREAMING NOW</label><strong>{fmt(stream.total / stream.dur)}<span>/sec</span></strong></div>
          <div><label>YIELD EARNED IN VAULT</label><strong>{fmt(yieldAccrued + stream.yieldPaid)}</strong></div>
          <div><label>AGENT DAILY CAP</label><strong>{fmt(stream.cap, 2)}</strong></div>
          <div><label>SETTLEMENT</label><strong>ATOMIC DvP</strong></div>
        </div>
      </section>

      <nav className="tabs">
        <button className={`tab ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')}>01 — CREATE ESCROW / STREAM</button>
        <button className={`tab ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>02 — LIVE RECIPIENT / AGENT VIEW</button>
      </nav>

      {tab === 'create' ? (
        <main className="tabpage active"><div className="grid2">
          <form className="panel" onSubmit={e => { e.preventDefault();
            const f = new FormData(e.target);
            setStream({ total: +f.get('amount'), dur: +f.get('hours') * 3600,
              cap: f.get('type') === 'agent' ? +f.get('cap') : 0,
              claimed: 0, agentToday: 0, yieldPaid: 0, start: elapsed });
            addLog('CREATE_STREAM', `${fmt(+f.get('amount'), 2)} USDC → yield vault shares`, fmt(+f.get('amount'), 2));
            setTab('live'); }}>
            <div className="panel-head"><h2>Linear Stream</h2><span className="stamp teal">MODE 1 · STREAMING</span></div>
            <p className="note">Per-second vesting; idle balance earns vault yield. Agent session keys are hard-capped per day.</p>
            <label>Recipient type<select name="type"><option value="agent">AI agent (session key + daily cap)</option><option value="human">Human contractor</option></select></label>
            <label>Recipient address<input defaultValue="GAGENT…7K2P (demo)" /></label>
            <div className="row2"><label>Amount (USDC)<input name="amount" type="number" defaultValue="3600" /></label>
            <label>Duration (hours)<input name="hours" type="number" defaultValue="1" step="0.01" /></label></div>
            <div className="row2"><label>Agent daily cap<input name="cap" type="number" defaultValue="100" /></label>
            <label>Session expiry (days)<input type="number" defaultValue="7" /></label></div>
            <button className="btn big">Lock USDC in vault → start stream</button>
          </form>

          <form className="panel" onSubmit={async e => { e.preventDefault();
            const f = new FormData(e.target);
            const proof = f.get('proof');
            setDvp({ amount: +f.get('amount'), deliverable: f.get('deliverable'), proof,
              hash: await sha256hex(proof), settled: false, lockedAt: elapsed });
            setProofInput(proof);
            addLog('CREATE_DVP', `${fmt(+f.get('amount'), 2)} USDC locked · ${f.get('deliverable')}`, fmt(+f.get('amount'), 2));
            setTab('live'); }}>
            <div className="panel-head"><h2>Atomic DvP Escrow</h2><span className="stamp amber">MODE 2 · MILESTONE</span></div>
            <p className="note">Release only when the deliverable leg lands in the <b>same transaction</b>. Both legs, or neither.</p>
            <label>Recipient address<input defaultValue="GCONTRACTOR…9QX4 (demo)" /></label>
            <div className="row2"><label>Amount (USDC)<input name="amount" type="number" defaultValue="2500" /></label>
            <label>Deadline (days)<input type="number" defaultValue="14" /></label></div>
            <label>Tokenized deliverable / invoice<input name="deliverable" defaultValue="INV-1042 · landing-page.zip" /></label>
            <label>Deliverable proof<input name="proof" defaultValue="invoice-1042-signed-deliverable" /></label>
            <div className="calc mono">SHA-256 commitment: {dvp.hash.slice(0, 32)}…</div>
            <button className="btn big amber">Lock USDC → arm atomic settlement</button>
          </form>
        </div></main>
      ) : (
        <main className="tabpage active"><div className="grid2">
          <section className="panel">
            <div className="panel-head"><h2>Live Stream</h2><span className="stamp teal">STREAMING</span></div>
            <div className="big-ticker"><label>CLAIMABLE NOW (PRINCIPAL + YIELD)</label><strong>{fmt(claimable)}</strong></div>
            <div className="flowbar"><div style={{ width: `${100 * vested / stream.total}%` }} /></div>
            <table className="kv"><tbody>
              <tr><td>Vested principal</td><td>{fmt(vested)} / {fmt(stream.total, 2)}</td></tr>
              <tr><td>Yield accrued on unclaimed</td><td>+{fmt(yieldAccrued)}</td></tr>
              <tr><td>Still locked in vault</td><td>{fmt(locked, 2)}</td></tr>
              <tr><td>Claimed to wallet</td><td>{fmt(stream.claimed, 2)}</td></tr>
            </tbody></table>
            <div className="cap-head"><span>AGENT SESSION KEY · TODAY</span><span>{fmt(stream.agentToday, 2)} / {fmt(stream.cap, 2)}</span></div>
            <div className="flowbar cap"><div style={{ width: `${stream.cap ? Math.min(100 * stream.agentToday / stream.cap, 100) : 0}%` }} /></div>
            <div className="btnrow">
              <button className="btn big" onClick={() => claim(false)}>Claim</button>
              <button className="btn big ghost" onClick={() => claim(true)}>Claim as agent (capped)</button>
            </div>
            <div className="speed">Demo speed {[1, 60, 3600].map(s =>
              <button key={s} className={`spd ${speed === s ? 'active' : ''}`} onClick={() => setSpeed(s)}>{s}×</button>)}</div>
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Atomic Settlement</h2>
              <span className={`stamp ${dvp.settled ? 'teal' : 'amber'}`}>{dvp.settled ? 'SETTLED ✓' : 'LOCKED'}</span></div>
            <table className="kv"><tbody>
              <tr><td>Escrowed</td><td>{fmt(dvp.amount, 2)} USDC</td></tr>
              <tr><td>Deliverable</td><td>{dvp.deliverable}</td></tr>
              <tr><td>Proof commitment</td><td className="mono small">{dvp.hash.slice(0, 24)}…</td></tr>
            </tbody></table>
            <label className="check"><input type="checkbox" checked={deliver} onChange={e => setDeliver(e.target.checked)} />
              Transfer tokenized invoice → payer (delivery leg)</label>
            <label>Submit proof<input value={proofInput} onChange={e => setProofInput(e.target.value)} /></label>
            <button className="btn big amber" onClick={settle}>⚖ Atomic Settle — both legs, one tx</button>
            <p className="note small">{msg}</p>
            <div className="walletbox">RECIPIENT WALLET <strong>{fmt(balance, 2)}</strong></div>
          </section>
        </div></main>
      )}

      <section className="panel ledger">
        <div className="panel-head"><h2>Settlement Ledger</h2>
          <span className="note small">{deployed() ? 'on-chain events' : 'demo ledger (local simulation of the Soroban calls)'}</span></div>
        <div className="tablewrap"><table id="ledgerTable"><thead><tr><th>TIME</th><th>EVENT</th><th>DETAIL</th><th>AMOUNT</th></tr></thead>
        <tbody>{log.map((r, i) => <tr key={i}><td>{r.time}</td><td><b>{r.event}</b></td><td>{r.detail}</td><td>{r.amount}</td></tr>)}</tbody></table></div>
      </section>
      <footer>AEGIS STREAM · STELLAR HACKS: FULL ORBIT · FREE / TESTNET</footer>
    </>
  );
}
