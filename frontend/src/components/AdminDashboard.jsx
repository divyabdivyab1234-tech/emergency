import React, { useState, useEffect } from "react";
import {
  ShieldAlert,
  AlertTriangle,
  Truck,
  Hospital,
  Activity,
  MapPin,
  RefreshCw,
  Flame,
  CheckCircle,
  Clock,
  Sparkles,
  Phone,
  Filter,
  Eye,
  Radio
} from "lucide-react";

export default function AdminDashboard() {
  const [stats, setStats] = useState({
    totalEmergencies: 5,
    activeEmergencies: 3,
    activeAmbulances: 2,
    hospitalsOnline: 5,
    totalAvailableIcu: 56,
    totalAvailableGeneral: 367
  });

  const [heatmapPoints, setHeatmapPoints] = useState([
    {
      id: "e1",
      lat: 12.9754,
      lng: 77.6067,
      weight: 3,
      severity: "Severe",
      incidentType: "Road Accident",
      status: "en_route",
      address: "MG Road Junction, Bengaluru",
      createdAt: new Date().toISOString()
    },
    {
      id: "e2",
      lat: 12.9719,
      lng: 77.6412,
      weight: 3,
      severity: "Severe",
      incidentType: "Cardiac Emergency",
      status: "assigned",
      address: "Indiranagar 100ft Road, Bengaluru",
      createdAt: new Date(Date.now() - 3600000).toISOString()
    },
    {
      id: "e3",
      lat: 12.9172,
      lng: 77.6228,
      weight: 2,
      severity: "Moderate",
      status: "pending",
      address: "Silk Board Flyover, Bengaluru",
      createdAt: new Date(Date.now() - 7200000).toISOString()
    },
    {
      id: "e4",
      lat: 12.9304,
      lng: 77.5838,
      weight: 2,
      severity: "Moderate",
      status: "resolved",
      address: "Jayanagar 4th Block, Bengaluru",
      createdAt: new Date(Date.now() - 86400000).toISOString()
    },
    {
      id: "e5",
      lat: 13.0358,
      lng: 77.597,
      weight: 3,
      severity: "Severe",
      status: "resolved",
      address: "Hebbal Outer Ring Road, Bengaluru",
      createdAt: new Date(Date.now() - 172800000).toISOString()
    }
  ]);

  const [emergencies, setEmergencies] = useState([]);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [filterSeverity, setFilterSeverity] = useState("all");
  const [loading, setLoading] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [mapMode, setMapMode] = useState("heatmap"); // "heatmap" or "pins"

  // Fetch admin stats & heatmap data
  const fetchData = async () => {
    setLoading(true);
    try {
      const statsRes = await fetch("http://localhost:5000/api/admin/stats");
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        if (statsData.success) {
          setStats(statsData.data);
        }
      }

      const heatRes = await fetch("http://localhost:5000/api/admin/heatmap");
      if (heatRes.ok) {
        const heatData = await heatRes.json();
        if (heatData.success && heatData.points.length > 0) {
          setHeatmapPoints(heatData.points);
        }
      }

      const emgRes = await fetch("http://localhost:5000/api/admin/emergencies");
      if (emgRes.ok) {
        const emgData = await emgRes.json();
        if (emgData.success && emgData.emergencies.length > 0) {
          setEmergencies(emgData.emergencies);
        }
      }
    } catch (err) {
      console.log("Using local offline admin metrics.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Seed demo data for presentation
  const handleSeedDemo = async () => {
    setLoading(true);
    try {
      const res = await fetch("http://localhost:5000/api/admin/seed", {
        method: "POST"
      });
      const data = await res.json();
      if (data.success) {
        setFeedbackMsg("✅ Live presentation demo data initialized successfully!");
        fetchData();
      } else {
        setFeedbackMsg("Demo seed completed (local mode).");
      }
    } catch (err) {
      setFeedbackMsg("Server offline. Using pre-loaded demo records.");
    } finally {
      setLoading(false);
      setTimeout(() => setFeedbackMsg(""), 4000);
    }
  };

  // Update status of an emergency
  const handleUpdateStatus = async (id, newStatus) => {
    try {
      const res = await fetch(`http://localhost:5000/api/admin/emergencies/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      // Local fallback
      setEmergencies((prev) =>
        prev.map((e) => (e._id === id || e.id === id ? { ...e, status: newStatus } : e))
      );
    }
  };

  // Filtered heatmap points
  const visiblePoints = heatmapPoints.filter((pt) => {
    if (filterSeverity === "all") return true;
    return pt.severity.toLowerCase() === filterSeverity.toLowerCase();
  });

  return (
    <div className="admin-container">
      {/* Header bar */}
      <div className="admin-header">
        <div>
          <span className="eyebrow">MEMBER 3 · CENTRAL CONTROL ROOM</span>
          <h2>Admin Dashboard & Incident Heatmap</h2>
          <p>Real-time citywide emergency dispatch, bed availability, and high-risk accident hotspots</p>
        </div>
        <div className="admin-header-actions">
          <button className="admin-btn seed-btn" onClick={handleSeedDemo} disabled={loading}>
            <Sparkles size={16} /> Seed Presentation Data
          </button>
          <button className="admin-btn refresh-btn" onClick={fetchData} disabled={loading}>
            <RefreshCw size={16} className={loading ? "spin-icon" : ""} /> Refresh Live
          </button>
        </div>
      </div>

      {feedbackMsg && <div className="admin-toast">{feedbackMsg}</div>}

      {/* 4 Summary Cards */}
      <div className="admin-kpi-grid">
        <div className="kpi-card total-emg">
          <div className="kpi-icon-wrap">
            <ShieldAlert size={26} />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">TOTAL EMERGENCIES</span>
            <div className="kpi-val">{stats.totalEmergencies}</div>
            <span className="kpi-sub">All logged incidents</span>
          </div>
        </div>

        <div className="kpi-card active-emg">
          <div className="kpi-icon-wrap urgent">
            <Flame size={26} />
          </div>
          <div className="kpi-content">
            <div className="kpi-header-row">
              <span className="kpi-label">ACTIVE EMERGENCIES</span>
              <span className="kpi-pulse-badge">LIVE ALERT</span>
            </div>
            <div className="kpi-val red-text">{stats.activeEmergencies}</div>
            <span className="kpi-sub">Requires urgent attention</span>
          </div>
        </div>

        <div className="kpi-card active-amb">
          <div className="kpi-icon-wrap yellow">
            <Truck size={26} />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">ACTIVE AMBULANCES</span>
            <div className="kpi-val">{stats.activeAmbulances}</div>
            <span className="kpi-sub">Dispatched & en route</span>
          </div>
        </div>

        <div className="kpi-card hospitals-online">
          <div className="kpi-icon-wrap green">
            <Hospital size={26} />
          </div>
          <div className="kpi-content">
            <span className="kpi-label">HOSPITALS ONLINE</span>
            <div className="kpi-val">{stats.hospitalsOnline}</div>
            <span className="kpi-sub">
              {stats.totalAvailableIcu} ICU · {stats.totalAvailableGeneral} General Beds Free
            </span>
          </div>
        </div>
      </div>

      {/* Map Section: Accident Heatmap Layer */}
      <div className="heatmap-section-card">
        <div className="heatmap-header">
          <div className="heatmap-title">
            <Radio size={20} className="radio-pulse" />
            <div>
              <h3>Accident Heatmap & Hotspot Analysis</h3>
              <p>Visual density map of past collision zones to optimize ambulance patrol positioning</p>
            </div>
          </div>

          <div className="heatmap-controls">
            <div className="filter-pill-group">
              <Filter size={15} style={{ marginRight: 6 }} />
              <button
                className={`filter-btn ${filterSeverity === "all" ? "active" : ""}`}
                onClick={() => setFilterSeverity("all")}
              >
                All ({heatmapPoints.length})
              </button>
              <button
                className={`filter-btn severe ${filterSeverity === "severe" ? "active" : ""}`}
                onClick={() => setFilterSeverity("severe")}
              >
                Severe
              </button>
              <button
                className={`filter-btn moderate ${filterSeverity === "moderate" ? "active" : ""}`}
                onClick={() => setFilterSeverity("moderate")}
              >
                Moderate
              </button>
            </div>

            <div className="mode-toggle">
              <button
                className={`mode-btn ${mapMode === "heatmap" ? "active" : ""}`}
                onClick={() => setMapMode("heatmap")}
              >
                Heatmap Circles
              </button>
              <button
                className={`mode-btn ${mapMode === "pins" ? "active" : ""}`}
                onClick={() => setMapMode("pins")}
              >
                Incident Pins
              </button>
            </div>
          </div>
        </div>

        {/* Heatmap Visual Canvas / Map Container */}
        <div className="heatmap-viewport">
          <div className="map-grid-overlay"></div>

          {/* City Landmark Context Markers */}
          <div className="city-center-badge">
            <MapPin size={14} /> Bengaluru Metro Control Zone
          </div>

          {/* Render Heatmap Circles or Pins */}
          {visiblePoints.map((pt, index) => {
            // Normalize lat/lng to percentage in viewport
            // Bengaluru bounds roughly: Lat: 12.80 to 13.05, Lng: 77.55 to 77.70
            const minLat = 12.8;
            const maxLat = 13.06;
            const minLng = 77.55;
            const maxLng = 77.71;

            const topPercent = Math.max(
              12,
              Math.min(88, 100 - ((pt.lat - minLat) / (maxLat - minLat)) * 100)
            );
            const leftPercent = Math.max(
              12,
              Math.min(88, ((pt.lng - minLng) / (maxLng - minLng)) * 100)
            );

            const isSevere = pt.severity === "Severe";

            return (
              <div
                key={pt.id || index}
                className="heatmap-point-anchor"
                style={{ top: `${topPercent}%`, left: `${leftPercent}%` }}
                onClick={() => setSelectedPoint(pt)}
              >
                {mapMode === "heatmap" ? (
                  <div className={`heat-pulse-circle ${isSevere ? "severe" : "moderate"}`}>
                    <span className="heat-core"></span>
                  </div>
                ) : (
                  <div className={`pin-marker ${isSevere ? "severe-pin" : "mod-pin"}`}>
                    <MapPin size={18} />
                  </div>
                )}
                <div className="point-mini-tag">{pt.address.split(",")[0]}</div>
              </div>
            );
          })}

          {/* Interactive Inspection Card when user clicks any hotspot */}
          {selectedPoint && (
            <div className="hotspot-inspector-card">
              <div className="inspector-top">
                <span className={`badge ${selectedPoint.severity.toLowerCase()}`}>
                  {selectedPoint.severity}
                </span>
                <span className="status-badge">{selectedPoint.status}</span>
                <button className="close-btn" onClick={() => setSelectedPoint(null)}>
                  ✕
                </button>
              </div>
              <h4>{selectedPoint.incidentType || "Accident Incident"}</h4>
              <p className="inspector-address">
                <MapPin size={14} /> {selectedPoint.address}
              </p>
              <div className="inspector-meta">
                <div>
                  <small>COORDINATES</small>
                  <strong>
                    {selectedPoint.lat.toFixed(4)}, {selectedPoint.lng.toFixed(4)}
                  </strong>
                </div>
                <div>
                  <small>REPORTED AT</small>
                  <strong>{new Date(selectedPoint.createdAt).toLocaleTimeString()}</strong>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Legend */}
        <div className="heatmap-legend">
          <div className="legend-item">
            <span className="legend-blob severe"></span>
            <span>High Severity Hotspot (Cluster risk)</span>
          </div>
          <div className="legend-item">
            <span className="legend-blob moderate"></span>
            <span>Moderate Severity Incident</span>
          </div>
          <div className="legend-item">
            <span className="legend-dot green"></span>
            <span>Live Socket.IO Stream Active</span>
          </div>
        </div>
      </div>

      {/* Emergency Management Log Table */}
      <div className="admin-table-card">
        <div className="table-header-row">
          <div>
            <h3>Central Emergency Incident Records</h3>
            <p>Direct feed from Member 1's SOS triggers and accident reports</p>
          </div>
          <span className="record-count">{visiblePoints.length} Incidents Logged</span>
        </div>

        <div className="table-responsive">
          <table className="admin-table">
            <thead>
              <tr>
                <th>INCIDENT & LOCATION</th>
                <th>SEVERITY</th>
                <th>REPORTED</th>
                <th>STATUS</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {visiblePoints.map((item, idx) => (
                <tr key={item.id || idx}>
                  <td>
                    <strong>{item.incidentType || "Emergency Incident"}</strong>
                    <div className="table-sub">{item.address}</div>
                  </td>
                  <td>
                    <span className={`severity-tag ${item.severity.toLowerCase()}`}>
                      {item.severity}
                    </span>
                  </td>
                  <td>{new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
                  <td>
                    <span className={`status-pill ${item.status}`}>
                      {item.status.replace("_", " ").toUpperCase()}
                    </span>
                  </td>
                  <td>
                    <select
                      className="status-select"
                      value={item.status}
                      onChange={(e) => handleUpdateStatus(item.id, e.target.value)}
                    >
                      <option value="pending">Pending</option>
                      <option value="assigned">Assigned</option>
                      <option value="en_route">En Route</option>
                      <option value="hospital_admitted">Admitted</option>
                      <option value="resolved">Resolved</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
