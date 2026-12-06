import { MapContainer, CircleMarker, Popup, TileLayer, useMap } from "react-leaflet";
import { useEffect } from "react";

const isCoordinate = (value, minimum, maximum) =>
  Number.isFinite(value) && value >= minimum && value <= maximum;

function FitEmergencyLocations({ points }) {
  const map = useMap();

  useEffect(() => {
    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 14);
    } else if (points.length > 1) {
      map.fitBounds(
        points.map((point) => [point.latitude, point.longitude]),
        { padding: [35, 35], maxZoom: 15 }
      );
    }
  }, [map, points]);

  return null;
}

const getMarkerColor = (type) => {
  if (type === "incident") return "#b42332";
  if (type === "hospital") return "#24558A";
  if (type === "police") return "#1d4ed8";
  return "#16A36A";
};

export default function EmergencyResponseMap({
  accident,
  hospital,
  ambulance,
  police
}) {
  const points = [accident, hospital, ambulance, police].filter(
    (point) =>
      point &&
      isCoordinate(point.latitude, -90, 90) &&
      isCoordinate(point.longitude, -180, 180)
  );
  if (!points.length) return null;

  return (
    <div className="emergency-response-map">
      <MapContainer
        center={[points[0].latitude, points[0].longitude]}
        zoom={13}
        scrollWheelZoom
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitEmergencyLocations points={points} />
        {points.map((point) => (
          <CircleMarker
            key={point.type}
            center={[point.latitude, point.longitude]}
            radius={point.type === "incident" ? 9 : 7}
            pathOptions={{
              color: getMarkerColor(point.type),
              fillOpacity: 0.9
            }}
          >
            <Popup>
              <strong>{point.label}</strong>
              <br />
              {point.status}
              {point.isSimulated ? " (Simulation Mode)" : ""}
              <br />
              {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      <div className="emergency-map-legend">
        <span><i className="incident" /> Incident</span>
        {hospital && <span><i className="hospital" /> Selected hospital</span>}
        {ambulance && <span><i className="ambulance" /> Ambulance</span>}
        {police && <span><i className="police" /> Police unit</span>}
      </div>
    </div>
  );
}
