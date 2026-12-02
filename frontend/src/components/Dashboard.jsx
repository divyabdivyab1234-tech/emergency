import React from "react";
import {
  Siren,
  Hospital,
  Ambulance,
  Brain,
  MapPin,
  Activity,
} from "lucide-react";

function Dashboard({
  navigate,
  handleSOS,
  sosProcessing = false,
  serverStatus,
}) {
  return (
    <section className="page-section">

      {/* Heading */}
      <div className="page-heading">
        <div>
          <h1>Emergency Dashboard</h1>
          <p>
            Quick access to emergency response services.
          </p>
        </div>

        <div className="server-status">
          <span
            className={`status-dot ${
              serverStatus === "Online" ? "online" : ""
            }`}
          />

          System {serverStatus}
        </div>
      </div>

      {/* SOS */}
      <div className="sos-card">

        <div className="sos-content">
          <div className="sos-icon">
            <Siren size={35} />
          </div>

          <h2>Emergency SOS</h2>

          <p>
            Need immediate assistance?
            Activate emergency response.
          </p>

          <button
            type="button"
            className="sos-button"
            onClick={handleSOS}
            disabled={sosProcessing}
            aria-label={sosProcessing ? "Activating Emergency SOS" : "Activate Emergency SOS"}
          >
            <Siren size={20} />
            {sosProcessing ? "Activating SOS..." : "ACTIVATE SOS"}
          </button>
        </div>
      </div>

      {/* Quick Actions */}
      <h2 className="section-title">
        Quick Actions
      </h2>

      <div className="quick-actions">

        <button
          className="quick-card quick-card-report"
          onClick={() => navigate("report")}
        >
          <div className="quick-icon quick-icon-report">
            <Siren size={26} />
          </div>

          <h3>Report Emergency</h3>

          <p>
            Report an accident or emergency
            situation.
          </p>
        </button>


        <button
          className="quick-card quick-card-hospitals"
          onClick={() => navigate("hospitals")}
        >
          <div className="quick-icon quick-icon-hospitals">
            <Hospital size={26} />
          </div>

          <h3>Find Hospitals</h3>

          <p>
            Find nearby hospitals and
            available facilities.
          </p>
        </button>


        <button
          className="quick-card quick-card-tracking"
          onClick={() => navigate("tracking")}
        >
          <div className="quick-icon quick-icon-tracking">
            <Ambulance size={26} />
          </div>

          <h3>Track Ambulance</h3>

          <p>
            Track emergency ambulance
            response.
          </p>
        </button>


        <button
          className="quick-card quick-card-ai"
          onClick={() => navigate("ai")}
        >
          <div className="quick-icon quick-icon-ai">
            <Brain size={26} />
          </div>

          <h3>AI Assessment</h3>

          <p>
            Assess emergency severity using
            AI assistance.
          </p>
        </button>

      </div>


      {/* Emergency Status */}
      <h2 className="section-title">
        Emergency Response
      </h2>

      <div className="dashboard-grid">

        <div className="content-card">

          <div className="card-icon">
            <MapPin size={24} />
          </div>

          <h3>Live Location</h3>

          <p>
            Your emergency location can be
            shared with response services.
          </p>

          <button
            className="outline-button"
            onClick={() => navigate("report")}
          >
            Report Emergency
          </button>

        </div>


        <div className="content-card">

          <div className="card-icon">
            <Activity size={24} />
          </div>

          <h3>Response Status</h3>

          <p>
            Emergency response services are
            ready to assist.
          </p>

          <button
            className="outline-button"
            onClick={() => navigate("tracking")}
          >
            View Tracking
          </button>

        </div>

      </div>

    </section>
  );
}

export default Dashboard;