const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:5000";
const API_URL = `${API_BASE_URL}/api/hospitals`;

// Get all hospitals
export const getHospitals = async (search = "") => {
  try {
    const response = await fetch(
      `${API_URL}?q=${encodeURIComponent(search)}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.message || "Failed to fetch hospitals"
      );
    }

    return data;
  } catch (error) {
    console.error("Hospital API Error:", error);
    throw error;
  }
};

export const getNearbyHospitals = async ({
  latitude,
  longitude,
  radius = 25,
  search = "",
  limit = 50
}) => {
  const params = new URLSearchParams({
    lat: String(latitude),
    lng: String(longitude),
    radius: String(radius),
    limit: String(limit)
  });

  if (search.trim()) {
    params.set("q", search.trim());
  }

  const response = await fetch(
    `${API_URL}/nearby?${params.toString()}`
  );
  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to find nearby hospitals"
    );
  }

  return data;
};

export const geocodeLocation = async (location) => {
  const response = await fetch(
    `${API_URL}/geocode?location=${encodeURIComponent(location)}`
  );
  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Unable to determine accident location"
    );
  }

  return data;
};


// Get one hospital by ID
export const getHospitalById = async (id) => {
  try {
    const response = await fetch(
      `${API_URL}/${id}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.message || "Failed to fetch hospital"
      );
    }

    return data;
  } catch (error) {
    console.error(
      "Hospital Details Error:",
      error
    );

    throw error;
  }
};


// Update hospital availability
export const updateHospitalAvailability = async (
  id,
  availability
) => {
  try {
    const response = await fetch(
      `${API_URL}/${id}/availability`,
      {
        method: "PATCH",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          availability,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.message ||
          "Failed to update hospital availability"
      );
    }

    return data;
  } catch (error) {
    console.error(
      "Availability Update Error:",
      error
    );

    throw error;
  }
};


export default {
  getHospitals,
  getNearbyHospitals,
  geocodeLocation,
  getHospitalById,
  updateHospitalAvailability,
};