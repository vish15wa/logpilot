import json
import subprocess
from pathlib import Path
from datetime import datetime, timedelta, timezone

import streamlit as st
import plotly.graph_objects as go
import plotly.express as px

st.set_page_config(page_title="LogPilot Dashboard", layout="wide", page_icon="🔍")

DATA_DIR = Path(__file__).parent / "data"

def parse_dt(s):
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00"))

NOW = datetime.now(timezone.utc)

def load_json(filename):
    path = DATA_DIR / filename
    if path.exists():
        return json.loads(path.read_text())
    return []

def run_agent_demo():
    with st.spinner("Running LogPilot agent..."):
        result = subprocess.run(
            ["node", "agent/index.js", "--dry-run"],
            capture_output=True, text=True, cwd=Path(__file__).parent, timeout=30
        )
    return (result.stdout or "") + (result.stderr or "")

def run_log_generator(lines=200, error_rate=0.15):
    with st.spinner(f"Generating {lines} log lines..."):
        result = subprocess.run(
            ["node", "log-generator.js", "batch", str(lines), str(error_rate)],
            capture_output=True, text=True, cwd=Path(__file__).parent, timeout=15
        )
    return (result.stdout or "") + (result.stderr or "")

def run_incident_sim(service, count, region, minutes):
    with st.spinner(f"Simulating {count} errors on {service}..."):
        result = subprocess.run(
            ["node", "log-generator.js", "incident", service, str(count), region, str(minutes)],
            capture_output=True, text=True, cwd=Path(__file__).parent, timeout=15
        )
    return (result.stdout or "") + (result.stderr or "")

def run_digest():
    with st.spinner("Generating daily digest..."):
        result = subprocess.run(
            ["node", "agent/digest.js"],
            capture_output=True, text=True, cwd=Path(__file__).parent, timeout=30
        )
    return (result.stdout or "") + (result.stderr or "")

st.markdown("""
<style>
    .big-number { font-size: 2.5rem; font-weight: 700; }
    .metric-card { padding: 1.5rem; border-radius: 0.75rem; text-align: center; }
    .stButton button { width: 100%; }
</style>
""", unsafe_allow_html=True)

st.title("🔍 LogPilot Dashboard")
st.markdown("### AI Agent That Turns Server Logs Into Plain English")

incidents = load_json("incidents.json")
metrics = load_json("metrics.json")

col1, col2, col3, col4 = st.columns(4)
if metrics:
    recent = [m for m in metrics if parse_dt(m["timestamp"]) and parse_dt(m["timestamp"]) > NOW - timedelta(hours=24)]
    total_errors = sum(m.get("error_count", 0) for m in recent)
    total_incidents = sum(1 for m in recent if m.get("action") in ("ticket_created", "incident_logged"))
    health = max(0, min(100, 100 - min(total_errors * 0.5, 40) - min(sum(1 for m in recent if m.get("severity") in ("high", "critical")) * 5, 30)))
    tickets = sum(1 for m in recent if m.get("action") == "ticket_created")

    col1.markdown(f"""
    <div class="metric-card" style="background:#F0FDF4">
        <div style="font-size:0.9rem;color:#6B7280">Health Score</div>
        <div class="big-number" style="color:#059669">{int(health)}</div>
    </div>
    """, unsafe_allow_html=True)
    col2.markdown(f"""
    <div class="metric-card" style="background:#FEF2F2">
        <div style="font-size:0.9rem;color:#6B7280">Errors (24h)</div>
        <div class="big-number" style="color:#DC2626">{total_errors}</div>
    </div>
    """, unsafe_allow_html=True)
    col3.markdown(f"""
    <div class="metric-card" style="background:#EFF6FF">
        <div style="font-size:0.9rem;color:#6B7280">Incidents (24h)</div>
        <div class="big-number" style="color:#2563EB">{total_incidents}</div>
    </div>
    """, unsafe_allow_html=True)
    col4.markdown(f"""
    <div class="metric-card" style="background:#FFF7ED">
        <div style="font-size:0.9rem;color:#6B7280">Tickets Created</div>
        <div class="big-number" style="color:#D97706">{tickets}</div>
    </div>
    """, unsafe_allow_html=True)
else:
    for c in [col1, col2, col3, col4]:
        c.info("No data yet. Run the agent to populate metrics.")

