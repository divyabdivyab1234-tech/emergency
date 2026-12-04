// Socket.IO Real-time event handler for Member 3
// Coordinates real-time updates between Member 1 (Witness), Member 2 (Hospital), and Admin

const setupSocketHandlers = (io) => {
  io.on("connection", (socket) => {
    console.log(`🔌 New client connected to Socket.IO: ${socket.id}`);

    socket.on("ambulance:join", (payload) => {
      const requestId = payload?.requestId;
      if (typeof requestId === "string" && requestId.trim()) {
        socket.join(requestId.trim());
      }
    });

    socket.on("ambulance:leave", (payload) => {
      const requestId = payload?.requestId;
      if (typeof requestId === "string" && requestId.trim()) {
        socket.leave(requestId.trim());
      }
    });

    // Join role-specific or incident-specific rooms (e.g. police_station_<id>, emergency_<id>, report_<id>)
    socket.on("join_room", ({ room, role, userName } = {}) => {
      if (typeof room !== "string" || !room.trim()) return;
      const normalizedRoom = room.trim();
      socket.join(normalizedRoom);
      console.log(`👤 User "${userName || socket.id}" (${role || "Guest"}) joined room: ${normalizedRoom}`);

      socket.to(normalizedRoom).emit("user_joined", {
        userId: socket.id,
        userName,
        message: `${userName || "A user"} joined the room.`
      });
    });

    // 1. SOS Trigger Event (from Member 1 Witness)
    socket.on("send_sos", (data) => {
      console.log("🚨 SOS RECEIVED:", data);

      const alertPayload = {
        id: data.id || `sos_${Date.now()}`,
        location: data.location || { lat: 12.9716, lng: 77.5946 },
        severity: data.severity || "Severe",
        incidentType: data.incidentType || "Emergency SOS",
        description: data.description || "Immediate emergency assistance requested",
        victim: data.victim || { name: "Citizen in Distress", phone: "" },
        timestamp: new Date().toISOString()
      };

      // Broadcast immediately to Admin Control Room, Hospital Portals & Ambulance Fleet
      io.to("admin_room").emit("new_sos_alert", alertPayload);
      io.to("hospital_room").emit("new_sos_alert", alertPayload);
      io.to("ambulance_room").emit("new_sos_alert", alertPayload);
      io.emit("global_emergency_alert", alertPayload);

      // Acknowledge back to sender
      socket.emit("sos_acknowledged", {
        success: true,
        message: "Emergency broadcast received. Help has been notified!",
        alertId: alertPayload.id
      });
    });

    // 2. Live Ambulance GPS Update (from Member 2 Ambulance Driver)
    socket.on("update_location", (data) => {
      // data: { emergencyId, requestId, ambulanceId, vehicleNumber, lat, lng, speed, heading }
      const { emergencyId, requestId, lat, lng } = data;
      const timestamp = new Date().toISOString();

      // Stream coordinates to the specific incident room (where Member 1 is tracking)
      if (emergencyId) {
        io.to(`emergency_${emergencyId}`).emit("ambulance_location_updated", {
          ambulanceId: data.ambulanceId,
          vehicleNumber: data.vehicleNumber,
          lat,
          lng,
          timestamp
        });
      }

      if (requestId) {
        io.to(requestId).emit("ambulance:location:update", {
          ambulanceId: data.vehicleNumber || data.ambulanceId,
          requestId,
          latitude: lat,
          longitude: lng,
          timestamp,
          status: data.status || "EN_ROUTE"
        });
      }

      // Also notify admin room for central live map tracking
      io.to("admin_room").emit("ambulance_location_updated", data);
    });

    // 3. Live ER Chat Message (Between Witness & Hospital ER / Dispatch)
    socket.on("send_message", (messageData) => {
      // messageData: { room, sender, senderRole, text, timestamp }
      const payload = {
        id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sender: messageData.sender || "Anonymous",
        senderRole: messageData.senderRole || "user",
        text: messageData.text,
        timestamp: new Date().toISOString()
      };

      if (messageData.room) {
        io.to(messageData.room).emit("new_message", payload);
      } else {
        io.emit("new_message", payload);
      }
    });

    // 4. Emergency Status Change (e.g. Hospital accepts case, ambulance arrives)
    socket.on("status_change", (data) => {
      // data: { emergencyId, status, hospitalName, eta }
      io.emit("emergency_status_updated", data);
      if (data.emergencyId) {
        io.to(`emergency_${data.emergencyId}`).emit("emergency_status_updated", data);
      }
    });

    // 5. Targeted Police Response Status Update
    socket.on("police_status_change", (data = {}) => {
      if (data.policeStationId) {
        io.to(`police_station_${data.policeStationId}`).emit("police_status_updated", data);
      }
      if (data.stationKey) {
        io.to(`police_station_${data.stationKey}`).emit("police_status_updated", data);
      }
      if (data.emergencyId) {
        io.to(`emergency_${data.emergencyId}`).emit("police_status_updated", data);
      }
      if (data.reportId) {
        io.to(`report_${data.reportId}`).emit("police_status_updated", data);
      }
      io.to("admin_room").emit("police_status_updated", data);
    });

    socket.on("disconnect", () => {
      console.log(`❌ Client disconnected: ${socket.id}`);
    });
  });
};

module.exports = setupSocketHandlers;
