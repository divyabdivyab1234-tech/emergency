const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Emergency = require("../models/Emergency");
const AmbulanceRequest = require("../models/ambulanceRequest");
const Ambulance = require("../models/Ambulance");
const PoliceNotification = require("../models/PoliceNotification");
const PoliceUnit = require("../models/PoliceUnit");
const User = require("../models/User");
const { getJwtSecret } = require("../middleware/authMiddleware");
const {
  acknowledgeNotification
} = require("../services/emergencyNotificationService");

const canJoinEmergencyRoom = async (socket, room) => {
  const emergencyId = room.slice("emergency_".length);
  if (!mongoose.Types.ObjectId.isValid(emergencyId)) return false;

  const role = socket.data.user?.role;
  if (role === "admin") return true;
  const emergency = await Emergency.findById(emergencyId).select("_id reportedBy assignedHospital");
  if (!emergency) return false;

  if (role === "witness") {
    return String(emergency.reportedBy || "") === String(socket.data.user.id);
  }
  if (role === "hospital") {
    const user = await User.findById(socket.data.user.id).select("assignedHospital");
    return Boolean(
      user?.assignedHospital &&
      String(user.assignedHospital) === String(emergency.assignedHospital || "")
    );
  }
  if (role === "ambulance") {
    const user = await User.findById(socket.data.user.id).select("assignedAmbulance");
    if (!user?.assignedAmbulance) return false;
    return Boolean(
      await Ambulance.exists({
        currentEmergency: emergency._id,
        _id: user.assignedAmbulance
      })
    );
  }
  if (role === "police") {
    const alert = await PoliceNotification.findOne({
      emergencyId: emergency._id,
      assignedUnitId: { $ne: null }
    }).select("assignedUnitId");
    if (!alert) return false;
    return Boolean(
      await PoliceUnit.exists({
        _id: alert.assignedUnitId,
        officerId: socket.data.user.id
      })
    );
  }
  return false;
};

const canJoinHospitalRoom = async (socket, room) => {
  const hospitalId = room.slice("hospital_".length);
  if (!mongoose.Types.ObjectId.isValid(hospitalId)) return false;
  if (socket.data.user?.role === "admin") return true;
  if (socket.data.user?.role !== "hospital") return false;
  const user = await User.findById(socket.data.user.id).select("assignedHospital");
  return Boolean(
    user?.assignedHospital &&
    String(user.assignedHospital) === String(hospitalId)
  );
};

const canJoinAmbulanceRoom = async (socket, room) => {
  const ambulanceId = room.slice("ambulance_".length);
  if (!mongoose.Types.ObjectId.isValid(ambulanceId)) return false;
  if (socket.data.user?.role === "admin") return true;
  if (socket.data.user?.role !== "ambulance") return false;
  const user = await User.findById(socket.data.user.id).select("assignedAmbulance");
  return Boolean(
    user?.assignedAmbulance &&
    String(user.assignedAmbulance) === String(ambulanceId)
  );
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
        getJwtSecret()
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
      if (!/^AR[A-F0-9]{32}$/.test(requestId) || !role) return;

      try {
        const request = await AmbulanceRequest.findOne({ requestId }).select(
          "emergencyId hospitalId assignedAmbulanceDocId"
        );
        if (!request) return;

        if (role === "witness") {
          const emergency = await Emergency.findOne({
            _id: request.emergencyId,
            reportedBy: socket.data.user.id
          }).select("_id");
          if (!emergency) return;
        } else if (role === "hospital") {
          const user = await User.findById(socket.data.user.id).select("assignedHospital");
          if (
            !user?.assignedHospital ||
            String(user.assignedHospital) !== String(request.hospitalId || "")
          ) return;
        } else if (role === "ambulance") {
          const user = await User.findById(socket.data.user.id).select("assignedAmbulance");
          if (
            !user?.assignedAmbulance ||
            String(user.assignedAmbulance) !== String(request.assignedAmbulanceDocId || "")
          ) return;
        } else if (role !== "admin") {
          return;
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

    socket.on("emergency:watch", async (payload = {}) => {
      const reportId = typeof payload.reportId === "string" ? payload.reportId.trim() : "";
      if (!/^ER[A-F0-9]{32}$/.test(reportId)) return;
      try {
        const emergency = await Emergency.findOne({ reportId }).select("_id reportedBy");
        if (!emergency) return;
        const role = socket.data.user?.role;
        if (!role || !["witness", "admin"].includes(role)) return;
        if (role === "witness" && String(emergency.reportedBy || "") !== String(socket.data.user.id)) {
          return;
        }
        socket.join(`report_${reportId}`);
      } catch (error) {
        console.error("Could not authorize emergency tracking room:", error);
      }
    });

    socket.on("join_room", async (payload = {}) => {
      const room = typeof payload.room === "string" ? payload.room.trim() : "";
      const role = socket.data.user?.role;
      let targetRoom = room;
      const dashboardRoomRoles = {
        admin_room: ["admin"],
        hospital_room: ["hospital", "admin"],
        ambulance_room: ["ambulance", "admin"],
        police_room: ["police", "admin"]
      };

      try {
        let authorized = dashboardRoomRoles[room]?.includes(role) || false;
        if (room === "hospital_room" && role === "hospital") {
          const user = await User.findById(socket.data.user.id).select("assignedHospital");
          targetRoom = user?.assignedHospital
            ? `hospital_${user.assignedHospital}`
            : "";
          authorized = Boolean(targetRoom);
        }
        if (room === "ambulance_room" && role === "ambulance") {
          const user = await User.findById(socket.data.user.id).select("assignedAmbulance");
          targetRoom = user?.assignedAmbulance
            ? `ambulance_${user.assignedAmbulance}`
            : "";
          authorized = Boolean(targetRoom);
        }
        if (room.startsWith("emergency_")) {
          authorized = await canJoinEmergencyRoom(socket, room);
        }
        if (targetRoom.startsWith("hospital_")) {
          authorized = await canJoinHospitalRoom(socket, targetRoom);
        }
        if (targetRoom.startsWith("ambulance_")) {
          authorized = await canJoinAmbulanceRoom(socket, targetRoom);
        }

        if (!authorized) {
          socket.emit("room_join_error", {
            room,
            message: "This account is not authorized to join that room."
          });
          return;
        }

        socket.join(targetRoom);
        socket.to(targetRoom).emit("user_joined", {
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

    socket.on("disconnect", () => {
      console.log(`Socket client disconnected: ${socket.id}`);
    });
  });
};

module.exports = setupSocketHandlers;
