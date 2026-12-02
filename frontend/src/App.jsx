import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Siren,
  Hospital,
  Ambulance,
  User,
  Brain,
  Menu,
  X,
  Activity,
  LogOut,
} from "lucide-react";

import "./App.css";
import "leaflet/dist/leaflet.css";

import Auth from "./components/Auth";
import Dashboard from "./components/Dashboard";
import ReportEmergency from "./components/ReportEmergency";
import Hospitals from "./components/Hospitals";
import AmbulanceTracking from "./components/AmbulanceTracking";
import MedicalProfile from "./components/MedicalProfile";
import AIAssessment from "./components/AIAssessment";
import {
  createEmergencyReport,
  getCurrentLocation,
} from "./services/emergencyService";
function App() {
  const [activePage, setActivePage] = useState("dashboard");
  const [showAuth, setShowAuth] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [serverStatus, setServerStatus] = useState("Checking...");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [notification, setNotification] = useState("");
  const [sosProcessing, setSosProcessing] = useState(false);
  const sosInProgressRef = useRef(false);

  const [search, setSearch] = useState("");
  const [accidentLocation, setAccidentLocation] = useState(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem("smartEmergency.accidentLocation")
      );
    } catch {
      return null;
    }
  });
  const [selectedEmergency, setSelectedEmergency] = useState(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem("smartEmergency.selectedEmergency")
      );
    } catch {
      return null;
    }
  });
  const [selectedHospital, setSelectedHospital] = useState(null);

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

  // --------------------------------------------------
  // CHECK BACKEND STATUS
  // --------------------------------------------------

  useEffect(() => {
    const checkServer = async () => {
      try {
        const response = await fetch(
          "http://localhost:5000/api/status"
        );

        const data = await response.json();

        if (data.success) {
          setServerStatus("Online");
        } else {
          setServerStatus("Offline");
        }
      } catch (error) {
        console.error(error);
        setServerStatus("Offline");
      }
    };

    checkServer();
  }, []);

  // --------------------------------------------------
  // NAVIGATION
  // --------------------------------------------------

  const navigate = (page) => {
    setActivePage(page);
    setMobileMenu(false);
    setNotification("");
  };

  // --------------------------------------------------
  // SOS
  // --------------------------------------------------

  const handleSOS = async () => {
    if (sosInProgressRef.current) return;

    sosInProgressRef.current = true;
    setSosProcessing(true);
    setNotification(
      "Emergency SOS activated. Getting your emergency location..."
    );

    try {
      const location = await getCurrentLocation();
      const report = createEmergencyReport({
        incidentType: "Emergency SOS",
        description: "Emergency SOS activated",
        severity: "Severe",
        locationText: `GPS coordinates: ${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`,
        latitude: location.latitude,
        longitude: location.longitude,
      });

      setSelectedEmergency(report);
      setSelectedHospital(null);
      setAccidentLocation({
        latitude: report.latitude,
        longitude: report.longitude,
      });
      navigate("hospitals");
      setNotification(`Emergency response initiated. Report ${report.reportId} created.`);
    } catch (error) {
      let message = "Unable to activate Emergency SOS. Please try again.";
      if (error.code === 1) {
        message = "Location permission is required to activate Emergency SOS.";
      } else if (error.code === 2) {
        message = "Your location is unavailable. Check GPS and try again.";
      } else if (error.code === 3) {
        message = "Location request timed out. Please try again.";
      } else if (error.code === "UNSUPPORTED") {
        message = "This browser does not support location for Emergency SOS.";
      } else if (error.message?.includes("invalid coordinates")) {
        message = error.message;
      } else if (error.message?.includes("valid GPS coordinates")) {
        message = error.message;
      }
      setNotification(message);
    } finally {
      sosInProgressRef.current = false;
      setSosProcessing(false);
    }
  };

  // --------------------------------------------------
  // LOGIN
  // --------------------------------------------------

  const handleLogin = (user) => {
    setCurrentUser(user);
    setShowAuth(false);

    setNotification("Login successful.");

    navigate("dashboard");
  };

  // --------------------------------------------------
  // LOGOUT
  // --------------------------------------------------

  const handleLogout = () => {
    setCurrentUser(null);
    setNotification("Logged out successfully.");
    navigate("dashboard");
  };

  // --------------------------------------------------
  // PAGE CONTENT
  // --------------------------------------------------

  const renderPage = () => {
    switch (activePage) {
      case "dashboard":
        return (
          <Dashboard
            navigate={navigate}
            handleSOS={handleSOS}
            sosProcessing={sosProcessing}
            serverStatus={serverStatus}
          />
        );

      case "report":
        return (
          <ReportEmergency
            setNotification={setNotification}
            onLocationCaptured={setAccidentLocation}
            onEmergencyGenerated={(report) => {
              setSelectedEmergency(report);
              setSelectedHospital(null);
              setAccidentLocation({
                latitude: report.latitude,
                longitude: report.longitude,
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
            onRequestAmbulance={({ hospital, accidentLocation: origin }) => {
              if (!selectedEmergency || !origin) {
                setNotification(
                  "An emergency report and accident location are required."
                );
                return;
              }

              const latitude =
                hospital.latitude ?? hospital.location?.latitude;
              const longitude =
                hospital.longitude ??
                hospital.location?.longitude;

              if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude)
              ) {
                setNotification(
                  "This hospital does not have valid map coordinates."
                );
                return;
              }

              setSelectedHospital({
                ...hospital,
                latitude,
                longitude,
              });
              navigate("tracking");
            }}
          />
        );

      case "tracking":
        return (
          <AmbulanceTracking
            setNotification={setNotification}
            selectedHospital={selectedHospital}
            selectedEmergency={selectedEmergency}
            accidentLocation={accidentLocation}
          />
        );

      case "profile":
        return (
          <MedicalProfile
            setNotification={setNotification}
          />
        );

      case "ai":
        return (
          <AIAssessment
            setNotification={setNotification}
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

  // --------------------------------------------------
  // MENU ITEMS
  // --------------------------------------------------

  const menuItems = [
    {
      id: "dashboard",
      label: "Dashboard",
      icon: <LayoutDashboard size={19} />,
    },
    {
      id: "report",
      label: "Report Emergency",
      icon: <Siren size={19} />,
    },
    {
      id: "hospitals",
      label: "Find Hospitals",
      icon: <Hospital size={19} />,
    },
    {
      id: "tracking",
      label: "Ambulance Tracking",
      icon: <Ambulance size={19} />,
    },
    {
      id: "profile",
      label: "Medical Profile",
      icon: <User size={19} />,
    },
    {
      id: "ai",
      label: "AI Assessment",
      icon: <Brain size={19} />,
    },
  ];

  return (
    <div className="app">

      {/* --------------------------------------------- */}
      {/* SIDEBAR */}
      {/* --------------------------------------------- */}

      <aside
        className={`sidebar ${
          mobileMenu ? "sidebar-open" : ""
        }`}
      >

        <div className="sidebar-header">

          <div className="logo">
            <Activity size={25} />
          </div>

          <div>
            <h2>Smart Emergency</h2>
            <span>Response System</span>
          </div>

          <button
            className="mobile-close"
            onClick={() => setMobileMenu(false)}
          >
            <X size={22} />
          </button>

        </div>

        <nav className="sidebar-nav">

          {menuItems.map((item) => (

            <button
              key={item.id}
              className={`nav-item ${
                activePage === item.id ? "active" : ""
              }`}
              onClick={() => navigate(item.id)}
            >

              {item.icon}

              <span>{item.label}</span>

            </button>

          ))}

        </nav>

        <div className="sidebar-bottom">

          {currentUser ? (
            <button
              className="nav-item"
              onClick={handleLogout}
            >
              <LogOut size={19} />
              <span>Logout</span>
            </button>
          ) : (
            <button
              className="nav-item"
              onClick={() => setShowAuth(true)}
            >
              <User size={19} />
              <span>Login</span>
            </button>
          )}

        </div>

      </aside>

      {/* --------------------------------------------- */}
      {/* MAIN AREA */}
      {/* --------------------------------------------- */}

      <main className="main-content">

        {/* TOP BAR */}

        <header className="topbar">

          <button
            className="mobile-menu-button"
            onClick={() => setMobileMenu(true)}
          >
            <Menu size={23} />
          </button>

          <div className="topbar-title">
            <h2>Smart Emergency Response</h2>

            <div className="server-status">

              <span
                className={`status-dot ${
                  serverStatus === "Online"
                    ? "online"
                    : ""
                }`}
              />

              System {serverStatus}

            </div>
          </div>

          <div className="topbar-actions">

            {currentUser ? (
              <span className="user-name">
                {currentUser.name || "User"}
              </span>
            ) : (
              <button
                className="login-button"
                onClick={() => setShowAuth(true)}
              >
                Login
              </button>
            )}

          </div>

        </header>

        {/* NOTIFICATION */}

        {notification && (
          <div className="notification">

            <span>{notification}</span>

            <button
              onClick={() => setNotification("")}
            >
              <X size={17} />
            </button>

          </div>
        )}

        {/* PAGE */}

        <div className="page-container">
          {renderPage()}
        </div>

      </main>

      {/* --------------------------------------------- */}
      {/* AUTH MODAL */}
      {/* --------------------------------------------- */}

      {showAuth && (
        <Auth
          onLogin={handleLogin}
          onClose={() => setShowAuth(false)}
        />
      )}

    </div>
  );
}

export default App;