import { useEffect } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";

const markerIcon = (className) =>
  L.divIcon({
    className: "ambulance-location-icon",
    html: `<span class="${className}"></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });

const ambulanceIcon = markerIcon("ambulance-live-marker");
const accidentIcon = markerIcon("accident-live-marker");
const hospitalIcon = markerIcon("hospital-live-marker");

const isValidCoordinate = (value, min, max) =>
  value != null &&
  Number.isFinite(Number(value)) &&
  Number(value) >= min &&
  Number(value) <= max;

function FitTrack({ accident, ambulance, hospital }) {
  const map = useMap();

  useEffect(() => {
    const points = [accident, ambulance, hospital].filter(
      (point) =>
        point &&
        Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude)
    );

    if (!points.length) {
      return;
    }

    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 14);
      return;
    }

    map.fitBounds(
      points.map((point) => [point.latitude, point.longitude]),
      { padding: [45, 45], maxZoom: 15 }
    );
  }, [accident, ambulance, hospital, map]);

  return null;
}

function AmbulanceMap({ request, ambulanceLocation }) {
  if (!request) {
    return null;
  }

  const accident = {
    latitude: request.accidentLatitude,
    longitude: request.accidentLongitude,
  };
  const hospital = {
    latitude: request.hospitalLatitude,
    longitude: request.hospitalLongitude,
  };
  const ambulance = ambulanceLocation
    ? {
        latitude: ambulanceLocation.latitude,
        longitude: ambulanceLocation.longitude,
      }
    : accident;

  const hasAccidentLocation =
    isValidCoordinate(accident.latitude, -90, 90) &&
    isValidCoordinate(accident.longitude, -180, 180);
  const hasHospitalLocation =
    isValidCoordinate(hospital.latitude, -90, 90) &&
    isValidCoordinate(hospital.longitude, -180, 180);
  if (!hasAccidentLocation) {
    return <p className="emergency-inline-error">Incident coordinates are unavailable for mapping.</p>;
  }

  return (
    <MapContainer
      className="ambulance-leaflet-map"
      center={[accident.latitude, accident.longitude]}
      zoom={12}
      scrollWheelZoom
    >
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitTrack
        accident={accident}
        ambulance={ambulanceLocation ? ambulance : null}
        hospital={hospital}
      />

      <Marker position={[accident.latitude, accident.longitude]} icon={accidentIcon}>
        <Popup>Emergency / accident location</Popup>
      </Marker>
      {hasHospitalLocation && (
        <Marker position={[hospital.latitude, hospital.longitude]} icon={hospitalIcon}>
          <Popup>{request.hospitalName || "Confirmed destination hospital"}</Popup>
        </Marker>
      )}
      {ambulanceLocation && (
        <Marker
          position={[ambulanceLocation.latitude, ambulanceLocation.longitude]}
          icon={ambulanceIcon}
        >
          <Popup>
            Ambulance {request.ambulanceId}
            <br />
            {request.status}
          </Popup>
        </Marker>
      )}
    </MapContainer>
  );
}

export default AmbulanceMap;
