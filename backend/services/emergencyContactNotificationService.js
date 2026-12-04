const isValidPhoneNumber = (phone) => {
  if (typeof phone !== "string" || !/^[+()\d\s.-]{7,24}$/.test(phone)) {
    return false;
  }

  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
};

const notifyEmergencyContact = async (emergency) => {
  const phone = emergency.victimProfile?.familyPhone?.trim();
  if (!phone) {
    return { status: "not_provided", error: "" };
  }
  if (!isValidPhoneNumber(phone)) {
    return { status: "failed", error: "The registered emergency contact number is invalid." };
  }

  const webhookUrl = process.env.EMERGENCY_CONTACT_WEBHOOK_URL;
  if (!webhookUrl) {
    return { status: "not_configured", error: "" };
  }

  let url;
  try {
    url = new URL(webhookUrl);
  } catch {
    return { status: "failed", error: "Emergency contact webhook URL is invalid." };
  }
  if (url.protocol !== "https:") {
    return { status: "failed", error: "Emergency contact webhook must use HTTPS." };
  }

  const activeOffer =
    emergency.hospitalCandidates?.[emergency.hospitalCandidateIndex] || null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "emergency.contact_notification",
        recipient: phone,
        message: `Emergency ${emergency.reportId}: ${emergency.incidentType}, ${emergency.severity} severity. Location: ${emergency.location.address} (${emergency.location.lat}, ${emergency.location.lng}).`,
        emergency: {
          reportId: emergency.reportId,
          incidentType: emergency.incidentType,
          severity: emergency.severity,
          description: emergency.description,
          location: emergency.location,
          hospital: activeOffer
            ? {
                name: activeOffer.hospitalName,
                status: emergency.hospitalConfirmationStatus
              }
            : null,
          hospitalConfirmationStatus: emergency.hospitalConfirmationStatus
        }
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      await response.body?.cancel();
      return {
        status: "failed",
        error: `Emergency contact webhook returned HTTP ${response.status}.`
      };
    }

    await response.body?.cancel();
    return { status: "submitted", error: "" };
  } catch (error) {
    return {
      status: "failed",
      error:
        error.name === "AbortError"
          ? "Emergency contact webhook timed out."
          : "Emergency contact webhook could not be reached."
    };
  } finally {
    clearTimeout(timeoutId);
  }
};

module.exports = { notifyEmergencyContact };
