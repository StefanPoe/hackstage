import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Lock, LogIn, Mail, ShieldCheck } from "lucide-react";
import { SponsurfLogo } from "../components/SponsurfLogo";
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
        navigate(`/brands/${encodeURIComponent(user.brand_id)}`, {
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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F2F0EF] px-4 py-12 text-[#222222]">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header on Light Canvas */}
        <div className="flex flex-col items-center text-center">
          <SponsurfLogo className="h-9 w-auto object-contain" />
          <p className="mt-2 text-xs text-[#55555C]">
            Live Festival Sponsor Intelligence · Pilot Access
          </p>
        </div>

        {/* Floating Charcoal Login Card */}
        <div className="overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#3D3D41] px-6 py-4">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 text-[#F5A000]"
                strokeWidth={1.75}
              />
              <h1 className="text-sm font-semibold tracking-tight text-[#F8F8F8]">
                Sign in to SPONSURF
              </h1>
            </div>
            <span className="rounded border border-[#22C98B]/40 bg-[#22C98B]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#22C98B]">
              PILOT
            </span>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-6">
            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-[11px] font-medium text-[#B8B8BE]"
              >
                Email address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#B8B8BE]"
                  strokeWidth={1.5}
                />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="organizer@festival.ro"
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] py-2.5 pr-3 pl-9 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 transition-colors focus:border-[#F5A000] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-[11px] font-medium text-[#B8B8BE]"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#B8B8BE]"
                  strokeWidth={1.5}
                />
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] py-2.5 pr-3 pl-9 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 transition-colors focus:border-[#F5A000] focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded border border-[#FF5757]/40 bg-[#FF5757]/10 px-3 py-2.5 text-xs text-[#FF5757]"
              >
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  strokeWidth={1.75}
                />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-4 py-2.5 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LogIn className="h-4 w-4" strokeWidth={1.75} />
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>

          <div className="border-t border-white/[0.08] bg-[#3D3D41]/60 px-6 py-3 text-[11px] text-[#B8B8BE]">
            Organizers access full fleet &amp; brand controls. Sponsor accounts
            open directly into their live brand portal.
          </div>
        </div>
      </div>
    </div>
  );
}
