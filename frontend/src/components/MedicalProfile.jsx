import React, { useState } from "react";
import {
  User,
  Droplets,
  AlertTriangle,
  Phone,
  Save,
  ShieldCheck,
} from "lucide-react";
import { saveUserMedicalProfile } from "../services/emergencyService";

const loadInitialProfile = (currentUser) => {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem("medicalProfile") || "{}") || {};
  } catch {
    saved = {};
  }

  return {
    name: saved.name || currentUser?.name || "",
    age: saved.age || (currentUser?.age != null ? String(currentUser.age) : ""),
    bloodGroup:
      saved.bloodGroup ||
      (currentUser?.bloodGroup && currentUser.bloodGroup !== "Unknown"
        ? currentUser.bloodGroup
        : ""),
    allergies:
      saved.allergies ||
      (currentUser?.allergies && currentUser.allergies !== "None reported"
        ? currentUser.allergies
        : ""),
    medicalConditions: saved.medicalConditions || currentUser?.medicalConditions || "",
    emergencyContact: saved.emergencyContact || currentUser?.familyPhone || "",
  };
};

function MedicalProfile({ setNotification, currentUser, onUserUpdated }) {
  const [profile, setProfile] = useState(() => loadInitialProfile(currentUser));
  const [saving, setSaving] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;

    setProfile((previous) => ({
      ...previous,
      [name]: value,
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);

    try {
      const result = await saveUserMedicalProfile(profile);
      if (result.user) {
        onUserUpdated?.(result.user);
      }
      setNotification(
        result.savedToServer
          ? "Medical profile saved to your account."
          : "Medical profile saved locally."
      );
    } catch (error) {
      setNotification(error.message || "Medical profile saved locally.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="page-section">

      {/* Heading */}
      <div className="page-heading">
        <div>
          <h1>Medical Profile</h1>

          <p>
            Store important medical information for
            emergency situations.
          </p>
        </div>
      </div>


      {/* Security Information */}
      <div className="success-message">

        <ShieldCheck size={22} />

        <div>
          <strong>
            Emergency Medical Information
          </strong>

          <p>
            Keep this information updated so it can
            help emergency responders understand
            your medical needs.
          </p>
        </div>

      </div>


      {/* Profile Form */}
      <form
        className="content-card medical-form"
        onSubmit={handleSave}
      >

        {/* Personal Information */}
        <div className="form-section">

          <div className="form-section-heading">

            <User size={22} />

            <div>
              <h3>Personal Information</h3>

              <p>
                Basic information used during an
                emergency.
              </p>
            </div>

          </div>


          <div className="form-grid">

            <div className="form-group">

              <label>
                Full Name
              </label>

              <input
                type="text"
                name="name"
                value={profile.name}
                onChange={handleChange}
                placeholder="Enter your name"
              />

            </div>


            <div className="form-group">

              <label>
                Age
              </label>

              <input
                type="number"
                name="age"
                value={profile.age}
                onChange={handleChange}
                placeholder="Enter your age"
              />

            </div>

          </div>

        </div>


        {/* Blood Group */}
        <div className="form-section">

          <div className="form-section-heading">

            <Droplets size={22} />

            <div>
              <h3>Blood Group</h3>

              <p>
                Important information for emergency
                medical treatment.
              </p>
            </div>

          </div>


          <div className="form-group">

            <label>
              Blood Group
            </label>

            <select
              name="bloodGroup"
              value={profile.bloodGroup}
              onChange={handleChange}
            >

              <option value="">
                Select blood group
              </option>

              <option value="A+">A+</option>
              <option value="A-">A-</option>
              <option value="B+">B+</option>
              <option value="B-">B-</option>
              <option value="AB+">AB+</option>
              <option value="AB-">AB-</option>
              <option value="O+">O+</option>
              <option value="O-">O-</option>

            </select>

          </div>

        </div>


        {/* Medical Information */}
        <div className="form-section">

          <div className="form-section-heading">

            <AlertTriangle size={22} />

            <div>
              <h3>Medical Information</h3>

              <p>
                Information that emergency responders
                may need to know.
              </p>
            </div>

          </div>


          <div className="form-group">

            <label>
              Allergies
            </label>

            <textarea
              name="allergies"
              value={profile.allergies}
              onChange={handleChange}
              placeholder="Example: Penicillin allergy"
              rows="3"
            />

          </div>


          <div className="form-group">

            <label>
              Medical Conditions
            </label>

            <textarea
              name="medicalConditions"
              value={profile.medicalConditions}
              onChange={handleChange}
              placeholder="Enter relevant medical conditions"
              rows="3"
            />

          </div>

        </div>


        {/* Emergency Contact */}
        <div className="form-section">

          <div className="form-section-heading">

            <Phone size={22} />

            <div>
              <h3>Emergency Contact</h3>

              <p>
                Person who can be contacted during
                an emergency.
              </p>
            </div>

          </div>


          <div className="form-group">

            <label>
              Emergency Contact Number
            </label>

            <input
              type="tel"
              name="emergencyContact"
              value={profile.emergencyContact}
              onChange={handleChange}
              placeholder="Enter contact number"
            />

          </div>

        </div>


        {/* Save */}
        <button
          type="submit"
          className="primary-button"
          disabled={saving}
        >
          <Save size={19} />
          {saving ? "Saving..." : "Save Medical Profile"}
        </button>

      </form>

    </section>
  );
}

export default MedicalProfile;