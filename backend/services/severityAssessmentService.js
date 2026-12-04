const CRITICAL_KEYWORDS = [
  "unconscious",
  "not breathing",
  "stopped breathing",
  "cardiac arrest",
  "heart attack",
  "chest pain",
  "severe bleeding",
  "heavy bleeding",
  "head injury",
  "head trauma",
  "unresponsive",
  "stroke",
  "seizure",
  "choking",
  "burn",
  "critical",
  "pile-up",
  "trapped",
  "amputation",
  "anaphylaxis"
];

const HIGH_KEYWORDS = [
  "fracture",
  "broken",
  "bleeding",
  "accident",
  "collision",
  "crash",
  "injury",
  "pain",
  "difficulty breathing",
  "shortness of breath",
  "fainted",
  "dizzy",
  "vomiting",
  "asthma",
  "diabetic"
];

const MEDICAL_RISK_KEYWORDS = [
  { keyword: "heart", label: "Cardiac history" },
  { keyword: "cardiac", label: "Cardiac history" },
  { keyword: "hypertension", label: "Hypertension" },
  { keyword: "asthma", label: "Respiratory condition (asthma)" },
  { keyword: "copd", label: "Respiratory condition (COPD)" },
  { keyword: "diabetes", label: "Diabetes" },
  { keyword: "epilepsy", label: "Seizure disorder" },
  { keyword: "blood thinner", label: "Anticoagulant therapy" },
  { keyword: "warfarin", label: "Anticoagulant therapy" },
  { keyword: "clopidogrel", label: "Antiplatelet therapy" },
  { keyword: "insulin", label: "Insulin-dependent therapy" }
];

const analyzeEmergencyAssessment = ({
  description = "",
  incidentType = "",
  symptoms = [],
  medicalContext = null,
  imageProvided = false
} = {}) => {
  const symptomList = Array.isArray(symptoms)
    ? symptoms.map((item) => String(item).trim()).filter(Boolean)
    : typeof symptoms === "string"
      ? symptoms.split(",").map((item) => item.trim()).filter(Boolean)
      : [];

  const text = `${incidentType} ${description} ${symptomList.join(" ")}`.toLowerCase();
  const matchedCritical = CRITICAL_KEYWORDS.filter((kw) => text.includes(kw));
  const matchedHigh = HIGH_KEYWORDS.filter((kw) => text.includes(kw));

  const patientRiskFactors = [];
  if (medicalContext && typeof medicalContext === "object") {
    const medText = [
      medicalContext.medicalConditions,
      medicalContext.currentMedications,
      medicalContext.medicalHistory,
      medicalContext.allergies
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    for (const entry of MEDICAL_RISK_KEYWORDS) {
      if (medText.includes(entry.keyword) && !patientRiskFactors.includes(entry.label)) {
        patientRiskFactors.push(entry.label);
      }
    }
    if (
      medicalContext.allergies &&
      String(medicalContext.allergies).trim() &&
      String(medicalContext.allergies).trim().toLowerCase() !== "none reported"
    ) {
      patientRiskFactors.push(`Reported allergy: ${String(medicalContext.allergies).trim()}`);
    }
  }

  let severity = "Moderate";
  let score = 45;
  let summary =
    "Preliminary rule-based triage recommends medical evaluation. Monitor symptoms closely and escalate if condition worsens.";
  const recommendedFacilities = ["Emergency Department"];
  const firstAidSteps = [
    "Keep the patient calm, seated or lying comfortably, and monitor responsiveness.",
    "Share available medical profile details (blood group, allergies, medications) with authorized responders."
  ];

  const isCardiacIncident =
    text.includes("cardiac") ||
    incidentType.toLowerCase() === "cardiac emergency";
  const isRespiratoryIncident =
    text.includes("breathing") ||
    incidentType.toLowerCase() === "respiratory distress";

  if (matchedCritical.length > 0 || isCardiacIncident) {
    severity = "Critical";
    score = Math.min(98, 82 + matchedCritical.length * 4 + (patientRiskFactors.length > 0 ? 3 : 0));
    summary =
      "Preliminary rule-based triage indicates critical urgency. Immediate emergency intervention and ambulance dispatch are recommended.";
    recommendedFacilities.push("ICU", "Trauma Care", "Ventilator", "Oxygen", "Ambulance");
    if (text.includes("bleeding") || text.includes("blood") || patientRiskFactors.includes("Anticoagulant therapy")) {
      recommendedFacilities.push("Blood Bank");
    }
    firstAidSteps.unshift(
      "Keep the airway clear; do not move the victim unnecessarily if spinal or head trauma is suspected."
    );
    if (text.includes("bleeding")) {
      firstAidSteps.push("Apply firm, direct pressure with a clean cloth to control bleeding.");
    }
    if (text.includes("not breathing") || text.includes("stopped breathing") || text.includes("cardiac")) {
      firstAidSteps.push("Begin CPR if trained and the person has no pulse or normal breathing.");
    }
  } else if (
    matchedHigh.length > 0 ||
    isRespiratoryIncident ||
    text.includes("road accident") ||
    text.includes("fire emergency")
  ) {
    severity = "High";
    score = Math.min(80, 62 + matchedHigh.length * 4 + (patientRiskFactors.length > 0 ? 4 : 0));
    summary =
      "Preliminary rule-based triage indicates high urgency. Prompt emergency transport and clinical evaluation are recommended.";
    recommendedFacilities.push("Trauma Care", "Ambulance");
    if (isRespiratoryIncident || text.includes("smoke") || text.includes("burn")) {
      recommendedFacilities.push("Oxygen", "Ventilator");
    }
    if (text.includes("bleeding")) {
      recommendedFacilities.push("Blood Bank");
    }
    if (patientRiskFactors.length > 0) {
      recommendedFacilities.push("ICU");
    }
    firstAidSteps.unshift(
      "Ensure the scene is safe from traffic or hazards before assisting the injured person."
    );
    if (text.includes("fracture") || text.includes("broken")) {
      firstAidSteps.push("Immobilize the injured limb without attempting to realign the bone.");
    }
  }

  return {
    engine: "rule_based_preliminary_triage",
    severity,
    score,
    summary,
    disclaimer:
      "Rule-based preliminary triage support only (not a trained ML model or medical diagnosis) and never delays emergency dispatch.",
    recommendedFacilities: [...new Set(recommendedFacilities)],
    firstAidSteps,
    matchedKeywords: [...new Set([...matchedCritical, ...matchedHigh])],
    patientRiskFactors,
    imageProvided: Boolean(imageProvided),
    imageAnalyzed: false
  };
};

// Backward-compatible wrapper preserving (description, incidentType) signature
const analyzeEmergencyText = (description = "", incidentType = "") =>
  analyzeEmergencyAssessment({ description, incidentType });

module.exports = {
  CRITICAL_KEYWORDS,
  HIGH_KEYWORDS,
  analyzeEmergencyAssessment,
  analyzeEmergencyText
};
