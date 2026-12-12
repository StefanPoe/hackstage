import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useSystemLink } from "./hooks/useSystemLink";
import { BrandMiniDashPage } from "./pages/BrandMiniDashPage";
import { ComputerVisionPage } from "./pages/ComputerVisionPage";
import { MainDashPage } from "./pages/MainDashPage";
import { StatusPage } from "./pages/StatusPage";

export function App() {
  const system = useSystemLink();

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout system={system} />}>
          <Route index element={<MainDashPage />} />
          <Route path="brands/:brandId" element={<BrandMiniDashPage />} />
          <Route path="cv" element={<ComputerVisionPage />} />
          <Route path="status" element={<StatusPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
