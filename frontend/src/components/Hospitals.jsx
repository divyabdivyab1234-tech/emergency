import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  Activity,
  RefreshCw,
  MapPin,
} from "lucide-react";

import HospitalDetails from "./HospitalDetails";
import HospitalCard from "./HospitalCard";
import HospitalMap from "./HospitalMap";
import {
  getHospitals,
  getHospitalById,
  getNearbyHospitals,
} from "../services/hospitalService";
import { getEmergencyCoordinationStatus } from "../services/emergencyService";

function Hospitals({
  search,
  setSearch,
  accidentLocation,
  selectedEmergency,
}) {
  const [hospitals, setHospitals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState("");
  const [location, setLocation] = useState(accidentLocation || null);
  const [radius, setRadius] = useState(25);
  const [selectedHospital, setSelectedHospital] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [osmAvailable, setOsmAvailable] = useState(true);
  const [hospitalCounts, setHospitalCounts] = useState(null);
  const [coordination, setCoordination] = useState(null);
  const [coordinationError, setCoordinationError] = useState("");
  const [visibleCount, setVisibleCount] = useState(15);
  const cacheRef = useRef(new Map());
  const inFlightRef = useRef(new Set());

  const fetchHospitals = useCallback(async (
    selectedLocation = location,
    selectedRadius = radius,
    bypassCache = false
  ) => {
    const key = selectedLocation
      ? `${selectedLocation.latitude.toFixed(6)},${selectedLocation.longitude.toFixed(6)},${selectedRadius},${search}`
      : `all,${search}`;

    if (!bypassCache && cacheRef.current.has(key)) {
      const data = cacheRef.current.get(key);
      setHospitals(data.hospitals);
      setOsmAvailable(data.osmAvailable !== false);
      setHospitalCounts({
        total: data.count,
        mongoDb: data.mongoDbCount,
        openStreetMap: data.openStreetMapCount,
      });
      setLoading(false);
      return;
    }

    if (inFlightRef.current.has(key)) {
      return;
    }

    inFlightRef.current.add(key);
    try {
      setLoading(true);
      setError("");
      const data = selectedLocation
        ? await getNearbyHospitals({
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            radius: selectedRadius,
            search,
          })
        : await getHospitals(search);

      if (data.success) {
        cacheRef.current.set(key, data);
        setHospitals(data.hospitals);
        setOsmAvailable(data.osmAvailable !== false);
        setHospitalCounts({
          total: data.count,
          mongoDb: data.mongoDbCount,
          openStreetMap: data.openStreetMapCount,
        });
      }
    } catch (err) {
      console.error("Failed to fetch hospitals:", err);
      setError(
        selectedLocation
          ? "Unable to load nearby hospitals. Please try again."
          : "Unable to load hospitals."
      );
    } finally {
      inFlightRef.current.delete(key);
      setLoading(false);
    }
  }, [location, radius, search]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      fetchHospitals(location, radius);
    }, 300);

    return () => window.clearTimeout(timeoutId);
  }, [search, location, radius, fetchHospitals]);

  useEffect(() => {
    const reportId = selectedEmergency?.reportId;
    if (!selectedEmergency?.persisted || !reportId) {
      setCoordination(null);
      setCoordinationError("");
      return undefined;
    }

    let active = true;
    const refreshCoordination = async () => {
      try {
        const data = await getEmergencyCoordinationStatus(reportId);
        if (active) {
          setCoordination(data);
          setCoordinationError("");
        }
      } catch (error) {
        if (active) {
          setCoordinationError(error.message || "Unable to load hospital selection status.");
        }
      }
    };

    refreshCoordination();
    const timer = window.setInterval(refreshCoordination, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedEmergency?.persisted, selectedEmergency?.reportId]);

  const handleSearch = (e) => {
    setVisibleCount(15);
    setSearch(e.target.value);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by this browser.");
      return;
    }

    setLocationError("Finding your current location...");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        setLocation(nextLocation);
        setLocationError("");
      },
      (geoError) => {
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setLocationError(
            "Location permission is required to find nearby emergency hospitals."
          );
        } else if (geoError.code === geoError.TIMEOUT) {
          setLocationError("Location lookup timed out. Please try again.");
        } else {
          setLocationError("Unable to access your location.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 30000,
      }
    );
  };

  // View hospital details
  const handleViewDetails = async (hospital) => {
    if (hospital.source === "openstreetmap") {
      setSelectedHospital(hospital);
      return;
    }

    try {
      setDetailLoading(true);
      setDetailError("");

      const data = await getHospitalById(hospital._id);

      if (data.success) {
        setSelectedHospital(data.hospital);
      }
    } catch (err) {
      console.error("Hospital details error:", err);
      setDetailError("Unable to load hospital details.");
    } finally {
      setDetailLoading(false);
    }
  };

  // If a hospital is selected, show its details
  if (selectedHospital) {
    return (
      <HospitalDetails
        hospital={selectedHospital}
        onClose={() => setSelectedHospital(null)}
        accidentLocation={location}
      />
    );
  }

  if (detailLoading) {
    return (
      <div className="empty-state">
        <Activity size={30} />
        <p>Loading hospital details...</p>
      </div>
    );
  }

  if (detailError) {
    return (
      <div className="empty-state">
        <p>{detailError}</p>
        <button
          className="primary-button"
          onClick={() => setDetailError("")}
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="page-section">

      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1>Find Hospitals</h1>

          <p>
            Find nearby hospitals and check emergency facilities.
          </p>
        </div>

        <button
          className="secondary-button"
          onClick={() => fetchHospitals(location, radius, true)}
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>

      {selectedEmergency && (
        <div className="emergency-report-context">
          <strong>Emergency Report {selectedEmergency.reportId}</strong>
          <span>
            {selectedEmergency.severity} • {selectedEmergency.locationText}
          </span>
          <span>
            Accident coordinates: {selectedEmergency.latitude.toFixed(6)},{" "}
            {selectedEmergency.longitude.toFixed(6)}
          </span>
          {coordinationError && (
            <span role="alert">Hospital selection status: {coordinationError}</span>
          )}
          {coordination?.selectedHospital ? (
            <>
              <span>
                AI-selected hospital: <strong>{coordination.selectedHospital.name || "Name unavailable"}</strong>
              </span>
              <span>
                Hospital response: {coordination.hospitalResponse?.status || "Pending"} ·
                {" "}bed status: {coordination.hospitalResponse?.bedReserved ? "Confirmed" : "Not confirmed"}
              </span>
              {(coordination.selectedHospital.isDemoData ||
                coordination.selectedHospital.availabilityMode === "demo") && (
                <span>
                  SIMULATION MODE — synthetic facility and bed data, not live availability.
                </span>
              )}
            </>
          ) : coordination?.assignment?.hospitalStatus === "Failed" ? (
            <span role="status">
              No eligible registered hospital is available for automatic assignment.
              {hospitals.some((hospital) =>
                hospital.isDemoData || hospital.availabilityMode === "demo"
              ) && " Nearby simulation records are informational outside Simulation Mode."}
            </span>
          ) : selectedEmergency.persisted ? (
            <span role="status">Automatic hospital selection is still in progress.</span>
          ) : null}
        </div>
      )}

      {hospitalCounts && location && (
        <div className="hospital-result-summary">
          <strong>Hospitals found: {hospitalCounts.total}</strong>
          <span>
            Emergency database: {hospitalCounts.mongoDb || 0}
            {" • "}OpenStreetMap: {hospitalCounts.openStreetMap || 0}
          </span>
        </div>
      )}

      {!osmAvailable && location && (
        <div className="location-message">
          Live nearby hospital discovery is temporarily unavailable.
          Showing hospitals from the emergency database.
        </div>
      )}

      {/* Search */}
      <div className="search-box">
        <Search size={19} />

        <input
          type="text"
          value={search}
          onChange={handleSearch}
          placeholder="Search hospitals..."
        />
      </div>

      <div className="location-controls">
        {!selectedEmergency && (
          <button
            className="primary-button"
            type="button"
            onClick={useMyLocation}
          >
            <MapPin size={17} />
            Use My Location
          </button>
        )}

        <label>
          <span>Search radius</span>
          <select
            value={radius}
            onChange={(event) => {
              setVisibleCount(15);
              setRadius(Number(event.target.value));
            }}
          >
            {[5, 10, 25, 50].map((value) => (
              <option key={value} value={value}>
                {value} km
              </option>
            ))}
          </select>
        </label>

        {location && (
          <div className="accident-location">
            <strong>Accident/User Location</strong>
            <span>
              {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
            </span>
          </div>
        )}
      </div>

      {locationError && (
        <div className="location-message" role="status">
          {locationError}
        </div>
      )}


      {/* Loading */}
      {loading && (
        <div className="empty-state">
          <Activity size={30} />

          <p>
            {location
              ? "Finding nearby emergency hospitals..."
              : "Loading hospitals..."}
          </p>
        </div>
      )}


      {/* Error */}
      {error && !loading && (
        <div className="empty-state">

          <p>
            {error}
          </p>

          <button
            className="primary-button"
            onClick={() => fetchHospitals(location, radius, true)}
          >
            Try Again
          </button>

        </div>
      )}


      {/* No hospitals */}
      {!loading &&
        !error &&
        hospitals.length === 0 && (
          <div className="empty-state">

            <p>
              {location
                ? `No emergency hospitals found within ${radius} km.`
                : "No hospitals found."}
            </p>

            {location && radius < 50 && (
              <button
                className="primary-button"
                onClick={() => setRadius(50)}
              >
                Search within 50 km
              </button>
            )}
          </div>
        )}

      {!loading && !error && hospitals.length > 0 && location && (
        <div className="nearby-heading">
          <div>
            <h2>Nearby Emergency Hospitals</h2>
            <p>Sorted for emergency suitability, then by distance.</p>
          </div>
        </div>
      )}

      {/* Hospital Cards */}
      {!loading &&
        !error &&
        hospitals.length > 0 && (

          <div className="hospital-grid">

            {hospitals.slice(0, visibleCount).map((hospital) => (

              <HospitalCard
                key={hospital._id}
                hospital={hospital}
                isAutomaticallySelected={
                  Boolean(coordination?.selectedHospital?._id) &&
                  String(hospital._id) === String(coordination.selectedHospital._id)
                }
                onViewDetails={handleViewDetails}
              />

            ))}

          </div>
        )}

      {!loading &&
        !error &&
        hospitals.length > visibleCount && (
          <button
            className="secondary-button show-more-hospitals"
            type="button"
            onClick={() => setVisibleCount((count) => count + 15)}
          >
            Show More Hospitals
          </button>
        )}

      {!loading && !error && location && hospitals.length > 0 && (
        <HospitalMap
          location={location}
          hospitals={hospitals.slice(0, 15)}
          onViewDetails={handleViewDetails}
        />
      )}

      {/* Disclaimer */}
      <div className="disclaimer">

        <strong>Note:</strong>{" "}

        Hospital availability shown here
        comes from the emergency response
        system database. Always confirm
        availability before travelling.

      </div>

    </div>
  );
}

export default Hospitals;