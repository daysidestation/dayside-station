import React, { useState, useEffect, useRef } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import FitnessChart from "../FitnessChart/FitnessChart.jsx";
import "./SessionBrowserApp.scss";

const Calendar = ({ year, month, selectedDate, activeDates, onSelectDate, onMonthChange }) => {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay(); // 0 = Sunday
  
  const days = [];
  for (let i = 0; i < firstDay; i++) {
    days.push(<div key={`empty-${i}`} className="calendar-day empty"></div>);
  }
  
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isSelected = dateStr === selectedDate;
    const hasData = activeDates.includes(dateStr);
    
    days.push(
      <div 
        key={d} 
        className={`calendar-day ${isSelected ? 'selected' : ''} ${hasData ? 'has-data' : ''}`}
        onClick={() => onSelectDate(dateStr)}
      >
        {d}
        {hasData && <div className="dot"></div>}
      </div>
    );
  }

  const handlePrev = () => {
    if (month === 0) onMonthChange(year - 1, 11);
    else onMonthChange(year, month - 1);
  };

  const handleNext = () => {
    if (month === 11) onMonthChange(year + 1, 0);
    else onMonthChange(year, month + 1);
  };

  return (
    <div className="calendar">
      <div className="calendar-header">
        <button onClick={handlePrev}>&lt;</button>
        <span>{new Date(year, month).toLocaleString('default', { month: 'long', year: 'numeric' })}</span>
        <button onClick={handleNext}>&gt;</button>
      </div>
      <div className="calendar-grid">
        <div className="day-label">Sun</div>
        <div className="day-label">Mon</div>
        <div className="day-label">Tue</div>
        <div className="day-label">Wed</div>
        <div className="day-label">Thu</div>
        <div className="day-label">Fri</div>
        <div className="day-label">Sat</div>
        {days}
      </div>
    </div>
  );
};

/** Sessions of a day: a time and a length over who took part. */
function SessionListShape() {
  return <div className="session-list">{[1, 2, 3].map(n => <div key={n} className="session-card">
    <div className="meta"><SkeletonText width="5ch" /></div>
    <div className="participants"><SkeletonText width="65%" /></div>
  </div>)}</div>;
}

function SessionChartShape() {
  return <div className="session-detail__content"><Skeleton height="100%" radius="sm" /></div>;
}

const SessionBrowserApp = () => {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState(null);
  const pickedRef = useRef(false);
  
  const [activeDates, setActiveDates] = useState([]);
  const [sessions, setSessions] = useState({ outcome: 'loading', rows: [] });
  const asked = useRef(null);
  const [selectedSessionId, setSelectedSessionId] = useState(null);
  const [sessionDetail, setSessionDetail] = useState({ outcome: 'loading' });
  const shown = useRef(null);

  useEffect(() => {
    fetchActiveDates();
  }, []);

  useEffect(() => {
    if (selectedDate) {
      fetchSessions(selectedDate);
    }
  }, [selectedDate]);

  useEffect(() => {
    if (selectedSessionId) {
      fetchSessionDetail(selectedSessionId);
    } else {
      shown.current = null;
    }
  }, [selectedSessionId]);

  const selectDate = (date) => {
    pickedRef.current = true;
    setSelectedDate(date);
  };

  /** The latest day with a workout, or today when there is none. A day somebody picked meanwhile stays. */
  const openOnLatest = (dates) => {
    if (pickedRef.current) return;
    const latest = [...dates].sort().at(-1) || todayKey;
    const [year, month] = latest.split('-').map(Number);
    setSelectedDate(latest);
    setViewYear(year);
    setViewMonth(month - 1);
  };

  const fetchActiveDates = async () => {
    let dates = [];
    try {
      const res = await fetch('/api/v1/fitness/sessions/dates');
      if (res.ok) {
        const data = await res.json();
        dates = data.dates || [];
        setActiveDates(dates);
      }
    } catch (err) {
      console.error('Failed to fetch active dates', err);
    }
    openOnLatest(dates);
  };

  const fetchSessions = async (date) => {
    asked.current = date;
    setSessions({ outcome: 'loading', rows: [] });
    setSelectedSessionId(null);
    let answer = { outcome: 'failed', rows: [] };
    try {
      const res = await fetch(`/api/v1/fitness/sessions?date=${date}`);
      if (res.ok) {
        const rows = (await res.json()).sessions || [];
        answer = { outcome: rows.length ? 'loaded' : 'empty', rows };
      }
    } catch (err) {
      console.error('Failed to fetch sessions', err);
    }
    // Another day may have been picked meanwhile.
    if (asked.current === date) setSessions(answer);
  };

  const fetchSessionDetail = async (sessionId) => {
    shown.current = sessionId;
    setSessionDetail({ outcome: 'loading' });
    let answer = { outcome: 'failed' };
    try {
      const res = await fetch(`/api/v1/fitness/sessions/${sessionId}`);
      if (res.ok) {
        const data = await res.json();
        if (data.session) answer = { outcome: 'loaded', session: data.session };
      }
    } catch (err) {
      console.error('Failed to fetch session detail', err);
    }
    if (shown.current === sessionId) setSessionDetail(answer);
  };

  const formatDuration = (ms) => {
    if (!ms) return '0m';
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return `${minutes}m ${seconds}s`;
  };

  const formatTime = (timestamp) => {
    if (!timestamp) return '-';
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="session-browser-app">
      <div className="browser-layout">
        <div className="sidebar">
          <Calendar 
            year={viewYear} 
            month={viewMonth} 
            selectedDate={selectedDate}
            activeDates={activeDates}
            onSelectDate={selectDate}
            onMonthChange={(y, m) => { pickedRef.current = true; setViewYear(y); setViewMonth(m); }}
          />
          
          <div className="session-list-container">
            <h3>{selectedDate ? `Sessions for ${selectedDate}` : 'Sessions'}</h3>
            <DataSlot componentId="SessionBrowserApp" regionId="SessionList" name="sessions" outcome={sessions.outcome} placeholder={SessionListShape}
              empty={<div className="empty-state">No sessions</div>} onRetry={() => fetchSessions(selectedDate)}>
            <div className="session-list">
              {sessions.rows.map((session) => (
                <div 
                  key={session.sessionId} 
                  className={`session-card ${selectedSessionId === session.sessionId ? 'selected' : ''}`}
                  onClick={() => setSelectedSessionId(session.sessionId === selectedSessionId ? null : session.sessionId)}
                >
                  <div className="meta">
                    <span>{formatTime(session.startTime)}</span>
                    <span>{formatDuration(session.durationMs)}</span>
                  </div>
                  <div className="participants">
                    👥 {Object.entries(session.participants || {}).map(([id, person]) => person?.displayName || id).join(', ')}
                  </div>
                </div>
              ))}
            </div>
            </DataSlot>
          </div>
        </div>

        <div className="main-content">
          {selectedSessionId ? (
            <DataSlot componentId="SessionBrowserApp" regionId="SessionChart" className="session-detail" name="details" outcome={sessionDetail.outcome}
              placeholder={SessionChartShape} onRetry={() => fetchSessionDetail(selectedSessionId)}>
              <div className="session-detail__content">
                <FitnessChart
                  sessionData={sessionDetail.session}
                  mode="standalone"
                  onClose={() => setSelectedSessionId(null)}
                />
              </div>
            </DataSlot>
          ) : (
            <div className="placeholder">
              Select a session to view details
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SessionBrowserApp;