with st.sidebar:
    st.header("🤖 Controls")

    st.subheader("Generate Logs")
    log_count = st.number_input("Log lines", 50, 5000, 200, step=50)
    error_rate = st.slider("Error rate", 0.0, 0.5, 0.12, 0.01)
    if st.button("📄 Generate Batch Logs", use_container_width=True):
        output = run_log_generator(log_count, error_rate)
        st.code(output)
        st.rerun()

    st.divider()
    st.subheader("Simulate Incident")
    svc = st.selectbox("Service", ["payment-service", "auth-service", "api-gateway", "user-service", "notification-service", "order-service"])
    err_count = st.number_input("Error count", 5, 200, 47, step=5)
    region = st.selectbox("Region", ["in-mumbai", "in-delhi", "us-east", "eu-west", "ap-singapore"])
    if st.button("🚨 Simulate Incident", use_container_width=True):
        output = run_incident_sim(svc, err_count, region, 60)
        st.code(output)
        st.rerun()

    st.divider()
    st.subheader("Run Agent")
    if st.button("▶️ Run Agent Cycle", type="primary", use_container_width=True):
        output = run_agent_demo()
        st.code(output)
        st.rerun()

    st.divider()
    st.subheader("Digest")
    if st.button("📬 Generate Daily Digest", use_container_width=True):
        output = run_digest()
        st.code(output)
        st.rerun()

    st.divider()
    if st.button("🔄 Refresh Dashboard", use_container_width=True):
        st.rerun()

tab1, tab2, tab3 = st.tabs(["📊 Overview", "🚨 Incidents", "📈 Metrics Timeline"])

with tab1:
    if incidents:
        st.subheader("Recent Incidents")
        for inc in incidents[-10:][::-1]:
            sev = inc.get("severity", "unknown")
            color = {"critical": "#FEE2E2", "high": "#FEF3C7", "medium": "#DBEAFE", "low": "#F0FDF4"}.get(sev, "#F9FAFB")
            text_color = {"critical": "#DC2626", "high": "#D97706", "medium": "#2563EB", "low": "#059669"}.get(sev, "#6B7280")
            ts = parse_dt(inc.get("created_at")).strftime("%b %d, %H:%M") if inc.get("created_at") else ""

            with st.container():
                cols = st.columns([0.5, 2, 4, 0.5])
                cols[0].markdown(f"<span style='background:{color};color:{text_color};padding:2px 8px;border-radius:4px;font-weight:600;font-size:0.8rem'>{sev.upper()}</span>", unsafe_allow_html=True)
                cols[1].markdown(f"<span style='color:#6B7280;font-size:0.85rem'>{ts}</span>", unsafe_allow_html=True)
                cols[2].markdown(f"{inc.get('summary', '')[:120]}...")
                ticket = inc.get("ticket") or {}
                if ticket.get("ticket_url"):
                    cols[3].markdown(f"[🔗 #{ticket.get('ticket_id')}]({ticket['ticket_url']})")
                else:
                    cols[3].markdown("—")
                st.divider()
    else:
        st.info("No incidents recorded yet. Run the agent or simulate an incident.")

with tab2:
    if incidents:
        st.subheader("All Incidents")
        data = []
        for inc in incidents:
            data.append({
                "ID": inc.get("id", ""),
                "Time": parse_dt(inc.get("created_at")).strftime("%b %d %H:%M") if inc.get("created_at") else "",
                "Severity": inc.get("severity", "").upper(),
                "Summary": inc.get("summary", "")[:80],
                "Services": ", ".join(inc.get("services", []) or []),
                "Errors": inc.get("error_count", 0),
                "Ticket": (inc.get("ticket") or {}).get("ticket_url", "")
            })
        st.dataframe(data, use_container_width=True, hide_index=True)
    else:
        st.info("No incidents recorded yet.")

with tab3:
    if metrics:
        st.subheader("Error Count Over Time")
        timestamps = [parse_dt(m["timestamp"]) for m in metrics[-100:] if m.get("timestamp")]
        error_counts = [m.get("error_count", 0) for m in metrics[-100:]]

        fig = go.Figure()
        fig.add_trace(go.Scatter(
            x=timestamps, y=error_counts,
            mode="lines+markers",
            name="Errors",
            line=dict(color="#DC2626", width=2),
            marker=dict(size=4, color="#DC2626")
        ))
        fig.update_layout(
            xaxis_title="Time",
            yaxis_title="Error Count",
            hovermode="x unified",
            height=400,
            margin=dict(l=20, r=20, t=20, b=20)
        )
        st.plotly_chart(fig, use_container_width=True)

        st.subheader("Severity Distribution (Last 100 cycles)")
        severity_counts = {}
        for m in metrics[-100:]:
            s = m.get("severity", "none")
            severity_counts[s] = severity_counts.get(s, 0) + 1

        fig2 = px.pie(
            names=list(severity_counts.keys()),
            values=list(severity_counts.values()),
            color=list(severity_counts.keys()),
            color_discrete_map={"critical": "#DC2626", "high": "#D97706", "medium": "#2563EB", "low": "#059669", "none": "#9CA3AF"}
        )
        fig2.update_traces(textposition="inside", textinfo="label+percent")
        fig2.update_layout(height=350, margin=dict(l=20, r=20, t=20, b=20))
        st.plotly_chart(fig2, use_container_width=True)
    else:
        st.info("No metrics data yet. Run the agent to start collecting metrics.")
