const confirmedStatuses = new Set([
  "ACCEPTED",
  "ASSIGNED",
  "EN_ROUTE",
  "ARRIVED_AT_INCIDENT",
  "PATIENT_PICKED_UP",
  "EN_ROUTE_TO_HOSPITAL",
  "ARRIVED_AT_HOSPITAL",
  "ARRIVED",
  "COMPLETED"
]);

const sanitizeAmbulanceRequestForWitness = (request) => {
  if (!request) return request;
  const data =
    typeof request.toObject === "function"
      ? request.toObject()
      : JSON.parse(JSON.stringify(request));
  if (!confirmedStatuses.has(data.status)) {
    delete data.ambulanceId;
    delete data.assignedAmbulanceDocId;
    delete data.vehicleNumber;
    delete data.ambulanceType;
    delete data.driverName;
    delete data.driverPhone;
    delete data.currentLatitude;
    delete data.currentLongitude;
    delete data.isSimulatedLocation;
    delete data.lastUpdated;
  }
  return data;
};

module.exports = { sanitizeAmbulanceRequestForWitness };
