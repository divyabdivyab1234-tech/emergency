import "./AmbulanceTracking.css";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Ambulance,
  Hospital,
  MapPin,
  Clock,
  Navigation,
  CheckCircle,
  Activity,
  Play,
  Square,
} from "lucide-react";
import AmbulanceMap from "./AmbulanceMap";
import {
  createAmbulanceRequest,
  createAmbulanceSocket,
  getCurrentAmbulanceRequest,
  getAmbulanceTracking,
  updateAmbulanceLocation,
} from "../services/ambulanceService";

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const radians = (value) => (value * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const latitudeDistance = radians(lat2 - lat1);
  const longitudeDistance = radians(lng2 - lng1);
  const value =
    Math.sin(latitudeDistance / 2) ** 2 +
    Math.cos(radians(lat1)) *
      Math.cos(radians(lat2)) *
      Math.sin(longitudeDistance / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
};

function AmbulanceTracking({
  setNotification,
  selectedRequest,
  selectedHospital,
  selectedEmergency,
  accidentLocation,
}) {
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [socketStatus, setSocketStatus] = useState("Connecting...");
  const [gpsStatus, setGpsStatus] = useState("Not started");
  const [ambulanceLocation, setAmbulanceLocation] = useState(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const watchIdRef = useRef(null);
  const demoTimerRef = useRef(null);

  useEffect(() => {
    let mounted = true;

    const loadTracking = async () => {
      try {
        setLoading(true);
        setError("");
        setLoadError("");
        setRequest(null);
        setAmbulanceLocation(null);
        let data = null;

        if (selectedRequest?.requestId) {
          data = await getAmbulanceTracking(selectedRequest.requestId);
        } else if (selectedEmergency?.reportId) {
          data = await getCurrentAmbulanceRequest(selectedEmergency.reportId);
        }

        if (!mounted) return;
        setRequest(data?.request || null);
        if (
          Number.isFinite(data?.request?.currentLatitude) &&
          Number.isFinite(data?.request?.currentLongitude)
        ) {
          setAmbulanceLocation({
            latitude: data.request.currentLatitude,
            longitude: data.request.currentLongitude,
            timestamp: data.request.lastUpdated,
            status: data.request.status,
          });
        }
      } catch (loadError) {
        if (mounted) setLoadError(loadError.message);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    loadTracking();
    return () => {
      mounted = false;
    };
  }, [refreshKey, selectedEmergency?.reportId, selectedRequest?.requestId]);

  useEffect(() => {
    if (!request?.requestId) return;

    const refreshRequest = async () => {
      try {
        const data = await getAmbulanceTracking(request.requestId);
        setRequest(data.request);
      } catch (refreshError) {
        setError(refreshError.message);
      }
    };

    const intervalId = window.setInterval(refreshRequest, 5000);
    return () => window.clearInterval(intervalId);
  }, [request?.requestId]);

  const requestAmbulance = async () => {
    const origin = accidentLocation || selectedEmergency;
    const hospitalLatitude =
      selectedHospital?.latitude ?? selectedHospital?.location?.latitude;
    const hospitalLongitude =
      selectedHospital?.longitude ?? selectedHospital?.location?.longitude;

    if (
      !selectedEmergency?.reportId ||
      !selectedHospital ||
      !origin ||
      !Number.isFinite(hospitalLatitude) ||
      !Number.isFinite(hospitalLongitude)
    ) {
      setError("Select a hospital and provide a valid emergency location first.");
      return;
    }

    try {
      setRequesting(true);
      setError("");
      const data = await createAmbulanceRequest({
        reportId: selectedEmergency.reportId,
        hospitalId: selectedHospital._id || `osm-${selectedHospital.name}`,
        hospitalName: selectedHospital.name,
        hospitalLatitude,
        hospitalLongitude,
        accidentLatitude: origin.latitude,
        accidentLongitude: origin.longitude,
      });
      setRequest(data.request);
      setNotification("Ambulance request sent. Waiting for hospital confirmation.");
    } catch (requestError) {
      setError(requestError.message);
      setNotification(requestError.message);
    } finally {
      setRequesting(false);
    }
  };

  useEffect(() => {
    if (!request?.requestId) return;

    const socket = createAmbulanceSocket();
    socket.on("connect", () => {
      setSocketStatus("Connected");
      socket.emit("ambulance:join", { requestId: request.requestId });
    });
    socket.on("disconnect", () => setSocketStatus("Disconnected"));
    socket.on("connect_error", () =>
      setSocketStatus("Connection unavailable")
    );
    socket.on("ambulance:location:update", (update) => {
      if (update.requestId !== request.requestId) return;
      setAmbulanceLocation({
        latitude: update.latitude,
        longitude: update.longitude,
        timestamp: update.timestamp,
        status: update.status,
      });
      setRequest((current) =>
        current
          ? {
              ...current,
              status: update.status,
              currentLatitude: update.latitude,
              currentLongitude: update.longitude,
              lastUpdated: update.timestamp,
            }
          : current
      );
    });

    return () => socket.disconnect();
  }, [request?.requestId]);

  useEffect(
    () => () => {
      if (watchIdRef.current != null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (demoTimerRef.current) {
        window.clearInterval(demoTimerRef.current);
      }
    },
    []
  );

  const distanceKm = useMemo(() => {
    if (!ambulanceLocation || !request) return null;
    return haversineKm(
      ambulanceLocation.latitude,
      ambulanceLocation.longitude,
      request.hospitalLatitude,
      request.hospitalLongitude
    );
  }, [ambulanceLocation, request]);

  const hospitalDistanceKm = useMemo(() => {
    const origin = request
      ? {
          latitude: request.accidentLatitude,
          longitude: request.accidentLongitude,
        }
      : accidentLocation || selectedEmergency;
    const hospitalLatitude =
      selectedHospital?.latitude ??
      selectedHospital?.location?.latitude ??
      request?.hospitalLatitude;
    const hospitalLongitude =
      selectedHospital?.longitude ??
      selectedHospital?.location?.longitude ??
      request?.hospitalLongitude;

    if (
      !Number.isFinite(origin?.latitude) ||
      !Number.isFinite(origin?.longitude) ||
      !Number.isFinite(hospitalLatitude) ||
      !Number.isFinite(hospitalLongitude)
    ) {
      return null;
    }

    return haversineKm(
      origin.latitude,
      origin.longitude,
      hospitalLatitude,
      hospitalLongitude
    );
  }, [accidentLocation, request, selectedEmergency, selectedHospital]);

  const etaMinutes = distanceKm == null
    ? null
    : Math.max(1, Math.ceil((distanceKm / 40) * 60));

  const lastUpdatedText = ambulanceLocation?.timestamp
    ? new Date(ambulanceLocation.timestamp).toLocaleString()
    : "Waiting for update";
  const requestStatus = request?.status || "UNKNOWN";
  const trackingActive =
    requestStatus === "EN_ROUTE" || requestStatus === "ARRIVED";
  const hospitalName = selectedHospital?.name || request?.hospitalName;
  const emergencyLocation =
    selectedEmergency?.locationText ||
    (selectedEmergency
      ? `${selectedEmergency.latitude}, ${selectedEmergency.longitude}`
      : "Unavailable");

  const startRealGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus("Geolocation is not supported");
      setNotification("Unable to obtain ambulance location.");
      return;
    }

    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    setGpsStatus("Requesting permission...");
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (position) => {
        if (!request) return;
        setGpsStatus("GPS active");
        try {
          await updateAmbulanceLocation(
            request.ambulanceId,
            request.requestId,
            position.coords.latitude,
            position.coords.longitude
          );
        } catch (locationError) {
          setError(locationError.message);
        }
      },
      (geoError) => {
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setGpsStatus("Location permission denied");
          setNotification(
            "Location permission is required for ambulance tracking."
          );
        } else if (geoError.code === geoError.TIMEOUT) {
          setGpsStatus("GPS timeout");
          setNotification("GPS signal is temporarily unavailable.");
        } else {
          setGpsStatus("GPS unavailable");
          setNotification("Unable to obtain ambulance location.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 5000,
      }
    );
  };

  const stopGps = () => {
    if (watchIdRef.current != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStatus("Stopped");
  };

  const startDemo = () => {
    if (!request) return;
    if (demoRunning) return;

    const start = {
      latitude:
        accidentLocation?.latitude ??
        selectedEmergency?.latitude ??
        request.accidentLatitude,
      longitude:
        accidentLocation?.longitude ??
        selectedEmergency?.longitude ??
        request.accidentLongitude,
    };
    const end = {
      latitude: request.hospitalLatitude,
      longitude: request.hospitalLongitude,
    };
    let step = 0;
    setDemoRunning(true);
    setGpsStatus("DEMO GPS active");

    demoTimerRef.current = window.setInterval(async () => {
      step += 1;
      const progress = Math.min(step / 30, 1);
      const latitude =
        start.latitude + (end.latitude - start.latitude) * progress;
      const longitude =
        start.longitude + (end.longitude - start.longitude) * progress;

      try {
        await updateAmbulanceLocation(
          request.ambulanceId,
          request.requestId,
          latitude,
          longitude
        );
      } catch (demoError) {
        setError(demoError.message);
      }

      if (progress >= 1) {
        window.clearInterval(demoTimerRef.current);
        demoTimerRef.current = null;
        setDemoRunning(false);
        setGpsStatus("DEMO GPS completed");
      }
    }, 1000);
  };

  const stopDemo = () => {
    if (demoTimerRef.current) {
      window.clearInterval(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setDemoRunning(false);
    setGpsStatus("DEMO GPS stopped");
  };

  if (loading) {
    return (
      <section className="page-section">
        <div className="empty-state">
          <Activity size={30} />
          <p>Loading ambulance tracking...</p>
        </div>
      </section>
    );
  }

  if (loadError && !request) {
    return (
      <section className="page-section">
        <div className="empty-state">
          <p>Unable to check the ambulance request status: {loadError}</p>
          <button
            className="primary-button"
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            Try Again
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section">
      <div className="page-heading">
        <div>
          <h1>Ambulance Tracking</h1>
          <p>Request and track an ambulance for this emergency.</p>
        </div>
      </div>

      {!request ? (
        <div className="tracking-card">
          <h2>Ready to Request Ambulance</h2>
          <div className="dashboard-grid">
            <div className="content-card">
              <Hospital size={23} />
              <h3>Selected Hospital</h3>
              <strong>{hospitalName || "No hospital selected"}</strong>
            </div>
            <div className="content-card">
              <MapPin size={23} />
              <h3>Emergency Location</h3>
              <strong>{emergencyLocation}</strong>
            </div>
            <div className="content-card">
              <Activity size={23} />
              <h3>Status</h3>
              <span className="status-pill">NOT REQUESTED</span>
            </div>
            <div className="content-card">
              <Navigation size={23} />
              <h3>Distance to Hospital</h3>
              <strong className="large-value">
                {hospitalDistanceKm == null
                  ? "Unavailable"
                  : `${hospitalDistanceKm.toFixed(1)} km`}
              </strong>
              <p>From the emergency location.</p>
            </div>
          </div>
          <button
            className="primary-button"
            type="button"
            onClick={requestAmbulance}
            disabled={!selectedHospital || !selectedEmergency || requesting}
          >
            <Ambulance size={18} />
            {requesting ? "Sending Request..." : "Request Ambulance"}
          </button>
          {error && (
            <div className="location-message" role="status">
              {error}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="success-message">
            <CheckCircle size={23} />
            <div>
              <strong>
                {requestStatus === "REQUESTED"
                  ? "Ambulance Request Sent"
                  : requestStatus === "EN_ROUTE"
                    ? `Ambulance${request.ambulanceId ? ` ${request.ambulanceId}` : ""} is on the way`
                    : requestStatus === "ARRIVED"
                      ? "Ambulance has arrived"
                      : requestStatus === "ACCEPTED"
                        ? "Ambulance Request Accepted"
                        : requestStatus === "ASSIGNED"
                          ? "Ambulance Assigned"
                          : "Ambulance Request Status"}
              </strong>
              <p>
                Request {request.requestId}
                {request.ambulanceId ? ` • Ambulance ${request.ambulanceId}` : ""}
              </p>
              {requestStatus === "REQUESTED" && (
                <p>Waiting for hospital to accept the request...</p>
              )}
            </div>
          </div>

          <div className="tracking-card">
            <div className="tracking-header">
              <div className="ambulance-icon">
                <Ambulance size={30} />
              </div>
              <div>
                <h2>{hospitalName || "Selected Hospital"}</h2>
                <span className="status-pill completed">{requestStatus}</span>
              </div>
            </div>
            {request.ambulanceId && (
              <p>Assigned ambulance: {request.ambulanceId}</p>
            )}
          </div>

          {error && (
            <div className="location-message" role="status">
              {error}
            </div>
          )}

          {trackingActive && (
            <>
              {request.ambulanceId && (
                <div className="tracking-card">
                  <div className="ambulance-mode-controls">
                    <button className="outline-button" type="button" onClick={startRealGps}>
                      <Navigation size={17} />
                      Start Real GPS
                    </button>
                    <button className="outline-button" type="button" onClick={stopGps}>
                      <Square size={17} />
                      Stop Real GPS
                    </button>
                    <button
                      className="primary-button"
                      type="button"
                      onClick={startDemo}
                      disabled={demoRunning}
                    >
                      <Play size={17} />
                      Start Demo
                    </button>
                    {demoRunning && (
                      <button className="outline-button" type="button" onClick={stopDemo}>
                        <Square size={17} />
                        Stop Demo
                      </button>
                    )}
                  </div>

                  <div className="tracking-device-status">
                    <span>Socket: {socketStatus}</span>
                    <span>GPS: {gpsStatus}</span>
                  </div>

                  <AmbulanceMap
                    request={request}
                    ambulanceLocation={ambulanceLocation}
                  />
                </div>
              )}

              <div className="dashboard-grid">
                <div className="content-card">
                  <Clock size={23} />
                  <h3>Estimated Arrival</h3>
                  <strong className="large-value">
                    {etaMinutes == null ? "Waiting" : `${etaMinutes} minutes`}
                  </strong>
                  <p>Estimated from remaining distance at 40 km/h.</p>
                </div>
                <div className="content-card">
                  <Navigation size={23} />
                  <h3>Remaining Distance</h3>
                  <strong className="large-value">
                    {distanceKm == null ? "Waiting" : `${distanceKm.toFixed(1)} km`}
                  </strong>
                  <p>Current ambulance location to hospital.</p>
                </div>
                <div className="content-card">
                  <MapPin size={23} />
                  <h3>Current Location</h3>
                  {ambulanceLocation ? (
                    <strong>
                      {ambulanceLocation.latitude.toFixed(6)},{" "}
                      {ambulanceLocation.longitude.toFixed(6)}
                    </strong>
                  ) : (
                    <p>Waiting for the first GPS update.</p>
                  )}
                  <p>Last updated: {lastUpdatedText}</p>
                </div>
                <div className="content-card">
                  <Activity size={23} />
                  <h3>Response Status</h3>
                  <span className="status-pill completed">{requestStatus}</span>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export default AmbulanceTracking;
