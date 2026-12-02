import React, { useState } from "react";
import {
  Brain,
  AlertTriangle,
  Activity,
  CheckCircle,
} from "lucide-react";

function AIAssessment({ setNotification }) {
  const [description, setDescription] = useState("");
  const [assessment, setAssessment] = useState("");
  const [loading, setLoading] = useState(false);

  const handleAssessment = async (e) => {
    e.preventDefault();

    if (!description.trim()) {
      setNotification(
        "Please describe the emergency first."
      );
      return;
    }

    setLoading(true);
    setAssessment("");

    try {
      // Temporary prototype assessment.
      // Later this can be connected to your AI API.

      await new Promise((resolve) =>
        setTimeout(resolve, 1200)
      );

      const text = description.toLowerCase();

      let result = "Moderate";

      if (
        text.includes("unconscious") ||
        text.includes("severe bleeding") ||
        text.includes("not breathing") ||
        text.includes("chest pain") ||
        text.includes("critical")
      ) {
        result = "Critical";
      } else if (
        text.includes("fracture") ||
        text.includes("injury") ||
        text.includes("accident") ||
        text.includes("pain")
      ) {
        result = "High";
      }

      setAssessment(result);

      setNotification(
        "Emergency severity assessment completed."
      );
    } catch (error) {
      console.error(error);

      setNotification(
        "Unable to complete the assessment."
      );
    } finally {
      setLoading(false);
    }
  };

  const getAssessmentMessage = () => {
    if (assessment === "Critical") {
      return "Immediate emergency medical assistance is recommended.";
    }

    if (assessment === "High") {
      return "The situation may require urgent medical attention.";
    }

    if (assessment === "Moderate") {
      return "Medical attention may be required depending on the situation.";
    }

    return "";
  };

  return (
    <section className="page-section">

      {/* Heading */}
      <div className="page-heading">
        <div>
          <h1>AI Emergency Assessment</h1>

          <p>
            Describe the emergency to estimate its
            severity.
          </p>
        </div>
      </div>


      {/* Information */}
      <div className="content-card">

        <div className="card-icon">
          <Brain size={28} />
        </div>

        <h2>Emergency Severity Analysis</h2>

        <p>
          Enter a short description of the emergency.
          The system will provide a prototype severity
          assessment.
        </p>

      </div>


      {/* Assessment Form */}
      <form
        className="content-card"
        onSubmit={handleAssessment}
      >

        <div className="form-group">

          <label>
            Emergency Description
          </label>

          <textarea
            value={description}
            onChange={(e) =>
              setDescription(e.target.value)
            }
            placeholder="Example: Road accident with serious injury..."
            rows="6"
          />

        </div>


        <button
          type="submit"
          className="primary-button"
          disabled={loading}
        >
          <Brain size={19} />

          {loading
            ? "Analyzing..."
            : "Assess Emergency"}
        </button>

      </form>


      {/* Result */}
      {assessment && (

        <div className="content-card assessment-result">

          <div className="assessment-result-header">

            {assessment === "Critical" ? (
              <AlertTriangle size={30} />
            ) : (
              <Activity size={30} />
            )}

            <div>

              <h2>
                Assessment Result
              </h2>

              <span
                className={`status-pill ${
                  assessment === "Critical"
                    ? "danger"
                    : assessment === "High"
                    ? "warning"
                    : "completed"
                }`}
              >
                {assessment} Severity
              </span>

            </div>

          </div>


          <p>
            {getAssessmentMessage()}
          </p>


          <div className="assessment-note">

            <CheckCircle size={19} />

            <span>
              This is a prototype AI assessment and
              should not replace professional medical
              evaluation.
            </span>

          </div>

        </div>

      )}

    </section>
  );
}

export default AIAssessment;