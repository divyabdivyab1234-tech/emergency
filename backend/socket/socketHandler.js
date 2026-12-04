const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const AmbulanceRequest = require("../models/ambulanceRequest");
const {
  acknowledgeNotification
} = require("../services/emergencyNotificationService");

const isCoordinate = (value, minimum, maximum) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= minimum &&
  value <= maximum;

const canJoinEmergencyRoom = async (socket, room) => {
  const emergencyId = room.slice("emergency_".length);
  if (!mongoose.Types.ObjectId.isValid(emergencyId)) return false;

  const role = socket.data.user?.role;
  if (["admin", "hospital", "ambulance"].includes(role)) return true;
  if (role !== "witness") return false;

  const emergency = await Emergency.findOne({
    _id: emergencyId,
    reportedBy: socket.data.user.id
  }).select("_id");
  return Boolean(emergency);
};

const setupSocketHandlers = (io) => {
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      socket.data.user = null;
      next();
      return;
    }

    try {
      socket.data.user = jwt.verify(
        token,
        process.env.JWT_SECRET || "fallback_secret_key"
      );
      next();
    } catch {
      next(new Error("Invalid or expired authentication token."));
    }
  });

  io.on("connection", (socket) => {
    console.log(`Socket client connected: ${socket.id}`);

    socket.on("ambulance:join", async (payload = {}) => {
      const requestId = typeof payload.requestId === "string" ? payload.requestId.trim() : "";
      const role = socket.data.user?.role;
      if (!requestId || !["admin", "hospital", "ambulance", "witness"].includes(role)) {
        return;
      }

      try {
        const request = await AmbulanceRequest.findOne({ requestId }).select("emergencyId");
        if (!request) return;

        if (role === "witness") {
          const emergency = await Emergency.findOne({
            _id: request.emergencyId,
            reportedBy: socket.data.user.id
          }).select("_id");
          if (!emergency) return;
        }

        socket.join(requestId);
      } catch (error) {
        console.error("Could not authorize ambulance tracking room:", error);
      }
    });

    socket.on("ambulance:leave", (payload = {}) => {
      const requestId = typeof payload.requestId === "string" ? payload.requestId.trim() : "";
      if (requestId && socket.rooms.has(requestId)) {
        socket.leave(requestId);
      }
    });

    socket.on("join_room", async (payload = {}) => {
      const room = typeof payload.room === "string" ? payload.room.trim() : "";
      const role = socket.data.user?.role;
      const dashboardRoomRoles = {
        admin_room: ["admin"],
        hospital_room: ["hospital", "admin"],
        ambulance_room: ["ambulance", "admin"],
        police_room: ["police", "admin"]
      };

      try {
        let authorized = dashboardRoomRoles[room]?.includes(role) || false;
        if (room.startsWith("emergency_")) {
          authorized = await canJoinEmergencyRoom(socket, room);
        }

        if (!authorized) {
          socket.emit("room_join_error", {
            room,
            message: "This account is not authorized to join that room."
          });
          return;
        }

        socket.join(room);
        socket.to(room).emit("user_joined", {
          userId: socket.id,
          userName: socket.data.user?.name || "Authenticated responder",
          message: `${socket.data.user?.name || "A responder"} joined the room.`
        });
      } catch (error) {
        console.error("Could not authorize Socket.IO room:", error);
        socket.emit("room_join_error", {
          room,
          message: "Unable to authorize this room."
        });
      }
    });

    socket.on("notification:acknowledge", async (payload = {}) => {
      try {
        if (!socket.data.user) {
          throw new Error("An authenticated dashboard is required to acknowledge alerts.");
        }
        const notification = await acknowledgeNotification(
          payload.notificationId,
          socket.data.user
        );
        socket.emit("notification:acknowledged", {
          notificationId: notification._id.toString(),
          status: notification.status,
          acknowledgedAt: notification.acknowledgedAt
        });
        io.to("admin_room").emit("notification:status_updated", {
          notificationId: notification._id.toString(),
          recipientType: notification.recipientType,
          status: notification.status,
          acknowledgedAt: notification.acknowledgedAt
        });
      } catch (error) {
        socket.emit("notification:acknowledgement_error", {
          notificationId: payload.notificationId,
          message: error.message || "Could not acknowledge emergency notification."
        });
      }
    });

    socket.on("send_sos", (data = {}) => {
      if (socket.data.user?.role !== "witness") return;
      if (
        !isCoordinate(data.location?.lat, -90, 90) ||
        !isCoordinate(data.location?.lng, -180, 180)
      ) {
        socket.emit("sos_acknowledged", {
          success: false,
          message: "Valid emergency coordinates are required."
        });
        return;
      }

      const alertPayload = {
        id: data.id || `sos_${Date.now()}`,
        location: data.location,
        severity: data.severity || "Severe",
        incidentType: data.incidentType || "Emergency SOS",
        description: data.description || "Immediate emergency assistance requested",
        timestamp: new Date().toISOString()
      };
      io.to("admin_room").emit("new_sos_alert", alertPayload);
      io.to("hospital_room").emit("new_sos_alert", alertPayload);
      io.to("ambulance_room").emit("new_sos_alert", alertPayload);
      io.emit("global_emergency_alert", alertPayload);
      socket.emit("sos_acknowledged", {
        success: true,
        message: "Emergency broadcast received.",
        alertId: alertPayload.id
      });
    });

    socket.on("update_location", (data = {}) => {
      if (socket.data.user?.role !== "ambulance") return;
      const { emergencyId, requestId, lat, lng } = data;
      if (!isCoordinate(lat, -90, 90) || !isCoordinate(lng, -180, 180)) return;

      const timestamp = new Date().toISOString();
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

      io.to("admin_room").emit("ambulance_location_updated", data);
    });

    socket.on("send_message", (messageData = {}) => {
      const room = typeof messageData.room === "string" ? messageData.room.trim() : "";
      const text = typeof messageData.text === "string" ? messageData.text.trim() : "";
      if (!socket.data.user || !room || !socket.rooms.has(room) || !text || text.length > 1000) {
        return;
      }

      const payload = {
        id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sender: socket.data.user.name || "Authenticated responder",
        senderRole: socket.data.user.role,
        text,
        timestamp: new Date().toISOString()
      };
      io.to(room).emit("new_message", payload);
    });

    socket.on("status_change", (data = {}) => {
      if (!["admin", "hospital", "ambulance"].includes(socket.data.user?.role)) return;
      io.emit("emergency_status_updated", data);
      if (data.emergencyId) {
        io.to(`emergency_${data.emergencyId}`).emit("emergency_status_updated", data);
      }
    });

    socket.on("disconnect", () => {
      console.log(`Socket client disconnected: ${socket.id}`);
    });
  });
};

module.exports = setupSocketHandlers;
