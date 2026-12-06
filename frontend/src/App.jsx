import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Ambulance,
  Brain,
  HeartPulse,
  Hospital,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldAlert,
  ShieldCheck,
  Siren,
  User,
  X
} from "lucide-react";
import "leaflet/dist/leaflet.css";
import "./App.css";
import AIAssessment from "./components/AIAssessment";
import AdminDashboard from "./components/AdminDashboard";
import AmbulanceDashboard from "./components/AmbulanceDashboard";
import AmbulanceTracking from "./components/AmbulanceTracking";
import Auth from "./components/Auth";
import Dashboard from "./components/Dashboard";
import HospitalDashboard from "./components/HospitalDashboard";
import Hospitals from "./components/Hospitals";
import EmergencyProgress from "./components/EmergencyProgress";
import MedicalProfile from "./components/MedicalProfile";
import PoliceDashboard from "./components/PoliceDashboard";
import PoliceTracking from "./components/PoliceTracking";
import ReportEmergency from "./components/ReportEmergency";
import {
  generateEmergencyReportId,
  getCurrentLocation,
  requestEmergencyAmbulance,
  submitEmergencyReport
} from "./services/emergencyService";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const getSavedUser = () => {
  try {
    const savedUser = localStorage.getItem("smartrescue_user");
    return savedUser ? JSON.parse(savedUser) : null;
  } catch {
    return null;
  }
};

const getDefaultPage = (user) => {
  if (user?.role === "admin") return "admin";
  if (user?.role === "hospital") return "hospital";
  if (user?.role === "ambulance") return "ambulance";
  if (user?.role === "police") return "police";
  return "dashboard";
};

const getSavedEmergency = () => {
  try {
    return JSON.parse(sessionStorage.getItem("smartEmergency.selectedEmergency"));
  } catch {
    return null;
  }
};

const getSavedAmbulanceRequest = () => {
  try {
    return JSON.parse(
      sessionStorage.getItem("smartEmergency.selectedAmbulanceRequest")
    );
  } catch {
    return null;
  }
};

const getInitialPage = (user) => {
  const defaultPage = getDefaultPage(user);
  if (defaultPage !== "dashboard" || !getSavedEmergency()?.reportId) {
    return defaultPage;
  }
  return "emergency-progress";
};

