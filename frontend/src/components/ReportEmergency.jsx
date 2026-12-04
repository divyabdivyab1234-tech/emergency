import React, { useState } from "react";
import {
  Siren,
  MapPin,
  Image,
  Send,
  CheckCircle,
} from "lucide-react";
import { geocodeLocation } from "../services/hospitalService";
import { submitEmergencyReport } from "../services/emergencyService";

function ReportEmergency({
  setNotification,
  aiDraft,
  onClearDraft,
  onLocationCaptured,
  onEmergencyGenerated,
}) {
  const [incidentType, setIncidentType] =
    useState("Road Accident");

  const [description, setDescription] =
    useState(() => aiDraft?.description || "");

  const [imageName, setImageName] =
    useState("");
  const [imageData, setImageData] =
    useState("");

  const [location, setLocation] =
    useState(null);
  const [locationText, setLocationText] =
    useState("");
  const [submitting, setSubmitting] =
    useState(false);

  const [submitted, setSubmitted] =
    useState(false);
  const [generatedReport, setGeneratedReport] =
    useState(null);

  // Get current location
  const getLocation = () => {
    if (!navigator.geolocation) {
      setNotification(
        "Geolocation is not supported by this browser."
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        setLocation(nextLocation);
        onLocationCaptured?.(nextLocation);

        setNotification(
          "Your location has been captured."
        );
      },
      () => {
        setNotification(
          "Unable to get your location. Please allow location access."
        );
      }
    );
  };

  // Submit emergency
  const handleSubmit = async (event) => {
    event.preventDefault();
    let reportLocation = location;

    if (!reportLocation && locationText.trim()) {
      try {
        const geocoded = await geocodeLocation(locationText.trim());
        if (geocoded.success) {
          reportLocation = {
            latitude: geocoded.latitude,
            longitude: geocoded.longitude,
          };
        } else {
          setNotification("Unable to determine accident location.");
          return;
        }
      } catch (error) {
        console.error("Geocoding failed:", error);
        setNotification("Unable to determine accident location.");
        return;
      }
    }

    if (!reportLocation) {
      setNotification(
        "Accident location is required to find nearby hospitals."
      );
      return;
    }

    setSubmitting(true);
    let report;
    try {
      report = await submitEmergencyReport({
        incidentType,
        description,
        photoUrl: imageData,
        locationText: locationText.trim(),
        latitude: reportLocation.latitude,
        longitude: reportLocation.longitude,
      });
    } catch (error) {
      setSubmitting(false);
      setNotification(error.message);
      return;
    }

    setSubmitting(false);
    setGeneratedReport(report);
    setSubmitted(true);
    onClearDraft?.();
    onLocationCaptured?.(reportLocation);
    onEmergencyGenerated?.(report);
    setNotification(
      report.persisted
        ?         `Emergency ${report.reportId} created. Automatic hospital and responder dispatch started.`
        : "Emergency report generated. Finding nearby hospitals."
    );
  };

  return (
    <section className="page-section">

      {/* Heading */}
      <div className="page-heading">
        <div>
          <h1>Report Emergency</h1>

          <p>
            Provide details about the emergency
            situation.
          </p>
        </div>
      </div>


      {/* Success Message */}
      {submitted && (
        <div className="success-message">

          <CheckCircle size={22} />

          <div>
            <strong>
              EMERGENCY REPORT GENERATED
            </strong>

            <p>
              Report ID: {generatedReport?.reportId}
              <br />
              Severity: {generatedReport?.severity}
              <br />
              Accident Location: {generatedReport?.locationText}
              <br />
              Coordinates: {generatedReport?.latitude.toFixed(6)},{" "}
              {generatedReport?.longitude.toFixed(6)}
            </p>
          </div>

        </div>
      )}


      {/* Form */}
      <form
        className="content-card emergency-form"
        onSubmit={handleSubmit}
      >

        {/* Emergency Type */}
        <div className="form-group">

          <label>
            Emergency Type
          </label>

          <select
            value={incidentType}
            onChange={(e) =>
              setIncidentType(e.target.value)
            }
          >

            <option value="Road Accident">
              Road Accident
            </option>

            <option value="Medical Emergency">
              Medical Emergency
            </option>

            <option value="Fire Emergency">
              Fire Emergency
            </option>

            <option value="Other">
              Other
            </option>

          </select>

        </div>

        {/* Description */}
        <div className="form-group">

          <label>
            Describe the Emergency
          </label>

          <textarea
            value={description}
            onChange={(e) =>
              setDescription(e.target.value)
            }
            placeholder="Describe what happened..."
            rows="5"
          />

        </div>


        {/* Location */}
        <div className="form-group">

          <label>
            Emergency Location
          </label>
          <input
            className="location-text-input"
            type="text"
            value={locationText}
            onChange={(event) => setLocationText(event.target.value)}
            placeholder="Example: NH 44 near Hosur"
          />

          <div className="location-box">

            <div>
              <MapPin size={20} />

              {location ? (
                <span>
                  Location captured
                  <br />

                  <small>
                    {location.latitude.toFixed(6)},
                    {" "}
                    {location.longitude.toFixed(6)}
                  </small>
                </span>
              ) : (
                <span>
                  Location not captured
                </span>
              )}
            </div>

            <button
              type="button"
              className="outline-button"
              onClick={getLocation}
            >
              <MapPin size={17} />
              Get Location
            </button>

          </div>

        </div>


        {/* Image */}
        <div className="form-group">

          <label>
            Emergency Image
          </label>

          <label className="file-upload">

            <Image size={20} />

            <span>
              {imageName ||
                "Upload an image"}
            </span>

            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file =
                  e.target.files?.[0];

                if (file) {
                  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
                    setNotification("Choose a PNG, JPEG, or WebP image.");
                    e.target.value = "";
                    return;
                  }
                  if (file.size > 5 * 1024 * 1024) {
                    setNotification("Emergency images must be smaller than 5 MB.");
                    e.target.value = "";
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string") {
                      setImageName(file.name);
                      setImageData(reader.result);
                    }
                  };
                  reader.onerror = () => setNotification("Unable to read the selected image.");
                  reader.readAsDataURL(file);
                }
              }}
            />

          </label>

        </div>


        {/* Submit */}
        <button
          type="submit"
          className="primary-button"
          disabled={submitting}
        >
          <Send size={19} />

          {submitting ? "Sending SOS..." : "Send SOS & Automatically Dispatch"}
        </button>

      </form>


      {/* Information */}
      <div className="disclaimer">

        <Siren size={20} />

        <p>
          In a real emergency, contact your
          local emergency services immediately.
          This application is a project prototype.
        </p>

      </div>

    </section>
  );
}

export default ReportEmergency;