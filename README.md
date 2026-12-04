# Smart Rescue

Smart Rescue records SOS incidents and automatically coordinates hospital admission, ambulance dispatch, and police notification. The victim does not choose a hospital.

## Run locally

1. Start MongoDB and configure the backend environment:

   ```text
   MONGO_URI=mongodb://127.0.0.1:27017/smart_rescue
   JWT_SECRET=replace-with-a-long-random-secret
   ```

2. Start the backend from `backend/` with `npm install` and `npm run dev`.
3. Start the frontend from `frontend/` with `npm install` and `npm run dev`. The frontend expects the API at `http://localhost:5000`.

Database-backed APIs require MongoDB. Configure `MONGO_URI`; the server can start without it, but emergency dispatch will not work.

## Optional integrations

| Variable | Purpose |
| --- | --- |
| `AI_API_KEY` (or `OPENAI_API_KEY`) | Enables AI severity assessment using an OpenAI-compatible API. |
| `AI_API_BASE_URL` | Optional API base URL; defaults to `https://api.openai.com/v1`. |
| `AI_MODEL` | Optional model name; defaults to `gpt-4o-mini`. |
| `GOOGLE_MAPS_API_KEY` | Enables traffic-aware travel-time estimates and supports the existing police-station lookup. Without it, hospital ETAs are labeled distance-based estimates. |
| `POLICE_WEBHOOK_URL` | Enables external police-alert delivery. Without it, police delivery is simulated and marked as such in the alert. |
| `EMERGENCY_CONTACT_WEBHOOK_URL` | Optional HTTPS endpoint that forwards a registered emergency contact notification. A successful response means the endpoint accepted it, not that an SMS or call was delivered. |
| `ALLOW_SAMPLE_HOSPITALS=true` | Explicitly allows seeded sample hospitals to participate in matching. Default: disabled. |
| `ALLOW_SAMPLE_AMBULANCES=true` | Explicitly allows sample ambulances to participate in dispatch. Default: disabled. |

When AI credentials are absent or the AI service fails, severity uses a transparent keyword/rule fallback. The response identifies `analysisMethod: "rule_based_fallback"` and does not claim that an uploaded image was analyzed. When AI is configured, an uploaded image and the supplied medical details are sent to that provider for triage support; do not send data unless the configured provider is approved for that data.

Hospital ranking is a transparent suitability and scoring process, not a separate machine-learning model: it excludes hospitals without verified availability or required emergency facilities, then scores eligible candidates using available bed capacity, distance, and estimated travel time. ICU and trauma requirements follow the triage result. The first candidate receives the request; it is not considered confirmed until hospital staff accept.

## Complete workflow test

1. Create/log in as hospital and ambulance users. In the hospital dashboard, report current facilities and bed counts. In the ambulance dashboard, choose a real registered unit, report it available, and provide a valid current GPS position. Unverified or unknown availability is not eligible for automatic dispatch.
2. As a victim, submit an SOS with browser location enabled. Hospital selection is automatic; the victim progress screen shows the assessment, offered hospital, confirmation state, ambulance status, and police status.
3. In the hospital dashboard, reject the offered request. The system should offer the next suitable ranked hospital. Accept the next offer to confirm admission.
4. After acceptance, the nearest verified available ambulance with a valid location is assigned. Check the ambulance dashboard and victim tracking for the assignment and live updates. If none qualifies, the emergency remains awaiting an ambulance and the admin dashboard is notified.
5. Check the police dashboard for the incident alert and delivery status. Without `POLICE_WEBHOOK_URL`, this is explicitly simulated rather than a real external dispatch.
6. If the victim has a registered emergency contact, configure `EMERGENCY_CONTACT_WEBHOOK_URL` to a trusted notification adapter. It receives a JSON `emergency.contact_notification` event containing the contact number, emergency summary, GPS location, and hospital-offer state. A `submitted` status means only that the endpoint returned a successful HTTP response; delivery must be confirmed by the adapter/provider. Without the webhook, the user sees that contacts were not notified.
7. Also test with no matching hospital and no available ambulance. The system should report those states; it must not fabricate a hospital, bed count, ambulance, location, or ETA.

Sample seed data is not live operational capacity. Enable the sample flags only for a clearly identified demo; use staff-reported hospital/ambulance data for operational testing.
