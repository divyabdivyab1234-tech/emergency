import { useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  Siren,
  UserRound
} from "lucide-react";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

function Auth({ onLogin, onBack }) {
  const [isLogin, setIsLogin] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState("witness");
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    hospitalName: ""
  });
  const [error, setError] = useState("");

  const updateForm = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");

    if (!form.email.trim() || !form.password) {
      setError("Enter your email and password.");
      return;
    }

    if (!isLogin && !form.name.trim()) {
      setError("Enter your full name.");
      return;
    }

    if (!isLogin && form.password !== form.confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    if (form.password.length < 6) {
      setError("Password must contain at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/auth/${isLogin ? "login" : "register"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isLogin
              ? { email: form.email.trim().toLowerCase(), password: form.password }
              : {
                  name: form.name.trim(),
                  email: form.email.trim().toLowerCase(),
                  password: form.password,
                  role,
                  ...(role === "hospital" && form.hospitalName.trim()
                    ? { hospitalName: form.hospitalName.trim() }
                    : {})
                }
          )
        }
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.success) {
        setError(data.message || "Authentication failed. Please try again.");
        return;
      }

      if (!data.token || !data.user) {
        throw new Error("The server returned an incomplete authentication response.");
      }

      localStorage.setItem("smartrescue_token", data.token);
      localStorage.setItem("smartrescue_user", JSON.stringify(data.user));
      onLogin(data.user);
    } catch (requestError) {
      console.error("Authentication request failed:", requestError);
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-brand-panel">
        <button className="auth-back" type="button" onClick={onBack}>
          <ChevronLeft size={18} />
          Back to dashboard
        </button>

        <div className="auth-brand">
          <div className="auth-logo"><Siren size={30} /></div>
          <div>
            <h2>SMART<span>RESCUE</span></h2>
            <p>EMERGENCY RESPONSE SYSTEM</p>
          </div>
        </div>

        <div className="auth-message">
          <span className="eyebrow">SMARTER EMERGENCY COORDINATION</span>
          <h1>Connecting help.<br /><span>When it matters.</span></h1>
          <p>Access emergency reporting, hospital information and response coordination through one platform.</p>
          <div className="auth-feature">
            <ShieldCheck size={20} />
            <span>A unified emergency response platform</span>
          </div>
        </div>

        <p className="auth-footer-text">Academic project prototype · SDG 3</p>
      </section>

      <section className="auth-form-panel">
        <div className="auth-form-container">
          <div className="auth-mobile-brand">
            <div className="auth-logo"><Siren size={25} /></div>
            <strong>SMART<span>RESCUE</span></strong>
          </div>

          <span className="eyebrow">{isLogin ? "WELCOME BACK" : "JOIN SMARTRESCUE"}</span>
          <h2>{isLogin ? "Sign in to your account" : "Create your account"}</h2>
          <p className="auth-subtitle">
            {isLogin
              ? "Enter your details to access your dashboard."
              : "Register to explore the SmartRescue platform."}
          </p>

          <div className="auth-tabs">
            <button
              type="button"
              className={isLogin ? "selected" : ""}
              onClick={() => { setIsLogin(true); setError(""); }}
            >
              Login
            </button>
            <button
              type="button"
              className={!isLogin ? "selected" : ""}
              onClick={() => { setIsLogin(false); setError(""); }}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {!isLogin && (
              <label className="auth-label">
                Full name
                <div className="auth-input">
                  <UserRound size={18} />
                  <input
                    name="name"
                    autoComplete="name"
                    required
                    placeholder="Enter your full name"
                    value={form.name}
                    onChange={updateForm}
                  />
                </div>
              </label>
            )}

            <label className="auth-label">
              Email address
              <div className="auth-input">
                <Mail size={18} />
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="example@email.com"
                  value={form.email}
                  onChange={updateForm}
                />
              </div>
            </label>

            <label className="auth-label">
              Password
              <div className="auth-input">
                <Lock size={18} />
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={isLogin ? "current-password" : "new-password"}
                  minLength={6}
                  required
                  placeholder="Enter password"
                  value={form.password}
                  onChange={updateForm}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>

            {!isLogin && (
              <>
                <label className="auth-label">
                  Confirm password
                  <div className="auth-input">
                    <Lock size={18} />
                    <input
                      name="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      minLength={6}
                      required
                      placeholder="Re-enter password"
                      value={form.confirmPassword}
                      onChange={updateForm}
                    />
                  </div>
                </label>

                <label className="auth-label">
                  Account type
                  <select
                    className="role-select"
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                  >
                    <option value="witness">Citizen / Witness</option>
                    <option value="hospital">Hospital Staff</option>
                    <option value="ambulance">Ambulance Driver</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>

                {role === "hospital" && (
                  <label className="auth-label">
                    Hospital name (optional)
                    <div className="auth-input">
                      <input
                        name="hospitalName"
                        placeholder="e.g. Manipal Hospital"
                        value={form.hospitalName}
                        onChange={updateForm}
                      />
                    </div>
                  </label>
                )}
              </>
            )}

            {error && <p className="auth-error" role="alert">{error}</p>}

            <button className="auth-submit" type="submit" disabled={submitting}>
              {submitting
                ? "Please wait..."
                : isLogin
                  ? "Login to dashboard"
                  : "Create account"}
              {!submitting && <ArrowRight size={18} />}
            </button>
          </form>

          <p className="auth-legal">Sign-in requires a connection to the SmartRescue backend.</p>
        </div>
      </section>
    </div>
  );
}

export default Auth;
