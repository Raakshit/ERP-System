import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Factory, Loader2 } from "lucide-react";
import { toast } from "sonner";

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || "/";

  const [email, setEmail] = useState("admin@prodflow.com");
  const [password, setPassword] = useState("admin123");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (user) {
      const target = user.role === "checker" ? "/scanner" : from;
      navigate(target, { replace: true });
    }
  }, [user, navigate, from]);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const u = await login(email.trim(), password);
      toast.success(`Welcome, ${u.name}`);
      // navigation handled by useEffect to avoid race
    } catch (err) {
      const msg = err.response?.data?.detail || err.message || "Login failed";
      setError(typeof msg === "string" ? msg : JSON.stringify(msg));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex">
      {/* Left: form */}
      <div className="w-full lg:w-[480px] bg-white flex flex-col">
        <div className="px-10 py-8 flex items-center gap-3">
          <div className="h-10 w-10 bg-[#0052CC] flex items-center justify-center">
            <Factory className="h-6 w-6 text-white" strokeWidth={2.5} />
          </div>
          <div>
            <div className="display font-black text-lg tracking-tight text-slate-900 leading-none">
              PRODFLOW
            </div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mt-1">
              Factory Ops Tracking
            </div>
          </div>
        </div>

        <div className="flex-1 flex items-center px-10">
          <form onSubmit={onSubmit} className="w-full max-w-sm space-y-6" data-testid="login-form">
            <div>
              <div className="mono text-xs uppercase tracking-widest text-slate-500">Sign In</div>
              <h1 className="display text-4xl font-black tracking-tighter text-slate-900 mt-2">
                Production<br />Control.
              </h1>
              <p className="text-sm text-slate-600 mt-3">
                Real-time tracking, AI-assisted component checks, and PO completion control for your factory floor.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <Label htmlFor="email" className="mono text-[10px] uppercase tracking-widest">
                  Email
                </Label>
                <Input
                  id="email"
                  data-testid="login-email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  required
                  className="mt-1 rounded-none h-11"
                />
              </div>
              <div>
                <Label htmlFor="password" className="mono text-[10px] uppercase tracking-widest">
                  Password
                </Label>
                <Input
                  id="password"
                  data-testid="login-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  required
                  className="mt-1 rounded-none h-11"
                />
              </div>
            </div>

            {error && (
              <div data-testid="login-error" className="text-sm text-red-700 bg-red-50 border border-red-200 px-3 py-2">
                {error}
              </div>
            )}

            <Button
              type="submit"
              disabled={loading}
              data-testid="login-submit"
              className="w-full h-12 rounded-none bg-[#0052CC] hover:bg-[#0043A6] text-white text-sm font-bold uppercase tracking-wider"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign In"}
            </Button>

            <div className="border-t border-slate-200 pt-4">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">
                Demo Accounts
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 mono">
                <button type="button" onClick={() => { setEmail("admin@prodflow.com"); setPassword("admin123"); }} className="text-left hover:text-[#0052CC]">
                  admin@prodflow.com
                </button>
                <button type="button" onClick={() => { setEmail("supervisor@prodflow.com"); setPassword("super123"); }} className="text-left hover:text-[#0052CC]">
                  supervisor@prodflow.com
                </button>
                <button type="button" onClick={() => { setEmail("checker@prodflow.com"); setPassword("check123"); }} className="text-left hover:text-[#0052CC]">
                  checker@prodflow.com
                </button>
                <button type="button" onClick={() => { setEmail("manager@prodflow.com"); setPassword("mgr123"); }} className="text-left hover:text-[#0052CC]">
                  manager@prodflow.com
                </button>
              </div>
            </div>
          </form>
        </div>

        <div className="px-10 py-6 mono text-[10px] uppercase tracking-[0.2em] text-slate-400">
          © {new Date().getFullYear()} ProdFlow · Industrial Ops
        </div>
      </div>

      {/* Right: industrial photo */}
      <div className="hidden lg:block flex-1 relative bg-slate-900 overflow-hidden">
        <img
          src="https://images.pexels.com/photos/8865189/pexels-photo-8865189.jpeg?auto=compress&cs=tinysrgb&dpr=2&h=900&w=1400"
          alt=""
          className="absolute inset-0 w-full h-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-tr from-slate-950/95 via-slate-950/60 to-transparent" />
        <div className="relative h-full flex flex-col justify-end p-12 text-white">
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-[#FF4500] mb-4">
            ── AI-Assisted · Human-Verified
          </div>
          <h2 className="display text-5xl font-black tracking-tighter leading-none max-w-md">
            Every component.<br />
            Every checkpoint.<br />
            Every PO. Counted.
          </h2>
          <div className="mt-8 grid grid-cols-3 gap-4 max-w-md">
            <div className="border-l-2 border-[#FF4500] pl-3">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-300">Stages</div>
              <div className="display text-2xl font-bold mt-1">06</div>
            </div>
            <div className="border-l-2 border-[#FF4500] pl-3">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-300">Accuracy</div>
              <div className="display text-2xl font-bold mt-1">AI+</div>
            </div>
            <div className="border-l-2 border-[#FF4500] pl-3">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-300">Mobile</div>
              <div className="display text-2xl font-bold mt-1">1-TAP</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
