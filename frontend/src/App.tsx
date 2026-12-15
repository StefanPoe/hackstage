import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { useSystemLink } from "./hooks/useSystemLink";
import { BrandMiniDashPage } from "./pages/BrandMiniDashPage";
import { ChannelsPage } from "./pages/ChannelsPage";
import { ComputerVisionPage } from "./pages/ComputerVisionPage";
import { LoginPage } from "./pages/LoginPage";
import { LogsPage } from "./pages/LogsPage";
import { MainDashPage } from "./pages/MainDashPage";
import { SelfImprovementPage } from "./pages/SelfImprovementPage";
import { StatusPage } from "./pages/StatusPage";

function SponsorBrandRoute({ allowedBrandId }: { allowedBrandId: string }) {
  const { brandId } = useParams<{ brandId: string }>();
  if (brandId !== allowedBrandId) {
    return (
      <Navigate
        to={`/brands/${encodeURIComponent(allowedBrandId)}`}
        replace
      />
    );
  }
  return <BrandMiniDashPage />;
}

function AuthenticatedApp() {
  const system = useSystemLink();
  const { user, isSponsor } = useAuth();

  if (isSponsor && user?.brand_id) {
    const target = `/brands/${encodeURIComponent(user.brand_id)}`;
    return (
      <Routes>
        <Route element={<Layout system={system} />}>
          <Route
            path="brands/:brandId"
            element={<SponsorBrandRoute allowedBrandId={user.brand_id} />}
          />
          <Route path="*" element={<Navigate to={target} replace />} />
        </Route>
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<Layout system={system} />}>
        <Route index element={<MainDashPage />} />
        <Route path="brands/:brandId" element={<BrandMiniDashPage />} />
        <Route path="cv" element={<ComputerVisionPage />} />
        <Route path="channels" element={<ChannelsPage />} />
        <Route path="learning" element={<SelfImprovementPage />} />
        <Route path="logs" element={<LogsPage />} />
        <Route path="status" element={<StatusPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function AppGate() {
  const { loading, authRequired } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F2F0EF] px-4 text-[#222222]">
        <div className="rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] px-6 py-4 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
          Connecting to SPONSURF...
        </div>
      </div>
    );
  }

  if (authRequired) {
    return <LoginPage />;
  }

  return <AuthenticatedApp />;
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppGate />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
