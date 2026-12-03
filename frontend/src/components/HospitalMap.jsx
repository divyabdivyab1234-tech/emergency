import { useEffect } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";

const locationIcon = L.divIcon({
  className: "hospital-location-icon",
  html: '<span class="accident-marker"></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

const hospitalIcon = L.divIcon({
  className: "hospital-location-icon",
  html: '<span class="hospital-marker"></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

function FitMap({ location, hospitals }) {
  const map = useMap();

  useEffect(() => {
    if (!location) {
      return;
    }

    const points = [
      [location.latitude, location.longitude],
      ...hospitals
        .map((hospital) => {
          const latitude =
            hospital.latitude ?? hospital.location?.latitude ?? hospital.location?.lat;
          const longitude =
            hospital.longitude ?? hospital.location?.longitude ?? hospital.location?.lng;
          return Number.isFinite(latitude) &&
            Number.isFinite(longitude)
            ? [latitude, longitude]
            : null;
        })
        .filter(Boolean),
    ];

    if (points.length === 1) {
      map.setView(points[0], 13);
    } else {
      map.fitBounds(points, { padding: [35, 35], maxZoom: 14 });
    }
  }, [location, hospitals, map]);

  return null;
}

function HospitalMap({ location, hospitals, onViewDetails }) {
  if (!location) {
    return null;
  }

  return (
    <div className="hospital-map-section">
      <h2>Hospital Map</h2>
      <MapContainer
        className="hospital-leaflet-map"
        center={[location.latitude, location.longitude]}
        zoom={12}
        scrollWheelZoom
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitMap location={location} hospitals={hospitals} />

        <Marker
          position={[location.latitude, location.longitude]}
          icon={locationIcon}
        >
          <Popup>
            Accident/User location
          </Popup>
        </Marker>

        {hospitals.map((hospital) => {
          const latitude =
            hospital.latitude ?? hospital.location?.latitude ?? hospital.location?.lat;
          const longitude =
            hospital.longitude ?? hospital.location?.longitude ?? hospital.location?.lng;

          if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude)
          ) {
            return null;
          }

          return (
            <Marker
              key={hospital._id}
              position={[latitude, longitude]}
              icon={hospitalIcon}
            >
              <Popup>
                <strong>{hospital.name}</strong>
                {hospital.distanceKm != null && (
                  <span>{hospital.distanceKm} km away</span>
                )}
                {hospital.emergencySuitable && (
                  <span>Recommended emergency hospital</span>
                )}
                <button
                  type="button"
                  onClick={() => onViewDetails(hospital)}
                >
                  View Details
                </button>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}

export default HospitalMap;
