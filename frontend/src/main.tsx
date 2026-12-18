import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installAuthFetchInterceptor } from "./lib/auth";
import "./index.css";
import { App } from "./App";

installAuthFetchInterceptor();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
