import React, { useState } from "react";
import {
  Brain,
  AlertTriangle,
  Activity,
  CheckCircle,
  Siren,
} from "lucide-react";
import { assessEmergencySeverity } from "../services/emergencyService";

function AIAssessment({ setNotification, onReportFromAI }) {
  const [description, setDescription] = useState("");
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleAssessment = async (e) => {
    e.preventDefault();

    if (!description.trim()) {
      setNotification("Please describe the emergency first.");
      return;
    }

    setLoading(true);
    setAssessment(null);
    setError("");

    try {
      const result = await assessEmergencySeverity(description.trim());
      setAssessment(result);
      setNotification(
        result.analysisMethod === "ai"
          ? "AI emergency severity assessment completed."
          : "Rule-based fallback assessment completed."
      );
    } catch (assessmentError) {
      setError(assessmentError.message || "Unable to assess this emergency.");
      setNotification("Emergency assessment failed.");
    } finally {
      setLoading(false);
    }
  };

  const severityLabel = assessment?.severity || "";

  return (
    <section className="page-section">
      {/* Heading */}
      <div className="page-heading">
        <div>
          <h1>AI Emergency Assessment</h1>
          <p>Describe the emergency to estimate its severity and triage needs.</p>
        </div>
      </div>

      {/* Information */}
      <div className="content-card">
        <div className="card-icon">
          <Brain size={28} />
        </div>
        <h2>Emergency Severity Analysis</h2>
        <p>
          Enter a short description of the emergency. The triage engine estimates
          severity, recommended hospital facilities, and first-aid priorities.
        </p>
      </div>

      {/* Assessment Form */}
      <form className="content-card" onSubmit={handleAssessment}>
        {error && <div className="responder-toast error" role="alert">{error}</div>}
        <div className="form-group">
          <label>Emergency Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Example: Road accident with serious injury and heavy bleeding..."
            rows="6"
          />
        </div>

        <button type="submit" className="primary-button" disabled={loading}>
          <Brain size={19} />
          {loading ? "Analyzing..." : "Assess Emergency"}
        </button>
      </form>

      {/* Result */}
      {assessment && (
        <div className="content-card assessment-result">
          <div className="assessment-result-header">
            {severityLabel === "Critical" ? (
              <AlertTriangle size={30} />
            ) : (
              <Activity size={30} />
            )}

            <div>
              <h2>Assessment Result</h2>
              <span
                className={`status-pill ${
                  severityLabel === "Critical"
                    ? "danger"
                    : severityLabel === "High"
                    ? "warning"
                    : "completed"
                }`}
              >
                {severityLabel} Severity
                {assessment.score ? ` (${assessment.score}/100)` : ""}
              </span>
            </div>
          </div>

          <p>{assessment.summary}</p>

          {assessment.requiredFacilities?.length > 0 && (
            <div className="assessment-meta-block">
              <h4>Recommended Hospital Capabilities</h4>
              <div className="facility-chip-row">
                {assessment.requiredFacilities.map((fac) => (
                  <span key={fac} className="facility-tag">
                    {fac}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="assessment-note">
            <span>
              Method: {assessment.analysisMethod === "ai" ? "AI service" : "rule-based fallback"}
              {assessment.fallbackReason ? ` — ${assessment.fallbackReason}` : ""}
              {assessment.imageAnalyzed ? " · Uploaded image analyzed" : ""}
            </span>
          </div>

          {onReportFromAI && (
            <button
              type="button"
              className="primary-button"
              onClick={() =>
                onReportFromAI({
                  description: description.trim()
                })
              }
            >
              <Siren size={18} />
              Report This Emergency Now
            </button>
          )}

          <div className="assessment-note">
            <CheckCircle size={19} />
            <span>
              This triage assessment is decision support and should not replace
              professional medical evaluation.
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

export default AIAssessment;