function App() {
  const [currentUser, setCurrentUser] = useState(getSavedUser);
  const [activePage, setActivePage] = useState(() => getInitialPage(getSavedUser()));
  const [showAuth, setShowAuth] = useState(false);
  const [serverStatus, setServerStatus] = useState("Checking...");
  const [simulationMode, setSimulationMode] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [notification, setNotification] = useState("");
  const [sosProcessing, setSosProcessing] = useState(false);
  const [search, setSearch] = useState("");
  const [accidentLocation, setAccidentLocation] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("smartEmergency.accidentLocation"));
    } catch {
      return null;
    }
  });
  const [selectedEmergency, setSelectedEmergency] = useState(getSavedEmergency);
  const [emergencyFlow, setEmergencyFlow] = useState(() => {
    const savedEmergency = getSavedEmergency();
    return savedEmergency
      ? {
          phase: "registered",
          reportId: savedEmergency.reportId,
          location: {
            latitude: savedEmergency.latitude,
            longitude: savedEmergency.longitude
          }
        }
      : null;
  });
  const [selectedAmbulanceRequest, setSelectedAmbulanceRequest] = useState(
    getSavedAmbulanceRequest
  );
  const [aiDraft, setAiDraft] = useState(null);
  const sosInProgressRef = useRef(false);

  useEffect(() => {
    let active = true;

    fetch(`${API_BASE_URL}/api/status`)
      .then((response) => {
        if (!response.ok) throw new Error(`Backend returned ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (active) {
          setServerStatus(data.success ? "Online" : "Offline");
          setSimulationMode(Boolean(data.simulationMode));
        }
      })
      .catch((error) => {
        console.error("Backend health check failed:", error);
        if (active) setServerStatus("Offline");
      });

    const token = localStorage.getItem("smartrescue_token");
    if (token) {
      fetch(`${API_BASE_URL}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(async (response) => {
          if (response.status === 401) {
            localStorage.removeItem("smartrescue_token");
            localStorage.removeItem("smartrescue_user");
            if (active) setCurrentUser(null);
            return null;
          }
          if (!response.ok) {
            throw new Error(`Session validation returned ${response.status}`);
          }
          return response.json();
        })
        .then((data) => {
          if (active && data?.success && data.user) {
            setCurrentUser(data.user);
            localStorage.setItem("smartrescue_user", JSON.stringify(data.user));
          }
        })
        .catch((error) => {
          console.error("Could not validate the current session:", error);
        });
    }

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (accidentLocation) {
      sessionStorage.setItem(
        "smartEmergency.accidentLocation",
        JSON.stringify(accidentLocation)
      );
    } else {
      sessionStorage.removeItem("smartEmergency.accidentLocation");
    }
  }, [accidentLocation]);

  useEffect(() => {
    if (selectedEmergency) {
      sessionStorage.setItem(
        "smartEmergency.selectedEmergency",
        JSON.stringify(selectedEmergency)
      );
    } else {
      sessionStorage.removeItem("smartEmergency.selectedEmergency");
    }
  }, [selectedEmergency]);

  useEffect(() => {
    if (selectedAmbulanceRequest?.requestId) {
      sessionStorage.setItem(
        "smartEmergency.selectedAmbulanceRequest",
        JSON.stringify(selectedAmbulanceRequest)
      );
    } else {
      sessionStorage.removeItem("smartEmergency.selectedAmbulanceRequest");
    }
  }, [selectedAmbulanceRequest]);

  const navigate = (page) => {
    setActivePage(page);
    setMobileMenu(false);
    setNotification("");
  };

  const registerSOSReport = async (location, locationText, reportId) => {
    setEmergencyFlow({ phase: "registering", location, locationText, reportId });
    try {
      const report = await submitEmergencyReport({
        incidentType: "Emergency SOS",
        description: "Emergency SOS activated",
        locationText,
        latitude: location.latitude,
        longitude: location.longitude,
        reportId
      });
      const selectedReport = {
        ...report,
        latitude: location.latitude,
        longitude: location.longitude,
        locationText,
        reportId: report.reportId || reportId
      };
      if (selectedEmergency?.reportId !== selectedReport.reportId) {
        setSelectedAmbulanceRequest(null);
      }
      setSelectedEmergency(selectedReport);
      setAccidentLocation({
        latitude: location.latitude,
        longitude: location.longitude
      });
      setEmergencyFlow({
        phase: "registered",
        location,
        locationText,
        reportId: selectedReport.reportId
      });
      setNotification(
        selectedReport.persisted
          ? `Emergency report ${selectedReport.reportId} registered. Hospital and police coordination started.`
          : selectedReport.persistenceError || "The report was not registered with the server."
      );
    } catch (error) {
      setEmergencyFlow({
        phase: "registration-failed",
        location,
        locationText,
        reportId,
        error: error.message
      });
      setNotification(error.message || "Emergency report registration failed.");
    }
  };

  const requestSOSLocation = async (reportId) => {
    if (sosInProgressRef.current) return;
    sosInProgressRef.current = true;
    setSosProcessing(true);
    setEmergencyFlow({ phase: "locating", reportId });
    setNotification("");
    try {
      const location = await getCurrentLocation();
      const locationText = `GPS coordinates: ${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`;
      await registerSOSReport(location, locationText, reportId);
    } catch (error) {
      let message = "Unable to capture your location.";
      if (error.code === 1) {
        message = "Location permission was denied. Enter the incident address or coordinates below.";
      } else if (error.code === 2) {
        message = "GPS location is unavailable. Enter the incident address or coordinates below.";
      } else if (error.code === 3) {
        message = "Location lookup timed out. Retry GPS or enter the incident location below.";
      } else if (error.code === "UNSUPPORTED") {
        message = "This browser does not support GPS. Enter the incident location below.";
      } else if (error.message) {
        message = error.message;
      }
      setEmergencyFlow({ phase: "location-required", reportId, error: message });
    } finally {
      sosInProgressRef.current = false;
      setSosProcessing(false);
    }
  };

  const handleSOS = () => {
    if (sosInProgressRef.current) return;
    if (selectedEmergency || emergencyFlow) {
      navigate("emergency-progress");
      return;
    }
    let reportId;
    try {
      reportId = generateEmergencyReportId();
    } catch (error) {
      setEmergencyFlow({
        phase: "location-required",
        error: error.message
      });
      navigate("emergency-progress");
      return;
    }
    navigate("emergency-progress");
    requestSOSLocation(reportId);
  };

  const handleManualSOSLocation = async ({ location, locationText }) => {
    if (sosInProgressRef.current) return;
    let reportId;
    try {
      reportId = emergencyFlow?.reportId || generateEmergencyReportId();
    } catch (error) {
      setEmergencyFlow({
        phase: "location-required",
        error: error.message
      });
      return;
    }
    sosInProgressRef.current = true;
    setSosProcessing(true);
    try {
      await registerSOSReport(location, locationText, reportId);
    } finally {
      sosInProgressRef.current = false;
      setSosProcessing(false);
    }
  };

  const retrySOSRegistration = async () => {
    if (sosInProgressRef.current || !emergencyFlow?.location) return;
    sosInProgressRef.current = true;
    setSosProcessing(true);
    try {
      await registerSOSReport(
        emergencyFlow.location,
        emergencyFlow.locationText,
        emergencyFlow.reportId
      );
    } finally {
      sosInProgressRef.current = false;
      setSosProcessing(false);
    }
  };

  const retrySOSLocation = () => {
    try {
      requestSOSLocation(
        emergencyFlow?.reportId || generateEmergencyReportId()
      );
    } catch (error) {
      setEmergencyFlow({
        phase: "location-required",
        error: error.message
      });
    }
  };

  const startNewEmergency = () => {
    setSelectedEmergency(null);
    setSelectedAmbulanceRequest(null);
    setAccidentLocation(null);
    setEmergencyFlow(null);
    navigate("dashboard");
  };

  const handleLogin = (user) => {
    localStorage.setItem("smartrescue_user", JSON.stringify(user));
    setCurrentUser(user);
    setShowAuth(false);
    navigate(getDefaultPage(user));
  };

  const handleLogout = () => {
    localStorage.removeItem("smartrescue_token");
    localStorage.removeItem("smartrescue_user");
    sessionStorage.removeItem("smartEmergency.selectedAmbulanceRequest");
    setSelectedAmbulanceRequest(null);
    setCurrentUser(null);
    setShowAuth(false);
    navigate("dashboard");
    setNotification("Signed out of your session.");
  };

  const handleAutomaticAmbulanceRequest = async () => {
    if (!selectedEmergency?.reportId) {
      throw new Error("Register an emergency report before requesting an ambulance.");
    }
    const token = localStorage.getItem("smartrescue_token");
    if (!token) {
      throw new Error("Please sign in to your citizen account before requesting an ambulance.");
    }
    const result = await requestEmergencyAmbulance(selectedEmergency.reportId);
    if (result.request?.requestId) {
      setNotification(result.message || "Ambulance dispatch request submitted.");
      setSelectedAmbulanceRequest({
        requestId: result.request.requestId,
        reportId: selectedEmergency.reportId
      });
      navigate("tracking");
    }
    return result;
  };

  const handleViewAmbulanceTracking = (request) => {
    if (request?.requestId) {
      setSelectedAmbulanceRequest({
        requestId: request.requestId,
        reportId: request.reportId || selectedEmergency?.reportId
      });
    }
    navigate("tracking");
  };

  const renderPage = () => {
    switch (activePage) {
      case "admin":
        return <AdminDashboard />;
      case "hospital":
        return <HospitalDashboard currentUser={currentUser} />;
      case "police":
        return currentUser?.role === "police" || currentUser?.role === "admin"
          ? <PoliceDashboard currentUser={currentUser} />
          : <Dashboard
              navigate={navigate}
              handleSOS={handleSOS}
              sosProcessing={sosProcessing}
              serverStatus={serverStatus}
            />;
      case "ambulance":
        return <AmbulanceDashboard currentUser={currentUser} />;
      case "report":
        return (
          <ReportEmergency
            setNotification={setNotification}
            aiDraft={aiDraft}
            onClearDraft={() => setAiDraft(null)}
            onLocationCaptured={setAccidentLocation}
            onEmergencyGenerated={(report) => {
              setSelectedEmergency(report);
              setSelectedAmbulanceRequest(null);
              setAccidentLocation({
                latitude: report.latitude,
                longitude: report.longitude
              });
              navigate("hospitals");
            }}
          />
        );
      case "hospitals":
        return (
          <Hospitals
            search={search}
            setSearch={setSearch}
            accidentLocation={accidentLocation}
            selectedEmergency={selectedEmergency}
          />
        );
      case "tracking":
        return (
          <AmbulanceTracking
            setNotification={setNotification}
            currentUser={currentUser}
            selectedRequest={selectedAmbulanceRequest}
            selectedEmergency={selectedEmergency}
          />
        );
      case "police-tracking":
        return (
          <PoliceTracking
            selectedEmergency={selectedEmergency}
            currentUser={currentUser}
            onSignIn={() => setShowAuth(true)}
          />
        );
      case "emergency-progress":
        return (
          <EmergencyProgress
            emergency={selectedEmergency}
            flow={emergencyFlow}
            submitting={sosProcessing}
            currentUser={currentUser}
            simulationMode={simulationMode}
            onSignIn={() => setShowAuth(true)}
            onManualLocation={handleManualSOSLocation}
            onRetryLocation={retrySOSLocation}
            onRetryRegistration={retrySOSRegistration}
            onRequestAmbulance={handleAutomaticAmbulanceRequest}
            onViewTracking={handleViewAmbulanceTracking}
            onStartNewEmergency={startNewEmergency}
          />
        );
      case "profile":
        return (
          <MedicalProfile
            setNotification={setNotification}
            currentUser={currentUser}
            onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
          />
        );
      case "ai":
        return (
          <AIAssessment
            setNotification={setNotification}
            onReportFromAI={(draft) => {
              setAiDraft(draft);
              navigate("report");
            }}
          />
        );
      default:
        return (
          <Dashboard
            navigate={navigate}
            handleSOS={handleSOS}
            sosProcessing={sosProcessing}
            serverStatus={serverStatus}
          />
        );
    }
  };

  if (showAuth) {
    return (
      <Auth
        onBack={() => setShowAuth(false)}
        onLogin={handleLogin}
      />
    );
  }

  const menuItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    ...(currentUser?.role === "admin"
      ? [{ id: "admin", label: "Admin Control & Heatmap", icon: ShieldAlert }]
      : []),
    ...(currentUser?.role === "hospital"
      ? [{ id: "hospital", label: "Hospital ER Portal", icon: HeartPulse }]
      : []),
    ...(currentUser?.role === "ambulance"
      ? [{ id: "ambulance", label: "Ambulance Dispatch", icon: Ambulance }]
      : []),
    ...(currentUser?.role === "police" || currentUser?.role === "admin"
      ? [{ id: "police", label: "Police Alerts", icon: ShieldCheck }]
      : []),
    ...(selectedEmergency
      ? [{ id: "emergency-progress", label: "SOS Progress", icon: Siren }]
      : []),
    { id: "report", label: "Report Emergency", icon: Siren },
    { id: "hospitals", label: "Find Hospitals", icon: Hospital },
    { id: "tracking", label: "Ambulance Tracking", icon: Ambulance },
    ...(!["hospital", "ambulance", "police"].includes(currentUser?.role)
      ? [{ id: "police-tracking", label: "Police Tracking", icon: ShieldCheck }]
      : []),
    { id: "profile", label: "Medical Profile", icon: User },
    { id: "ai", label: "AI Assessment", icon: Brain }
  ];

  return (
    <div className="app">
      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        <div className="sidebar-header">
          <div className="logo"><Activity size={25} /></div>
          <div>
            <h2>Smart Emergency</h2>
            <span>Response System</span>
          </div>
          <button
            className="mobile-close"
            type="button"
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
          >
            <X size={22} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {menuItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${activePage === id ? "active" : ""}`}
              onClick={() => navigate(id)}
            >
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          {currentUser ? (
            <button type="button" className="nav-item" onClick={handleLogout}>
              <LogOut size={19} />
              <span>Sign out</span>
            </button>
          ) : (
            <button type="button" className="nav-item" onClick={() => setShowAuth(true)}>
              <User size={19} />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <button
            className="mobile-menu-button"
            type="button"
            onClick={() => setMobileMenu(true)}
            aria-label="Open menu"
          >
            <Menu size={23} />
          </button>

          <div className="topbar-title">
            <h2>Smart Emergency Response</h2>
            <div className="server-status">
              <span className={`status-dot ${serverStatus === "Online" ? "online" : ""}`} />
              System {serverStatus}
              {simulationMode && (
                <span className="simulation-mode-badge">Simulation Mode</span>
              )}
            </div>
          </div>

          <div className="topbar-actions">
            {currentUser ? (
              <>
                <span className="user-name">{currentUser.name || currentUser.email}</span>
                <button type="button" className="login-button" onClick={handleLogout}>
                  Sign out
                </button>
              </>
            ) : (
              <button type="button" className="login-button" onClick={() => setShowAuth(true)}>
                Sign in
              </button>
            )}
          </div>
        </header>

        {notification && (
          <div className="notification" role="status">
            <span>{notification}</span>
            <button
              type="button"
              onClick={() => setNotification("")}
              aria-label="Dismiss notification"
            >
              <X size={17} />
            </button>
          </div>
        )}

        <div className="page-container">{renderPage()}</div>
      </main>
    </div>
  );
}

export default App;
