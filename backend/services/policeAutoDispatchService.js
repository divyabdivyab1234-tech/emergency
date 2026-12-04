const PoliceAlert = require("../models/PoliceAlert");
const {
  findNearestSuitablePoliceStation,
  buildEmergencyAlertMessage,
  dispatchPoliceNotification
} = require("./policeLocatorService");

const dispatchPoliceAlert = async (emergency, io) => {
  const lookup = await findNearestSuitablePoliceStation(
    emergency.location.lat,
    emergency.location.lng
  );
  const station = lookup.found ? lookup.station : null;
  const savedStation = lookup.found ? lookup.savedStation : null;
  const userContact = {
    name: emergency.witnessName || "",
    phone: emergency.witnessPhone || ""
  };
  const { message, mapsUrl } = buildEmergencyAlertMessage({
    reportId: emergency.reportId,
    incidentType: emergency.incidentType,
    severity: emergency.severity,
    lat: emergency.location.lat,
    lng: emergency.location.lng,
    description: emergency.description,
    timestamp: emergency.createdAt,
    userContact,
    isSimulated: !process.env.POLICE_WEBHOOK_URL
  });
  const alertCode = `PA-${emergency.reportId}`;
  const delivery = await dispatchPoliceNotification({
    alert: {
      alertCode,
      reportId: emergency.reportId,
      alertMessage: message,
      severity: emergency.severity,
      incidentType: emergency.incidentType,
      location: {
        address: emergency.location.address,
        lat: emergency.location.lat,
        lng: emergency.location.lng,
        googleMapsUrl: mapsUrl
      }
    },
    station
  });

  const alert = await PoliceAlert.create({
    alertCode,
    emergencyId: emergency._id,
    reportId: emergency.reportId,
    dedupeKey: `emg_${emergency._id.toString()}`,
    policeStation: savedStation?._id || null,
    stationSnapshot: station
      ? {
          stationKey: station.stationKey,
          name: station.name,
          address: station.address,
          phone: station.phone || "",
          lat: station.location.lat,
          lng: station.location.lng,
          distanceKm: station.distanceKm,
          source: station.source
        }
      : {
          name: "No police station available within search radius"
        },
    incidentType: emergency.incidentType,
    severity: emergency.severity,
    description: emergency.description,
    location: {
      address: emergency.location.address,
      lat: emergency.location.lat,
      lng: emergency.location.lng,
      googleMapsUrl: mapsUrl
    },
    userContact,
    alertMessage: message,
    deliveryMode: delivery.deliveryMode,
    isSimulated: delivery.isSimulated,
    deliveryStatus: delivery.deliveryStatus,
    deliveryAttempts: 1,
    lastAttemptAt: delivery.attemptedAt,
    deliveryError: delivery.deliveryError || (lookup.found ? "" : lookup.reason),
    status: "Alert Received",
    statusHistory: [
      {
        status: "Alert Received",
        updatedBy: "SmartRescue Auto-Dispatch",
        note: station
          ? `Automatically sent to ${station.name} (${station.distanceKm} km).`
          : lookup.reason
      }
    ]
  });

  emergency.assignedPoliceStation = savedStation?._id || null;
  emergency.policeAlert = alert._id;
  emergency.policeStatus = "Alert Received";
  await emergency.save();

  if (io) {
    const emergencyStatus = {
      emergencyId: emergency._id.toString(),
      reportId: emergency.reportId,
      policeStatus: emergency.policeStatus,
      timestamp: new Date().toISOString()
    };
    io.emit("emergency_status_updated", emergencyStatus);
    io.to(`emergency_${emergency._id}`).emit("emergency_status_updated", emergencyStatus);
    io.to(`report_${emergency.reportId}`).emit("emergency_status_updated", emergencyStatus);
    io.to("admin_room").emit("emergency_status_updated", emergencyStatus);

    const payload = {
      alertId: alert._id.toString(),
      alertCode: alert.alertCode,
      emergencyId: emergency._id.toString(),
      reportId: emergency.reportId,
      status: alert.status,
      accepted: alert.accepted,
      deliveryStatus: alert.deliveryStatus,
      deliveryMode: alert.deliveryMode,
      isSimulated: alert.isSimulated,
      station: alert.stationSnapshot,
      policeStationId: alert.policeStation?.toString() || null,
      stationKey: alert.stationSnapshot.stationKey,
      alert,
      timestamp: new Date().toISOString()
    };
    if (alert.policeStation) {
      io.to(`police_station_${alert.policeStation}`).emit("police_sos_alert", payload);
    }
    if (alert.stationSnapshot.stationKey) {
      io.to(`police_station_${alert.stationSnapshot.stationKey}`).emit("police_sos_alert", payload);
    }
    io.to(`emergency_${emergency._id}`).emit("police_status_updated", payload);
    io.to(`report_${emergency.reportId}`).emit("police_status_updated", payload);
    io.to("admin_room").emit("police_sos_alert", payload);
    io.emit("police_alert_sync", payload);
  }

  return {
    found: lookup.found,
    station: alert.stationSnapshot,
    deliveryStatus: alert.deliveryStatus,
    deliveryMode: alert.deliveryMode,
    reason: lookup.reason || delivery.deliveryError || ""
  };
};

module.exports = { dispatchPoliceAlert };
