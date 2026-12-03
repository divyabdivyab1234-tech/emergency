import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Radio } from "lucide-react";

export default function DispatchChat({
  socket,
  connected,
  room,
  senderName,
  senderRole,
  quickReplies = [],
  title = "Real-Time Dispatch Chat",
  subtitle = "Send live updates to the witness & response team",
  activeIncidentLabel = "General Dispatch Channel"
}) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const endRef = useRef(null);

  useEffect(() => {
    if (!socket) return;

    const joinActiveRoom = () => {
      if (room) {
        socket.emit("join_room", {
          room,
          role: senderRole,
          userName: senderName
        });
      }
    };

    if (socket.connected) {
      joinActiveRoom();
    }
    socket.on("connect", joinActiveRoom);

    const handleNewMessage = (msg) => {
      if (!msg || !msg.text) return;
      setMessages((prev) => {
        if (msg.id && prev.some((item) => item.id === msg.id)) {
          return prev;
        }
        return [...prev.slice(-49), msg];
      });
    };

    const handleUserJoined = (notice) => {
      if (!notice?.message) return;
      setMessages((prev) => [
        ...prev.slice(-49),
        {
          id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sender: "System",
          senderRole: "system",
          text: notice.message,
          timestamp: new Date().toISOString()
        }
      ]);
    };

    socket.on("new_message", handleNewMessage);
    socket.on("user_joined", handleUserJoined);

    return () => {
      socket.off("connect", joinActiveRoom);
      socket.off("new_message", handleNewMessage);
      socket.off("user_joined", handleUserJoined);
    };
  }, [socket, room, senderName, senderRole]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const sendMessageText = (rawText) => {
    const trimmed = rawText.trim();
    if (!trimmed || !socket) return;

    socket.emit("send_message", {
      room: room || undefined,
      sender: senderName,
      senderRole,
      text: trimmed,
      timestamp: new Date().toISOString()
    });
    setText("");
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessageText(text);
  };

  return (
    <div className="content-card dispatch-chat-card">
      <div className="card-heading dispatch-chat-head">
        <div className="dispatch-chat-title">
          <div className="dispatch-chat-icon">
            <MessageSquare size={19} />
          </div>
          <div>
            <h3>{title}</h3>
            <p>{subtitle}</p>
          </div>
        </div>
        <span className={`socket-pill ${connected ? "online" : "offline"}`}>
          <Radio size={12} />
          {connected ? "Socket Live" : "Offline"}
        </span>
      </div>

      <div className="dispatch-room-bar">
        <span>Channel:</span>
        <strong>{activeIncidentLabel}</strong>
        {room && <code>{room}</code>}
      </div>

      <div className="dispatch-messages">
        {messages.length === 0 ? (
          <div className="dispatch-empty">
            No dispatch messages yet. Send a quick status update to the witness at the scene.
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isSystem = msg.senderRole === "system";
            const isSelf = msg.sender === senderName && msg.senderRole === senderRole;
            if (isSystem) {
              return (
                <div className="dispatch-msg-system" key={msg.id || idx}>
                  {msg.text}
                </div>
              );
            }
            return (
              <div
                className={`dispatch-msg ${isSelf ? "self" : "other"}`}
                key={msg.id || idx}
              >
                <div className="dispatch-msg-meta">
                  <strong>{msg.sender}</strong>
                  <span className="role-chip">{msg.senderRole}</span>
                  <time>
                    {msg.timestamp
                      ? new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit"
                        })
                      : ""}
                  </time>
                </div>
                <p>{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {quickReplies.length > 0 && (
        <div className="quick-reply-row">
          {quickReplies.map((reply) => (
            <button
              key={reply}
              type="button"
              className="quick-reply-chip"
              onClick={() => sendMessageText(reply)}
            >
              {reply}
            </button>
          ))}
        </div>
      )}

      <form className="dispatch-input-row" onSubmit={handleSubmit}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type status update for witness / scene..."
        />
        <button type="submit" className="primary-button" disabled={!text.trim()}>
          <Send size={15} /> Send
        </button>
      </form>
    </div>
  );
}
