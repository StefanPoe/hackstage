import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { usePrefs } from "./lib/prefs";
import { applyLanguage } from "./lib/i18n";
import { StoreProvider } from "./data/store";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { Shell } from "./components/Shell";
import { BrandLockup } from "./components/Brand";
import { LoginPage } from "./pages/LoginPage";
import { Overview } from "./pages/Overview";
import { Partners } from "./pages/Partners";
import { PartnerDetail } from "./pages/PartnerDetail";
import { Deals } from "./pages/Deals";
import { DealDetail } from "./pages/DealDetail";
import { DealWizard } from "./pages/DealWizard";
import { EventDetail } from "./pages/EventDetail";
import { Live } from "./pages/Live";
import { Review } from "./pages/Review";
import { Reports } from "./pages/Reports";
import { ReportView } from "./pages/ReportView";
import { Setup } from "./pages/Setup";
import { Social } from "./pages/Social";
import { StagesLive } from "./pages/StagesLive";
import { Cameras } from "./pages/Cameras";
import { Compare } from "./pages/Compare";

function SponsorPartnerRoute({ allowedBrandId }: { allowedBrandId: string }) {
  const { id } = useParams<{ id: string }>();
  if (id !== allowedBrandId) {
    return <Navigate to={`/partners/${encodeURIComponent(allowedBrandId)}`} replace />;
  }
  return <PartnerDetail />;
}

function LegacyBrandRedirect() {
  const { brandId } = useParams<{ brandId: string }>();
  return <Navigate to={brandId ? `/partners/${encodeURIComponent(brandId)}` : "/partners"} replace />;
}

/** The Promenade now lives on Overview: old links (with ?spot=) land there. */
function ToOverview() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: "/", search }} replace />;
}

function AuthenticatedRoutes() {
  const { lang, currency } = usePrefs();
  const { user, isSponsor } = useAuth();

  if (isSponsor && !user?.brand_id) return <LoginPage />;
  if (isSponsor && user?.brand_id) {
    const target = `/partners/${encodeURIComponent(user.brand_id)}`;
    return (
      <div key={`${lang}-${currency}`}>
        <Routes>
          <Route path="report/:dealId/:scope" element={<ReportView />} />
          <Route element={<Shell />}>
            <Route
              path="partners/:id"
              element={<SponsorPartnerRoute allowedBrandId={user.brand_id} />}
            />
            <Route path="brands/:brandId" element={<Navigate to={target} replace />} />
            <Route path="*" element={<Navigate to={target} replace />} />
          </Route>
        </Routes>
      </div>
    );
  }

  return (
    <div key={`${lang}-${currency}`}>
      <Routes>
        <Route path="report/:dealId/:scope" element={<ReportView />} />
        <Route element={<Shell />}>
          <Route index element={<Overview />} />
          <Route path="stands" element={<Live />} />
          <Route path="live" element={<Navigate to="/stands" replace />} />
          <Route path="stages" element={<StagesLive />} />
          <Route path="social" element={<Social />} />
          <Route path="review" element={<Review />} />
          <Route path="cameras" element={<Cameras />} />
          <Route path="cv" element={<Navigate to="/cameras" replace />} />
          <Route path="compare" element={<Compare />} />
          <Route path="partners" element={<Partners />} />
          <Route path="partners/:id" element={<PartnerDetail />} />
          <Route path="brands/:brandId" element={<LegacyBrandRedirect />} />
          <Route path="deals" element={<Deals />} />
          <Route path="deals/new" element={<DealWizard />} />
          <Route path="deals/:id" element={<DealDetail />} />
          <Route path="reports" element={<Reports />} />
          <Route path="festivals/:id" element={<EventDetail />} />
          <Route path="promenade" element={<ToOverview />} />
          <Route path="setup" element={<Setup />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </div>
  );
}

function AppGate() {
  const { user, loading, authRequired } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-4 text-ink">
        <BrandLockup size={26} />
        <div className="rounded-lg border border-line bg-surface px-5 py-3 text-[13px] font-medium text-muted shadow-card">
          Connecting to SponSURF...
        </div>
      </div>
    );
  }

  if (authRequired) {
    return <LoginPage />;
  }

  return <StoreProvider key={[user?.tenant_id, user?.id, user?.role, user?.brand_id].join(":")}><AuthenticatedRoutes /></StoreProvider>;
}

export function App() {
  const { lang } = usePrefs();
  useEffect(() => applyLanguage(), [lang]);
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppGate />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
