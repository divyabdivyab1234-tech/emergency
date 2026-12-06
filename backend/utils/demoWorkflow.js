const isSimulationModeEnabled = () => {
  const simulationFlag =
    process.env.ENABLE_SIMULATION_MODE === "true" ||
    process.env.ENABLE_DEMO_WORKFLOW === "true";

  if (process.env.NODE_ENV === "production" || !simulationFlag) {
    return false;
  }

  try {
    const uri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/smart_rescue";
    const hostname = new URL(uri).hostname;
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
};

module.exports = {
  isSimulationModeEnabled,
  isDemoWorkflowEnabled: isSimulationModeEnabled
};
