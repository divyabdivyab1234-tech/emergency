const SEVERITIES = ["Low", "Medium", "High", "Critical"];

const classifyWithRules = ({ incidentType = "", description = "", victimProfile = {} }, reason) => {
  const text = [
    incidentType,
    description,
    victimProfile.bloodGroup,
    victimProfile.allergies,
    victimProfile.medicalConditions
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const criticalTerms = [
    "unconscious",
    "not breathing",
    "stopped breathing",
    "cardiac arrest",
    "heart attack",
    "chest pain",
    "stroke",
    "severe bleeding",
    "heavy bleeding",
    "unresponsive",
    "seizure",
    "choking",
    "trapped",
    "critical"
  ];
  const highTerms = [
    "difficulty breathing",
    "shortness of breath",
    "head injury",
    "head trauma",
    "fracture",
    "broken",
    "bleeding",
    "collision",
    "crash",
    "accident",
    "severe pain"
  ];
  const mediumTerms = [
    "pain",
    "injury",
    "dizzy",
    "fainted",
    "vomiting",
    "burn",
    "fall"
  ];

  let severity = "Medium";
  if (
    criticalTerms.some((term) => text.includes(term)) ||
    /cardiac emergency|respiratory distress/i.test(incidentType)
  ) {
    severity = "Critical";
  } else if (highTerms.some((term) => text.includes(term))) {
    severity = "High";
  } else if (/minor|mild|small cut|light bruise/i.test(text)) {
    severity = "Low";
  } else if (
    mediumTerms.some((term) => text.includes(term)) ||
    /medical emergency|road accident|fall \/ fracture/i.test(incidentType)
  ) {
    severity = "Medium";
  }

  const requiredFacilities = ["Emergency Department"];
  if (severity === "Critical") requiredFacilities.push("ICU");
  if (
    ["High", "Critical"].includes(severity) &&
    /road accident|fall|fracture|trauma/i.test(`${incidentType} ${description}`)
  ) {
    requiredFacilities.push("Trauma Care");
  }

  return {
    severity,
    score: { Low: 25, Medium: 50, High: 75, Critical: 95 }[severity],
    summary: "Rule-based fallback assessment. This is triage support, not a medical diagnosis.",
    requiredFacilities,
    analysisMethod: "rule_based_fallback",
    fallbackReason: reason,
    imageAnalyzed: false
  };
};

const parseModelAssessment = (content, input) => {
  const normalized = String(content || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(normalized);
  if (!SEVERITIES.includes(parsed.severity)) {
    throw new Error("AI assessment returned an unsupported severity.");
  }

  const requiredFacilities = new Set(
    Array.isArray(parsed.requiredFacilities)
      ? parsed.requiredFacilities.filter((facility) =>
          ["Emergency Department", "ICU", "Trauma Care", "Ventilator", "Blood Bank"].includes(facility)
        )
      : []
  );
  requiredFacilities.add("Emergency Department");
  if (parsed.severity === "Critical") requiredFacilities.add("ICU");
  if (
    ["High", "Critical"].includes(parsed.severity) &&
    /road accident|fall|fracture|trauma/i.test(`${input.incidentType || ""} ${input.description || ""}`)
  ) {
    requiredFacilities.add("Trauma Care");
  }

  return {
    severity: parsed.severity,
    score: Math.max(0, Math.min(100, Number(parsed.score) || 0)),
    summary: String(parsed.summary || "AI triage assessment completed."),
    requiredFacilities: [...requiredFacilities],
    analysisMethod: "ai",
    fallbackReason: "",
    imageAnalyzed: false
  };
};

const analyzeEmergency = async (input) => {
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return classifyWithRules(input, "AI_API_KEY is not configured.");
  }

  const baseUrl = (process.env.AI_API_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.AI_MODEL || "gpt-4o-mini";
  const userContent = [
    {
      type: "text",
      text:
        "Assess emergency severity for triage support. Do not diagnose. Return only JSON with keys severity (Low, Medium, High, Critical), score (0-100), summary (short), and requiredFacilities (array containing only Emergency Department, ICU, Trauma Care, Ventilator, Blood Bank). Consider the emergency type, description, and supplied medical information. " +
        JSON.stringify({
          incidentType: input.incidentType || "",
          description: input.description || "",
          medicalInformation: {
            age: input.victimProfile?.age ?? null,
            bloodGroup: input.victimProfile?.bloodGroup || "",
            allergies: input.victimProfile?.allergies || "",
            medicalConditions: input.victimProfile?.medicalConditions || ""
          }
        })
    }
  ];
  if (input.photoUrl) {
    userContent.push({
      type: "image_url",
      image_url: { url: input.photoUrl, detail: "low" }
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: userContent }]
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`AI service returned HTTP ${response.status}.`);
    }
    const data = await response.json();
    const assessment = parseModelAssessment(data.choices?.[0]?.message?.content, input);
    assessment.imageAnalyzed = Boolean(input.photoUrl);
    return assessment;
  } catch (error) {
    console.error("AI emergency assessment failed; using explicit rule-based fallback:", error.message);
    return classifyWithRules(input, `AI service unavailable: ${error.message}`);
  } finally {
    clearTimeout(timeoutId);
  }
};

module.exports = { analyzeEmergency };
