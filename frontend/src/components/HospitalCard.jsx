import React from "react";
import {
  Activity,
  MapPin,
  Phone,
  Star,
} from "lucide-react";

function HospitalCard({ hospital, isAutomaticallySelected = false, onViewDetails }) {
  const facilities = [];

  if (
    hospital.facilities?.emergency ||
    hospital.emergencyDepartment ||
    hospital.availability?.emergency
  ) {
    facilities.push("Emergency");
  }

  if (hospital.facilities?.icu || (hospital.icuBeds?.available ?? 0) > 0 || (hospital.availability?.icuBeds ?? 0) > 0) {
    facilities.push("ICU");
  }

  if (hospital.facilities?.traumaCare) {
    facilities.push("Trauma Care");
  }

  if (hospital.facilities?.bloodBank || hospital.bloodBank) {
    facilities.push("Blood Bank");
  }
  if (hospital.traumaCenter) {
    facilities.push("Trauma Center");
  }
  if (hospital.ambulanceAvailable) {
    facilities.push("Ambulance");
  }
  if (hospital.oxygenAvailable) {
    facilities.push("Oxygen");
  }

  if (hospital.facilities?.ventilator || (hospital.availability?.ventilators ?? 0) > 0) {
    facilities.push("Ventilator");
  }

  const displayAddress = hospital.address || hospital.location?.address || "Address unavailable";
  const displayCity = hospital.city || hospital.location?.city || "";
  const icuBedsCount = hospital.availability?.icuBeds ?? hospital.icuBeds?.available ?? 0;
  const ventilatorsCount = hospital.availability?.ventilators ?? 0;
  const traumaBedsCount = hospital.availability?.traumaBeds ?? hospital.generalBeds?.available ?? 0;

  return (
    <div className="hospital-card">
      <div className="hospital-card-header">
        <div className="hospital-icon">
          <Activity size={22} />
        </div>

        {hospital.distanceKm != null && (
          <div className="nearby-distance">
            <MapPin size={16} />
            <strong>{hospital.distanceKm} km away</strong>
          </div>
        )}

        {hospital.emergencySuitable && (
          <div className="recommendation-badge">
            {isAutomaticallySelected
              ? "AI selected for this emergency"
              : "Eligible for automatic assignment"}
          </div>
        )}

        {!hospital.automaticAssignmentEligible &&
          hospital.automaticAssignmentReason &&
          hospital.source !== "openstreetmap" && (
            <div className="source-badge">
              {hospital.automaticAssignmentReason}
            </div>
          )}

        {hospital.source === "openstreetmap" && (
          <div className="source-badge">
            OpenStreetMap discovery — live facility details unavailable
          </div>
        )}
        {(hospital.isDemoData || hospital.availabilityMode === "demo") && (
          <div className="source-badge">
            SIMULATION MODE — synthetic facility data, not a live hospital or real-time bed count
          </div>
        )}

        <div>
          <h3>{hospital.name}</h3>

          <div className="hospital-location">
            <MapPin size={15} />
            <span>
              {displayAddress}{displayCity ? `, ${displayCity}` : ""}
            </span>
          </div>
        </div>
      </div>

      {hospital.source !== "openstreetmap" && hospital.rating != null && (
        <div className="hospital-rating">
          <Star size={16} fill="currentColor" />
          <span>{hospital.rating}</span>
        </div>
      )}

      <div className="hospital-facilities">
        {facilities.map((facility) => (
          <span
            className="facility-tag"
            key={facility}
          >
            {facility}
          </span>
        ))}
      </div>

      {hospital.source === "openstreetmap" ? (
        <div className="recommendation-badge">
          Bed and availability information unavailable
        </div>
      ) : (
        <div className="hospital-availability">
          <div>
            <span>ICU Beds</span>
            <strong>
              {icuBedsCount}
            </strong>
          </div>

          <div>
            <span>Ventilators</span>
            <strong>
              {ventilatorsCount}
            </strong>
          </div>

          <div>
            <span>Trauma / Gen</span>
            <strong>
              {traumaBedsCount}
            </strong>
          </div>
        </div>
      )}

      <div className="hospital-card-footer">
        {hospital.phone && (
          <a
            href={`tel:${hospital.phone}`}
            className="secondary-button"
          >
            <Phone size={16} />
            Call
          </a>
        )}
        {!hospital.phone && (
          <button
            type="button"
            className="secondary-button"
            disabled
            title="Phone number not available"
          >
            <Phone size={16} />
            Call Unavailable
          </button>
        )}

        <button
          className="primary-button"
          onClick={() => onViewDetails(hospital)}
        >
          View Details
        </button>
      </div>
    </div>
  );
}

export default HospitalCard;