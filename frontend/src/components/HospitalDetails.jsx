import React from "react";
import {
  Activity,
  MapPin,
  Phone,
  Star,
  Bed,
  Wind,
  Siren,
  ArrowLeft,
  ExternalLink,
  Ambulance,
} from "lucide-react";

function HospitalDetails({
  hospital,
  onClose,
  accidentLocation,
  onRequestAmbulance,
}) {
  if (!hospital) {
    return null;
  }

  const displayAddress = hospital.address || hospital.location?.address || "Bengaluru";
  const displayCity = hospital.city || hospital.location?.city || "";

  const openMaps = () => {
    const latitude =
      hospital.latitude ?? hospital.location?.latitude ?? hospital.location?.lat;
    const longitude =
      hospital.longitude ?? hospital.location?.longitude ?? hospital.location?.lng;
    const destination = latitude != null && longitude != null
      ? `${latitude},${longitude}`
      : encodeURIComponent(
          `${hospital.name}, ${displayAddress}, ${displayCity}`
        );

    const origin =
      accidentLocation?.latitude != null &&
      accidentLocation?.longitude != null
        ? `&origin=${accidentLocation.latitude},${accidentLocation.longitude}`
        : "";

    window.open(
      `https://www.google.com/maps/dir/?api=1${origin}&destination=${destination}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const emergencyAvailable =
    hospital.source === "openstreetmap"
      ? hospital.emergency
      : Boolean(
          hospital.facilities?.emergency ||
          hospital.emergencyDepartment ||
          hospital.emergency ||
          hospital.availability?.emergency
        );
  const icuAvailable =
    hospital.source === "openstreetmap"
      ? hospital.icu
      : Boolean(
          hospital.facilities?.icu ||
          hospital.icu ||
          (hospital.icuBeds?.available ?? 0) > 0 ||
          (hospital.availability?.icuBeds ?? 0) > 0
        );
  const traumaAvailable =
    hospital.source === "openstreetmap"
      ? hospital.traumaCare
      : Boolean(
          hospital.facilities?.traumaCare ||
          hospital.traumaCenter ||
          hospital.traumaCare
        );
  const bloodBankAvailable =
    hospital.source === "openstreetmap"
      ? hospital.bloodBank
      : Boolean(hospital.facilities?.bloodBank || hospital.bloodBank);
  const oxygenAvailable =
    hospital.source === "openstreetmap"
      ? hospital.oxygen
      : Boolean(hospital.oxygenAvailable || hospital.oxygen);
  const ambulanceAvailable =
    hospital.source === "openstreetmap"
      ? hospital.ambulance
      : Boolean(hospital.ambulanceAvailable || hospital.ambulance);
  const latitude =
    hospital.latitude ?? hospital.location?.latitude ?? hospital.location?.lat;
  const longitude =
    hospital.longitude ?? hospital.location?.longitude ?? hospital.location?.lng;
  const hasCoordinates =
    typeof latitude === "number" &&
    typeof longitude === "number";
  const mapUrl = hasCoordinates
    ? `https://www.openstreetmap.org/export/embed.html?bbox=${longitude - 0.03}%2C${latitude - 0.03}%2C${longitude + 0.03}%2C${latitude + 0.03}&layer=mapnik&marker=${latitude}%2C${longitude}`
    : null;

  return (
    <div className="hospital-details">

      {hospital.source === "openstreetmap" && (
        <div className="source-badge">
          OpenStreetMap discovery — real-time bed and availability data is not available
        </div>
      )}
      {hospital.availabilitySource === "sample" && (
        <div className="source-badge">Seeded capacity is sample data, not live availability.</div>
      )}
      {hospital.availabilitySource !== "staff_reported" &&
        hospital.availabilitySource !== "sample" &&
        hospital.source !== "openstreetmap" && (
          <div className="source-badge">Live bed and facility availability has not been verified.</div>
        )}

      {/* Header */}
      <div className="details-header">

        <button
          className="secondary-button"
          onClick={onClose}
        >
          <ArrowLeft size={17} />
          Back
        </button>

        <div className="details-title">
          <div className="hospital-icon">
            <Activity size={25} />
          </div>

          <div>
            <h1>{hospital.name}</h1>

            <div className="hospital-location">
              <MapPin size={16} />

              <span>
                {displayAddress}{displayCity ? `, ${displayCity}` : ""}
              </span>
            </div>
          </div>
        </div>

      </div>


      {/* Rating */}
      {hospital.source !== "openstreetmap" && hospital.rating != null && (
      <div className="details-rating">

        <Star size={18} fill="currentColor" />

        <strong>
          {hospital.rating}
        </strong>

        <span>
          Hospital Rating
        </span>

      </div>
      )}


      {/* Facilities */}
      <div className="details-section">

        <h2>
          Emergency Facilities
        </h2>

        <div className="details-facilities">

          <div
            className={
              emergencyAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Siren size={20} />

            <span>
              Emergency
            </span>

            <strong>
              {emergencyAvailable == null
                ? "Information unavailable"
                : emergencyAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>


          <div
            className={
              icuAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Bed size={20} />

            <span>
              ICU
            </span>

            <strong>
              {icuAvailable == null
                ? "Information unavailable"
                : icuAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>


          <div
            className={
              traumaAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Activity size={20} />

            <span>
              Trauma Care
            </span>

            <strong>
              {traumaAvailable == null
                ? "Information unavailable"
                : traumaAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>


          <div
            className={
              bloodBankAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Activity size={20} />

            <span>
              Blood Bank
            </span>

            <strong>
              {bloodBankAvailable == null
                ? "Information unavailable"
                : bloodBankAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>


          <div
            className={
              oxygenAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Wind size={20} />

            <span>
              Oxygen
            </span>

            <strong>
              {oxygenAvailable == null
                ? "Information unavailable"
                : oxygenAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>

          <div
            className={
              ambulanceAvailable
                ? "facility-available"
                : "facility-unavailable"
            }
          >
            <Ambulance size={20} />

            <span>
              Ambulance
            </span>

            <strong>
              {ambulanceAvailable == null
                ? "Information unavailable"
                : ambulanceAvailable
                  ? "Available"
                  : "Not Available"}
            </strong>
          </div>

        </div>

      </div>


      {/* Availability */}
      {hospital.source !== "openstreetmap" && (
      <div className="details-section">

        <h2>
          Current Availability
        </h2>

        <div className="availability-grid">

          <div className="availability-box">
            <Bed size={22} />

            <span>
              ICU Beds
            </span>

            <strong>
              {hospital.availabilitySource === "staff_reported"
                ? hospital.availability?.icuBeds ?? hospital.icuBeds?.available ?? "Unreported"
                : "Unverified"}
            </strong>
          </div>


          <div className="availability-box">
            <Wind size={22} />

            <span>
              Ventilators
            </span>

            <strong>
              {hospital.availabilitySource === "staff_reported"
                ? hospital.availability?.ventilators ?? "Unreported"
                : "Unverified"}
            </strong>
          </div>


          <div className="availability-box">
            <Activity size={22} />

            <span>
              Trauma / Gen Beds
            </span>

            <strong>
              {hospital.availabilitySource === "staff_reported"
                ? hospital.availability?.traumaBeds ?? hospital.generalBeds?.available ?? "Unreported"
                : "Unverified"}
            </strong>
          </div>

        </div>

      </div>
      )}

      {/* Contact */}
      <div className="details-section">

        <h2>
          Contact Information
        </h2>

        <div className="contact-card">

          {hospital.phone && (
            <div>
              <Phone size={20} />
              <span>{hospital.phone}</span>
            </div>
          )}

          <div>
            <MapPin size={20} />

            <span>
              {displayAddress}{displayCity ? `, ${displayCity}` : ""}
            </span>
          </div>

        </div>

      </div>

      {/* Map */}
      {mapUrl && (
        <div className="details-section">
          <h2>
            Hospital Location
          </h2>

          <iframe
            className="hospital-map"
            title={`Map showing ${hospital.name}`}
            src={mapUrl}
            loading="lazy"
          />
        </div>
      )}

      {/* Actions */}
      <div className="details-actions">

        {onRequestAmbulance && (
          <button
            type="button"
            className="primary-button"
            onClick={() =>
              onRequestAmbulance({
                hospital,
                accidentLocation,
              })
            }
          >
            <Ambulance size={18} />
            Select Hospital
          </button>
        )}

        {hospital.phone && (
          <a
            href={`tel:${hospital.phone}`}
            className="primary-button"
          >
            <Phone size={18} />
            Call Hospital
          </a>
        )}
        {!hospital.phone && (
          <button
            type="button"
            className="primary-button"
            disabled
            title="Phone number not available"
          >
            <Phone size={18} />
            Call Unavailable
          </button>
        )}

        <button
          className="secondary-button"
          onClick={openMaps}
        >
          <MapPin size={18} />
          Get Directions
          <ExternalLink size={15} />
        </button>

      </div>

    </div>
  );
}

export default HospitalDetails;