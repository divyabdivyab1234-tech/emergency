import React, { useState } from "react";
import {
  Brain,
  AlertTriangle,
  Activity,
  CheckCircle,
  Siren,
} from "lucide-react";
import { assessEmergencySeverity } from "../services/emergencyService";

const localFallbackAssessment = (description) => {
  const text = description.toLowerCase();
  if (
    text.includes("unconscious") ||
    text.includes("severe bleeding") ||
    text.includes("not breathing") ||
    text.includes("chest pain") ||
    text.includes("critical")
  ) {
    return {
      severity: "Critical",
      score: 90,
      summary: "Immediate emergency medical assistance is recommended.",
      recommendedFacilities: ["Emergency Department", "ICU", "Trauma Care", "Ambulance"],
      firstAidSteps: [
        "Activate Emergency SOS immediately and keep the airway clear.",
        "Apply direct pressure if there is active bleeding."
      ]
    };
  }
  if (
    text.includes("fracture") ||
    text.includes("injury") ||
    text.includes("accident") ||
    text.includes("pain")
  ) {
    return {
      severity: "High",
      score: 70,
      summary: "The situation may require urgent medical attention.",
      recommendedFacilities: ["Emergency Department", "Trauma Care", "Ambulance"],
      firstAidSteps: [
        "Keep the scene safe and avoid moving injured limbs unnecessarily."
      ]
    };
  }
  return {
    severity: "Moderate",
    score: 45,
    summary: "Medical attention may be required depending on the situation.",
    recommendedFacilities: ["Emergency Department"],
    firstAidSteps: [
      "Keep the patient calm and monitor symptoms."
    ]
  };
};

function AIAssessment({ setNotification, onReportFromAI }) {
  const [description, setDescription] = useState("");
  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleAssessment = async (e) => {
    e.preventDefault();

    if (!description.trim()) {
      setNotification("Please describe the emergency first.");
      return;
    }

    setLoading(true);
    setAssessment(null);

    try {
      const result = await assessEmergencySeverity(description.trim());
      setAssessment(result);
      setNotification("Emergency severity assessment completed.");
    } catch {
      const fallback = localFallbackAssessment(description.trim());
      setAssessment(fallback);
      setNotification("Emergency severity assessment completed (offline mode).");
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

          {assessment.recommendedFacilities?.length > 0 && (
            <div className="assessment-meta-block">
              <h4>Recommended Hospital Capabilities</h4>
              <div className="facility-chip-row">
                {assessment.recommendedFacilities.map((fac) => (
                  <span key={fac} className="facility-tag">
                    {fac}
                  </span>
                ))}
              </div>
            </div>
          )}

          {assessment.firstAidSteps?.length > 0 && (
            <div className="assessment-meta-block">
              <h4>Immediate First-Aid Guidance</h4>
              <ul className="first-aid-list">
                {assessment.firstAidSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
            </div>
          )}

          {onReportFromAI && (
            <button
              type="button"
              className="primary-button"
              onClick={() =>
                onReportFromAI({
                  description: description.trim(),
                  severity: severityLabel === "High" ? "Severe" : severityLabel,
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
