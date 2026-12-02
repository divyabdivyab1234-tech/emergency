import React, { useState } from "react";
import {
  User,
  Mail,
  Lock,
  LogIn,
  X,
  UserPlus,
} from "lucide-react";

function Auth({ onLogin, onClose }) {
  const [isRegistering, setIsRegistering] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = (e) => {
    e.preventDefault();

    if (!email || !password) {
      return;
    }

    // Temporary frontend login.
    // Backend authentication can be connected later.

    const user = {
      name: name || "Emergency User",
      email,
    };

    localStorage.setItem(
      "currentUser",
      JSON.stringify(user)
    );

    onLogin(user);
  };

  return (
    <div className="modal-overlay">

      <div className="auth-modal">

        {/* Header */}
        <div className="modal-header">

          <div>
            <div className="hospital-symbol">
              {isRegistering ? (
                <UserPlus size={26} />
              ) : (
                <LogIn size={26} />
              )}
            </div>

            <h2>
              {isRegistering
                ? "Create Account"
                : "Welcome Back"}
            </h2>
          </div>

          <button
            className="modal-close"
            onClick={onClose}
            type="button"
          >
            <X size={22} />
          </button>

        </div>


        {/* Form */}
        <form
          className="auth-form"
          onSubmit={handleSubmit}
        >

          {/* Name */}
          {isRegistering && (
            <div className="form-group">

              <label>
                Full Name
              </label>

              <div className="input-with-icon">

                <User size={18} />

                <input
                  type="text"
                  value={name}
                  onChange={(e) =>
                    setName(e.target.value)
                  }
                  placeholder="Enter your name"
                  required
                />

              </div>

            </div>
          )}


          {/* Email */}
          <div className="form-group">

            <label>
              Email
            </label>

            <div className="input-with-icon">

              <Mail size={18} />

              <input
                type="email"
                value={email}
                onChange={(e) =>
                  setEmail(e.target.value)
                }
                placeholder="Enter your email"
                required
              />

            </div>

          </div>


          {/* Password */}
          <div className="form-group">

            <label>
              Password
            </label>

            <div className="input-with-icon">

              <Lock size={18} />

              <input
                type="password"
                value={password}
                onChange={(e) =>
                  setPassword(e.target.value)
                }
                placeholder="Enter your password"
                required
              />

            </div>

          </div>


          {/* Submit */}
          <button
            type="submit"
            className="primary-button"
          >
            {isRegistering ? (
              <>
                <UserPlus size={18} />
                Create Account
              </>
            ) : (
              <>
                <LogIn size={18} />
                Login
              </>
            )}
          </button>

        </form>


        {/* Switch */}
        <div className="auth-switch">

          <p>
            {isRegistering
              ? "Already have an account?"
              : "Don't have an account?"}
          </p>

          <button
            type="button"
            onClick={() =>
              setIsRegistering(!isRegistering)
            }
          >
            {isRegistering
              ? "Login"
              : "Create Account"}
          </button>

        </div>

      </div>

    </div>
  );
}

export default Auth;