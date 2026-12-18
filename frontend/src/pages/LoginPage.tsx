import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Lock, LogIn, Mail, ShieldCheck } from "lucide-react";
import { BrandLockup } from "../components/Brand";
import { Button, inputCls } from "../components/ui";
import { useAuth } from "../context/AuthContext";

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Enter both email and password to continue.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const user = await login({ email: trimmedEmail, password });
      if (user.role === "sponsor" && user.brand_id) {
        navigate(`/partners/${encodeURIComponent(user.brand_id)}`, {
          replace: true,
        });
      } else {
        navigate("/", { replace: true });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Authentication failed. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-12 text-ink">
      <div className="w-full max-w-[420px] space-y-6">
        <div className="flex flex-col items-center text-center">
          <BrandLockup size={28} />
          <p className="mt-2 text-[13px] text-muted">
            Live Festival Sponsor Intelligence · NIBIRU 2026 Pilot
          </p>
        </div>

        <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-lift">
          <div className="flex items-center justify-between border-b border-line bg-surface-2 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-accent" strokeWidth={1.75} />
              <h1 className="text-[14px] font-semibold tracking-tight">
                Sign in to SponSURF
              </h1>
            </div>
            <span className="rounded-[5px] bg-success/12 px-2 py-0.5 font-mono text-[11px] font-medium text-success">
              PILOT
            </span>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="login-email" className="text-[13px] font-medium">
                Email address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
                  strokeWidth={1.6}
                />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="organizer@nibiru.ro"
                  className={`${inputCls} pl-9`}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="login-password" className="text-[13px] font-medium">
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
                  strokeWidth={1.6}
                />
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className={`${inputCls} pl-9`}
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-[12.5px] text-danger"
              >
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  strokeWidth={1.75}
                />
                <span>{error}</span>
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              disabled={submitting}
              className="h-9 w-full"
            >
              <LogIn className="h-4 w-4" strokeWidth={1.75} />
              {submitting ? "Signing in..." : "Sign In"}
            </Button>
          </form>

          <div className="border-t border-line bg-surface-2/70 px-5 py-3 text-[12px] text-muted">
            Organizers access full fleet &amp; brand controls. Sponsor accounts
            open directly into their read-only live brand portal.
          </div>
        </div>
      </div>
    </div>
  );
}
